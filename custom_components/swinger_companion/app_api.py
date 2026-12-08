"""0.9: Schnittstelle für die Android-App JOY+ (Vorgabe JOYplus-HA-Schnittstelle.md, Schema-Version 1).

Kopplung ohne Link-Kopieren: Der Dienst ``pair_app`` erzeugt einen Einmal-Code (128 Bit, 5 Minuten, einmal
einlösbar) und verteilt den Link ``joyplus://pair?…`` als Benachrichtigung an die HA-Companion-App und als
QR-Code in einer HA-Meldung. Die App löst den Code ein und bekommt einen eigenen Geräte-Token; gespeichert wird
nur dessen SHA-256. Kein Zugriff auf HA selbst: die Endpunkte prüfen nur diesen Token.

Fähigkeiten: ``pair_v1`` und ``GET /v1/info``, ``awo_check_v1``/``awo_write_v1`` (``/v1/awo_checks``), ``fickliste_v1``,
``media_v1`` und ``media_thumbs`` (``/v1/fickliste``, ``/v1/media``), ``app_update_v1``, ``sync_v1`` (``/v1/sync``,
Einstellungen und Fickliste schreiben) und ``media_upload_v1``. Die alten Wege ``config_v1``, ``config_src_v1``,
``config_raw_v1`` und ``fickliste_write_v2``/``v3`` sind seit 0.18 entfernt.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import logging
import re
import secrets
import time
import uuid
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from aiohttp import web
from homeassistant.components import persistent_notification
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .app_config import AWO_MAX_GUESTS, AWO_MAX_LATEST, AWO_SOURCES, app_config_of, awo_checks_of
from .app_fick import THUMB_DIR, THUMB_SIZES, make_thumb
from .app_sync import CLOCK_TOLERANCE_MS, MAX_CHANGES, MAX_UNIT_BYTES, NAMESPACES, clock_offset, f3_view, sync_of
from .const import CONF_NICK, CONF_PLATFORM, CONF_UID, DOMAIN, MAX_PIC, MAX_VIDEO, PIC_DIR, SUBENTRY_ACCOUNT
from .data import pic_rel

_LOGGER = logging.getLogger(__name__)

SCHEMA_VERSION = 1
# 0.18: config_v1, config_src_v1, config_raw_v1 und fickliste_write_v2/v3 entfallen (JOY+ ab 0.9.26 nur sync_v1)
CAPABILITIES = ["pair_v1", "awo_check_v1", "fickliste_v1", "media_v1", "media_thumbs", "app_update_v1", "awo_write_v1",
                "sync_v1", "media_upload_v1", "media_delete_v1", "bezug_v1", "nur_bezug_v1", "f3_v1", "skript_adresse_v1", "scans_v1"]
CODE_TTL = 300  # Sekunden
STORE_KEY = f"{DOMAIN}.clients"
NOTIFY_TAG = "joyplus_pair"
NOTIFICATION_ID = f"{DOMAIN}_joyplus_pair"
API = "/api/swinger_companion"
MAX_TEXT = 100
AWO_MAX_BODY = 2 * 1024 * 1024  # awo_write_v1: bis zu 3000 Gäste
MAX_ACCOUNTS = 20


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


_UA_RE = re.compile(r"^JOYplus/([0-9A-Za-z.+_-]{1,30})(?:\s*\(([^()]{1,80})\))?")


def _text(value: Any) -> str:
    return str(value or "").strip()[:MAX_TEXT]


class AppClients:
    """Gekoppelte Geräte (Store) und offene Einmal-Codes (nur im Speicher)."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, 1, STORE_KEY)
        self.clients: dict[str, dict[str, Any]] = {}
        self._codes: dict[str, tuple[float, str]] = {}  # Code → (gültig bis, monotonic; Bezeichnung)

    async def async_load(self) -> None:
        data = await self._store.async_load() or {}
        self.clients = {k: v for k, v in (data.get("clients") or {}).items() if isinstance(v, dict) and v.get("hash")}

    def _save(self) -> None:
        self._store.async_delay_save(lambda: {"clients": self.clients}, 2)

    def new_code(self, label: str = "") -> str:
        now = time.monotonic()
        self._codes = {c: v for c, v in self._codes.items() if v[0] > now}
        code = base64.b32encode(secrets.token_bytes(16)).decode().rstrip("=")
        self._codes[code] = (now + CODE_TTL, _text(label))
        return code

    def code_valid(self, code: str) -> bool:
        entry = self._codes.get(code or "")
        return entry is not None and entry[0] > time.monotonic()

    def redeem(self, code: str, body: dict[str, Any]) -> tuple[str, str] | None:
        """Löst einen Code ein (nur einmal); liefert (Token, client_id) oder None."""
        entry = self._codes.pop(code or "", None)
        if entry is None or entry[0] <= time.monotonic():
            return None
        token = secrets.token_urlsafe(32)
        client_id = str(uuid.uuid4())
        accounts = [
            {"slot": a.get("slot"), "joy_user_id": a.get("joy_user_id"), "name": _text(a.get("name"))}
            for a in (body.get("accounts") or [])[:MAX_ACCOUNTS]
            if isinstance(a, dict)
        ]
        now = dt_util.utcnow().isoformat()
        self.clients[client_id] = {
            "hash": _hash(token),
            "device_name": _text(body.get("device_name")) or "JOY+",
            "app_version": _text(body.get("app_version")),
            "label": entry[1],
            "accounts": accounts,
            "created_at": now,
            "last_seen": now,
        }
        self._save()
        return token, client_id

    def client_for(self, request: web.Request) -> str | None:
        """client_id zum Geräte-Token der Anfrage (Authorization: Bearer …), sonst None."""
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return None
        digest = _hash(auth[7:].strip())
        found = None
        for client_id, client in self.clients.items():
            if hmac.compare_digest(client["hash"], digest):
                found = client_id
        if found is not None:
            c = self.clients[found]
            c["last_seen"] = dt_util.utcnow().isoformat()
            # 0.18.4: „User-Agent: JOYplus/<version> (<hersteller> <modell>)“ hält Version und Modell aktuell
            if m := _UA_RE.match(request.headers.get("User-Agent", "")):
                c["app_version"] = _text(m.group(1))
                if m.group(2):
                    c["device_name"] = _text(m.group(2))
            self._save()
        return found

    def revoke(self, client_ids: list[str]) -> int:
        removed = sum(self.clients.pop(c, None) is not None for c in client_ids)
        if removed:
            self._save()
        return removed


def app_fick_of(hass: HomeAssistant) -> Any:
    return hass.data[DOMAIN]["app_fick"]


def clients_of(hass: HomeAssistant) -> AppClients:
    return hass.data[DOMAIN]["app_clients"]


def pair_uri(hass: HomeAssistant, code: str) -> str:
    params: dict[str, str] = {"v": "1", "code": code}
    for key, prefer_external in (("i", False), ("e", True)):
        try:
            url = get_url(hass, allow_internal=not prefer_external, allow_external=prefer_external,
                          allow_cloud=prefer_external, prefer_external=prefer_external)
        except NoURLAvailableError:
            continue
        params[key] = url
    params["n"] = hass.config.location_name or "Home Assistant"
    return "joyplus://pair?" + urlencode(params)


def new_pairing(hass: HomeAssistant, label: str | None) -> tuple[str, str, str]:
    """Einmal-Code, Kopplungslink und Adresse des QR-Codes."""
    code = clients_of(hass).new_code(label or "")
    return code, pair_uri(hass, code), f"{API}/pair/qr?code={code}"


def notify_targets(hass: HomeAssistant) -> list[str]:
    """Benachrichtigungsdienste der HA-Companion-App (notify.mobile_app_…)."""
    return sorted(s for s in hass.services.async_services_for_domain("notify") if s.startswith("mobile_app_"))


async def async_notify_pair(hass: HomeAssistant, notify_target: str, uri: str) -> bool:
    """Kopplungslink als antippbare Benachrichtigung an die HA-Companion-App schicken."""
    service = notify_target.removeprefix("notify.")
    if not hass.services.has_service("notify", service):
        _LOGGER.warning("Benachrichtigungsdienst notify.%s nicht gefunden, nur QR-Code", service)
        return False
    await hass.services.async_call("notify", service, {
        "title": "JOY+ koppeln",
        "message": "Antippen, um JOY+ mit Home Assistant zu verbinden (5 Minuten gültig).",
        "data": {"clickAction": uri, "tag": NOTIFY_TAG},
    }, blocking=True)
    return True


async def async_pair_app(hass: HomeAssistant, notify_target: str | None, label: str | None) -> dict[str, Any]:
    """Dienst pair_app: Code erzeugen und den Link verteilen."""
    code, uri, _qr = new_pairing(hass, label)
    sent = await async_notify_pair(hass, notify_target, uri) if notify_target else False
    persistent_notification.async_create(
        hass,
        "Mit JOY+ scannen oder auf dem Handy antippen (5 Minuten gültig, nur einmal):\n\n"
        f"![QR-Code]({API}/pair/qr?code={code})\n\n[In JOY+ öffnen]({uri})",
        title="JOY+ koppeln",
        notification_id=NOTIFICATION_ID,
    )
    return {"uri": uri, "expires_in": CODE_TTL, "notified": sent}


class PairView(HomeAssistantView):
    """POST /api/swinger_companion/app/pair – Einmal-Code gegen Geräte-Token."""

    url = f"{API}/app/pair"
    name = "api:swinger_companion:app_pair"
    requires_auth = False

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        try:
            body = await request.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "JSON-Objekt erwartet")
        res = clients_of(hass).redeem(str(body.get("code") or ""), body)
        if res is None:
            return _error(HTTPStatus.GONE, "code_invalid", "Code abgelaufen oder schon benutzt")
        token, client_id = res
        persistent_notification.async_dismiss(hass, NOTIFICATION_ID)
        return web.json_response({
            "token": token, "client_id": client_id, "ha_name": hass.config.location_name,
            "schema_version": SCHEMA_VERSION, "capabilities": CAPABILITIES,
        })


class PairQrView(HomeAssistantView):
    """GET /api/swinger_companion/pair/qr?code=… – QR-Code des Kopplungslinks, nur solange der Code gilt."""

    url = f"{API}/pair/qr"
    name = "api:swinger_companion:pair_qr"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        code = request.query.get("code", "")
        if not clients_of(hass).code_valid(code):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        png = await hass.async_add_executor_job(_qr_png, pair_uri(hass, code))
        return web.Response(body=png, content_type="image/png", headers={"Cache-Control": "no-store"})


def _qr_png(text: str) -> bytes:
    import segno

    out = io.BytesIO()
    segno.make(text, error="m").save(out, kind="png", scale=6, border=2)
    return out.getvalue()


class InfoView(HomeAssistantView):
    """GET /api/swinger_companion/v1/info – Schema-Version, Capabilities, Version, Server-rev."""

    url = f"{API}/v1/info"
    name = "api:swinger_companion:v1_info"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        return web.json_response({
            "schema_version": SCHEMA_VERSION, "capabilities": CAPABILITIES,
            "version": hass.data[DOMAIN].get("version", ""), "rev": app_config_of(hass).rev,
            # 0.17 (sync_v1, docs/SYNC.md)
            "sync": {"seq": sync_of(hass).seq, "namespaces": list(NAMESPACES), "max_unit_bytes": MAX_UNIT_BYTES,
                     "max_changes": MAX_CHANGES, "clock_tolerance_ms": CLOCK_TOLERANCE_MS},
        })


def _accounts(entry: Any) -> dict[str, Any]:
    """Plattform-Konten einer Person: JOYclub als User-ID, sonst der Name; mehrere je Plattform als Liste."""
    out: dict[str, list[Any]] = {}
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_ACCOUNT:
            continue
        pf, uid, nick = sub.data.get(CONF_PLATFORM), str(sub.data.get(CONF_UID) or ""), sub.data.get(CONF_NICK) or ""
        if not pf:
            continue
        out.setdefault(pf, []).append(int(uid) if pf == "joyclub" and uid.isdigit() else (nick or uid))
    return {pf: v[0] if len(v) == 1 else v for pf, v in out.items()}




def _entries(hass: HomeAssistant) -> list[Any]:
    return [e for e in hass.config_entries.async_entries(DOMAIN) if not e.disabled_by]






class AwoChecksView(HomeAssistantView):
    """Prüfdatensätze des AWO-Faktors (awo_check_v1, ab 0.16 awo_write_v1).

    GET  /api/swinger_companion/v1/awo_checks?event=<id> – alle Datensätze eines Events (mit Gästen).
    GET  /api/swinger_companion/v1/awo_checks?events=<id>,<id>…&latest=1 – je Event und Person der neueste,
         ohne Gästeliste; optional ``account``/``person_id`` und ``source`` (script|joyplus).
    POST /api/swinger_companion/v1/awo_checks – Datensatz aus JOY+ im Format des Userscripts.
    """

    url = f"{API}/v1/awo_checks"
    name = "api:swinger_companion:v1_awo_checks"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        source = request.query.get("source") or None
        if source is not None and source not in AWO_SOURCES:
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "source: script oder joyplus")
        pids = None
        if request.query.get("account") or request.query.get("person_id"):
            pids = {e.entry_id for e in _entries_for(hass, request)}
        if events := request.query.get("events"):
            ids = [e.strip() for e in events.split(",") if e.strip()]
            if not ids or len(ids) > AWO_MAX_LATEST or not all(e.isdigit() for e in ids):
                return _error(HTTPStatus.BAD_REQUEST, "bad_request", f"events: 1–{AWO_MAX_LATEST} Event-IDs")
            return web.json_response({"items": awo_checks_of(hass).latest(ids, pids, source)})
        event = request.query.get("event") or None
        return web.json_response({"items": awo_checks_of(hass).get(event, pids, source)})

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        if (request.content_length or 0) > AWO_MAX_BODY:
            return _error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "too_large", "Datensatz zu groß")
        try:
            body = await request.json()
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "kein JSON")
        if not isinstance(body, dict):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "kein JSON-Objekt")
        acc = body.get("account") if isinstance(body.get("account"), dict) else {}
        keys = {str(v).strip().lower() for v in (acc.get("joy_id"), acc.get("nick")) if v not in (None, "")}
        entries = [e for e in _entries(hass) if hasattr(e, "runtime_data") and keys & {
            str(v).lower() for v in _joyclub_accounts(e)}]
        if len(entries) != 1:
            return _error(HTTPStatus.UNPROCESSABLE_ENTITY, "unknown_account",
                          "JOYclub-Konto keiner Person zugeordnet" if not entries else "JOYclub-Konto mehreren Personen zugeordnet")
        res = awo_checks_of(hass).add(entries[0].entry_id, body, source="joyplus")
        if res is None:
            return _error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid",
                          f"event_id (Ziffern), guests (Liste, höchstens {AWO_MAX_GUESTS}) und awo (Objekt) nötig")
        # docs/SYNC.md: accepted=false → HA hat einen jünger berechneten Wert, der Partner übernimmt „current“
        return web.json_response({"ok": True, "person_id": entries[0].entry_id, **res})


def _joyclub_accounts(entry: Any) -> list[Any]:
    """JOYclub-Konten einer Person als User-ID und Name (für awo_write_v1)."""
    out: list[Any] = []
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_ACCOUNT and sub.data.get(CONF_PLATFORM) == "joyclub":
            out.extend(v for v in (sub.data.get(CONF_UID), sub.data.get(CONF_NICK)) if v not in (None, ""))
    return out


def _entries_for(hass: HomeAssistant, request: web.Request) -> list[Any]:
    """Personen einer Anfrage: ?person_id=…, ?account=<JOYclub-ID oder Name> oder alle."""
    entries = [e for e in _entries(hass) if hasattr(e, "runtime_data")]
    if pid := request.query.get("person_id"):
        return [e for e in entries if e.entry_id == pid]
    if acc := request.query.get("account"):
        return [e for e in entries if _has_account(e, acc)]
    return entries


def _has_account(entry: Any, account: Any) -> bool:
    """Gehört das Konto (JOYclub-ID oder Name eines Kontos, Groß-/Kleinschreibung egal) zur Person?"""
    a = str(account).strip().lower()
    return any(str(v).lower() == a for vs in _accounts(entry).values() for v in (vs if isinstance(vs, list) else [vs])) \
        or a in {str(v).lower() for v in _joyclub_accounts(entry)}


def _hash_soon(hass: HomeAssistant, entries: list[Any]) -> None:
    fick = app_fick_of(hass)
    for e in entries:
        if any(not i.get("sha") for pics in e.runtime_data.data.pics.values() for i in pics.values()):
            hass.async_create_background_task(fick.async_hash_missing(e), f"{DOMAIN} media hash {e.entry_id}")


class FicklisteView(HomeAssistantView):
    """GET /api/swinger_companion/v1/fickliste?since=<rev>&account=<id>|person_id=<id> – Einträge mit größerem rev."""

    url = f"{API}/v1/fickliste"
    name = "api:swinger_companion:v1_fickliste"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        try:
            since = int(request.query.get("since") or 0)
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "since: Zahl erwartet")
        entries = _entries_for(hass, request)
        fick = app_fick_of(hass)
        items = [i for e in entries for i in fick.collect(e) if i["rev"] > since]
        hub = sync_of(hass)
        for i in items:  # 0.17 (sync_v1): Änderungszeit je Feld
            if not i.get("deleted"):
                i["field_ts"] = {f: (hub.get(i["person_id"], f"fick/{i['id']}/{f}") or {}).get("ts") for f in ("status", "note", "alias")}
        _hash_soon(hass, entries)
        etag = f'"{fick.rev}"'
        if request.headers.get("If-None-Match") == etag:
            return web.Response(status=HTTPStatus.NOT_MODIFIED, headers={"ETag": etag})
        return web.json_response({"rev": fick.rev, "items": sorted(items, key=lambda i: i["rev"])}, headers={"ETag": etag})




def _one_person(hass: HomeAssistant, person_id: Any, account: Any) -> tuple[Any, web.Response | None]:
    """Genau eine Person über ``person_id`` oder ``account`` (JOYclub-ID oder Name eines Kontos)."""
    entries = [e for e in _entries(hass) if hasattr(e, "runtime_data")]
    if person_id:
        found = [e for e in entries if e.entry_id == str(person_id)]
    elif account not in (None, ""):
        found = [e for e in entries if _has_account(e, account)]
    else:
        return None, _error(HTTPStatus.BAD_REQUEST, "bad_request", "person_id oder account angeben")
    if len(found) != 1:
        return None, _error(HTTPStatus.UNPROCESSABLE_ENTITY, "unknown_account",
                            "Person unbekannt" if not found else "Konto gehört zu mehreren Personen: person_id angeben")
    return found[0], None


class SkriptAdresseView(HomeAssistantView):
    """0.22.2: GET /api/swinger_companion/v1/skript_adresse[?person_id=…|account=…] – die Webhook-Adresse des Userscripts
    samt Schlüssel (``https://…/api/webhook/<id>#<Schlüssel>``), wie die Konfiguration sie für die Browser zeigt. Mit
    ``person_id``/``account`` eine Person, sonst alle (``adressen``). Nur für gekoppelte Geräte; nie im Log."""

    url = f"{API}/v1/skript_adresse"
    name = "api:swinger_companion:v1_skript_adresse"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        from .config_flow import script_address

        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")

        def eintrag(e: Any) -> dict[str, Any]:
            return {"person_id": e.entry_id, "person_label": e.title, "konten": _accounts(e), "adresse": script_address(hass, e)}

        kopf = {"Cache-Control": "no-store"}
        if request.query.get("person_id") or request.query.get("account") not in (None, ""):
            e, err = _one_person(hass, request.query.get("person_id"), request.query.get("account"))
            if err is not None:
                return err
            return web.json_response(eintrag(e), headers=kopf)
        return web.json_response({"adressen": [eintrag(e) for e in _entries(hass) if hasattr(e, "runtime_data")]}, headers=kopf)


def _who(hass: HomeAssistant, client_id: str, body: dict[str, Any]) -> str:
    c = clients_of(hass).clients.get(client_id) or {}
    by = _text(body.get("by")) or f"joyplus {c.get('app_version') or ''} {c.get('device_name') or ''}"
    return " ".join(by.split())[:80]


class F3View(HomeAssistantView):
    """0.20: GET /api/swinger_companion/v1/f3 – Fickliste Format 3 als Datensätze (docs/FORMAT3.md), mit ``_ts``/``_by``
    je Element und der laufenden Nummer ``seq`` des Abgleichs (danach weiter über /v1/sync?prefix=f3/)."""

    url = f"{API}/v1/f3"
    name = "api:swinger_companion:v1_f3"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        hub = sync_of(hass)
        return web.json_response({"seq": hub.seq, "format": 3, **f3_view(hub)})


class SyncView(HomeAssistantView):
    """Abgleich je Einheit nach docs/SYNC.md (sync_v1).

    GET  /api/swinger_companion/v1/sync?since=<seq>[&prefix=cfg/,fick/][&person_id=…|account=…] – alles mit größerer
         laufender Nummer (je Einheit der gültige Stand: ``value`` oder ``deleted``, ``ts``, ``by``). Passt genau eine
         Person, stehen ``person_id`` und ``person_label`` (ihr Anzeigename) einmal in der Antwort.
    POST /api/swinger_companion/v1/sync – ``{person_id|account, now, changes: [{unit, ts, value} | {unit, ts, deleted: true}]}``;
         Antwort je Einheit ``accepted`` (sonst der gültige, jüngere Stand) und ``clock_offset_ms``.
    """

    url = f"{API}/v1/sync"
    name = "api:swinger_companion:v1_sync"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        try:
            since = int(request.query.get("since") or 0)
        except ValueError:
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "since: Zahl erwartet")
        prefixes = tuple(p.strip() for p in (request.query.get("prefix") or "").split(",") if p.strip())
        if any(p.split("/", 1)[0] not in NAMESPACES for p in prefixes):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", f"prefix: {', '.join(n + '/' for n in NAMESPACES)}")
        pids = None
        extra: dict[str, Any] = {}
        if request.query.get("account") or request.query.get("person_id"):
            found = _entries_for(hass, request)
            pids = {e.entry_id for e in found}
            if len(found) == 1:  # 0.18: Anzeigename der Person (früher ``label`` aus /v1/config)
                extra = {"person_id": found[0].entry_id, "person_label": found[0].title}
        items, seq, more = sync_of(hass).since(since, pids, prefixes)
        return web.json_response({"seq": seq, "more": more, **extra, "items": items})

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        client = clients_of(hass).client_for(request)
        if client is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        try:
            body = await request.json()
        except ValueError:
            body = None
        if not isinstance(body, dict) or not isinstance(body.get("changes"), list):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "{person_id|account, now, changes: [...]} erwartet")
        if len(body["changes"]) > MAX_CHANGES:
            return _error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "too_large", f"höchstens {MAX_CHANGES} Änderungen je Anfrage")
        entry, err = _one_person(hass, body.get("person_id"), body.get("account"))
        if err is not None:
            return err
        hub = sync_of(hass)
        offset = clock_offset(body.get("now"))
        results = hub.put(entry.entry_id, body["changes"], _who(hass, client, body), offset)
        return web.json_response({"ok": True, "person_id": entry.entry_id, "seq": hub.seq, "clock_offset_ms": offset,
                                  "results": results})


MEDIA_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/quicktime", "video/webm"}


def _media_of(entry: Any, sha: str) -> tuple[str, str] | None:
    for pid, pics in entry.runtime_data.data.pics.items():
        for k, info in pics.items():
            if info.get("sha") == sha:
                return pid, k
    return None


class SyncAnnounceView(HomeAssistantView):
    """POST /api/swinger_companion/v1/sync/announce – große Daten erst ankündigen (docs/SYNC.md 3.2).

    ``{person_id|account, items: [{unit: "fick/<id>/media/<sha256>", ts, bytes, sha256, mime}]}`` →
    je Eintrag ``have``: ``same`` (liegt schon in HA) oder ``older`` mit ``send: true`` und ``upload`` (PUT dorthin).
    """

    url = f"{API}/v1/sync/announce"
    name = "api:swinger_companion:v1_sync_announce"
    requires_auth = False

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        try:
            body = await request.json()
        except ValueError:
            body = None
        if not isinstance(body, dict) or not isinstance(body.get("items"), list):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "{person_id|account, items: [...]} erwartet")
        entry, err = _one_person(hass, body.get("person_id"), body.get("account"))
        if err is not None:
            return err
        d = entry.runtime_data.data
        out = []
        for it in body["items"][:200]:
            unit = str((it or {}).get("unit") or "") if isinstance(it, dict) else ""
            parts = unit.split("/")
            res: dict[str, Any] = {"unit": unit}
            out.append(res)
            sha = str(it.get("sha256") or (parts[3] if len(parts) == 4 else "")).lower() if isinstance(it, dict) else ""
            if len(parts) != 4 or parts[0] != "fick" or parts[2] != "media" or parts[3].lower() != sha \
                    or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
                res.update(error="unit fick/<id>/media/<sha256> und sha256 nötig")
                continue
            fid = parts[1]
            if d.person(fid) is None and fid not in {p["id"] for p in d.created()}:
                res.update(error=f"{fid}: Eintrag unbekannt")
                continue
            mime = str(it.get("mime") or "")
            if mime not in MEDIA_TYPES:
                res.update(error=f"mime: {', '.join(sorted(MEDIA_TYPES))}")
                continue
            size = it.get("bytes")
            limit = MAX_VIDEO if mime.startswith("video/") else MAX_PIC
            if not isinstance(size, int) or isinstance(size, bool) or not 0 < size <= limit:
                res.update(error=f"bytes: 1 bis {limit}")
                continue
            if _media_of(entry, sha) is not None:
                res.update(have="same")
                continue
            res.update(have="older", send=True,
                       upload=f"{API}/v1/media/{sha}?" + urlencode({"person_id": entry.entry_id, "id": fid, "mime": mime}))
        return web.json_response({"ok": True, "person_id": entry.entry_id, "items": out})


class MediaView(HomeAssistantView):
    """GET /api/swinger_companion/v1/media/<sha256>?w=<px> – Bild/Video (Range) oder Vorschaubild (JPEG)."""

    url = API + "/v1/media/{sha}"
    name = "api:swinger_companion:v1_media"
    requires_auth = False

    async def get(self, request: web.Request, sha: str) -> web.StreamResponse:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        sha = sha.lower()
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "SHA-256 erwartet")
        # 0.21: zuerst die gemeinsame Ablage von Format 3, dann die Bilder der alten Fickliste (je Person)
        f3m = hass.data.get(DOMAIN, {}).get("f3media")
        if f3m is not None and (info := f3m.info(sha)) is not None:
            base = f3m.base
        else:
            hit = app_fick_of(hass).find_media([e for e in _entries(hass) if hasattr(e, "runtime_data")], sha)
            if hit is None:
                return _error(HTTPStatus.NOT_FOUND, "not_found", "Medium unbekannt")
            entry, _pid, info = hit
            base = Path(hass.config.path(PIC_DIR, entry.entry_id))
        path = base / info["file"]
        cache = {"Cache-Control": "private, max-age=31536000, immutable", "ETag": f'"{sha}"'}
        if request.headers.get("If-None-Match") == f'"{sha}"':
            return web.Response(status=HTTPStatus.NOT_MODIFIED, headers=cache)
        if w := request.query.get("w"):
            if str(info.get("type", "")).startswith("video/"):
                return _error(HTTPStatus.NOT_FOUND, "no_poster", "kein Vorschaubild für Videos")
            try:
                want = int(w)
            except ValueError:
                return _error(HTTPStatus.BAD_REQUEST, "bad_request", "w: Zahl erwartet")
            size = next((s for s in THUMB_SIZES if s >= want), THUMB_SIZES[-1])
            thumb = base / THUMB_DIR / f"{sha}_{size}.jpg"
            if (not await hass.async_add_executor_job(thumb.is_file)
                    and not await hass.async_add_executor_job(make_thumb, path, thumb, size)):
                return _error(HTTPStatus.NOT_FOUND, "not_found", "Bild nicht lesbar")
            return web.FileResponse(thumb, headers={**cache, "Content-Type": "image/jpeg"})
        if not await hass.async_add_executor_job(path.is_file):
            return _error(HTTPStatus.NOT_FOUND, "not_found", "Datei fehlt")
        return web.FileResponse(path, headers={**cache, "Content-Type": info.get("type") or "application/octet-stream"})

    async def put(self, request: web.Request, sha: str) -> web.Response:
        """0.17 (media_upload_v1): ein angekündigtes Bild/Video aus JOY+ hochladen (Rohdaten im Body)."""
        from . import pic_dir  # noqa: PLC0415

        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        sha = sha.lower()
        mime = request.query.get("mime") or request.headers.get("Content-Type", "").split(";")[0].strip()
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha) or mime not in MEDIA_TYPES:
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "SHA-256 und mime (Bild oder Video) nötig")
        entry, err = _one_person(hass, request.query.get("person_id"), request.query.get("account"))
        if err is not None:
            return err
        d = entry.runtime_data.data
        fid = request.query.get("id") or ""
        if d.person(fid) is None and fid not in {p["id"] for p in d.created()}:
            return _error(HTTPStatus.NOT_FOUND, "unknown_item", "Eintrag der Fickliste unbekannt")
        if (hit := _media_of(entry, sha)) is not None:
            return web.json_response({"ok": True, "have": "same", "id": hit[0], "key": hit[1]})
        limit = MAX_VIDEO if mime.startswith("video/") else MAX_PIC
        key = "a" + sha[:20]
        rel = pic_rel(fid, key, mime)
        dst = pic_dir(hass, entry) / rel
        tmp = dst.with_name(dst.name + ".upload")
        h = hashlib.sha256()
        size = 0
        await hass.async_add_executor_job(lambda: tmp.parent.mkdir(parents=True, exist_ok=True))
        fh = await hass.async_add_executor_job(tmp.open, "wb")
        try:
            async for chunk in request.content.iter_chunked(1 << 20):
                size += len(chunk)
                if size > limit:
                    raise ValueError("too_large")
                h.update(chunk)
                await hass.async_add_executor_job(fh.write, chunk)
        except ValueError:
            await hass.async_add_executor_job(fh.close)
            await hass.async_add_executor_job(lambda: tmp.unlink(missing_ok=True))
            return _error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "too_large", f"höchstens {limit} Bytes")
        await hass.async_add_executor_job(fh.close)
        if h.hexdigest() != sha or not size:
            await hass.async_add_executor_job(lambda: tmp.unlink(missing_ok=True))
            return _error(HTTPStatus.UNPROCESSABLE_ENTITY, "sha_mismatch", "Inhalt passt nicht zum SHA-256")
        await hass.async_add_executor_job(tmp.replace, dst)
        d.add_pic(fid, key, mime, size, dt_util.utcnow(), sha=sha, by="joyplus")
        entry.runtime_data.store.async_delay_save(d.as_dict, 2)
        return web.json_response({"ok": True, "have": "stored", "id": fid, "key": key, "bytes": size})


def _app_update(hass: HomeAssistant) -> Any:
    from .app_update import APP_DIR, AppUpdate

    d = hass.data[DOMAIN]
    if "app_update" not in d:
        d["app_update"] = AppUpdate(Path(hass.config.path(DOMAIN, APP_DIR)))
    return d["app_update"]


class AppLatestView(HomeAssistantView):
    """GET /api/swinger_companion/v1/app/latest – Version der in HA abgelegten JOY+-APK."""

    url = f"{API}/v1/app/latest"
    name = "api:swinger_companion:v1_app_latest"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        info = await hass.async_add_executor_job(_app_update(hass).info)
        if info is None:
            return _error(HTTPStatus.NOT_FOUND, "no_app", "keine APK in Home Assistant abgelegt")
        return web.json_response({k: v for k, v in info.items() if not k.startswith("_")})


class AppDownloadView(HomeAssistantView):
    """GET /api/swinger_companion/v1/app/download – die JOY+-APK."""

    url = f"{API}/v1/app/download"
    name = "api:swinger_companion:v1_app_download"
    requires_auth = False

    async def get(self, request: web.Request) -> web.StreamResponse:
        from .app_update import APK_MIME

        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        upd = _app_update(hass)
        if not await hass.async_add_executor_job(upd.apk.is_file):
            return _error(HTTPStatus.NOT_FOUND, "no_app", "keine APK in Home Assistant abgelegt")
        return web.FileResponse(upd.apk, headers={"Content-Type": APK_MIME, "Cache-Control": "no-store",
                                                  "Content-Disposition": 'attachment; filename="JOY-Plus.apk"'})


def _error(status: HTTPStatus, code: str, message: str) -> web.Response:
    return web.json_response({"error": code, "message": message}, status=status)


@callback
def async_register_views(hass: HomeAssistant) -> None:
    for view in (PairView(), PairQrView(), InfoView(), AwoChecksView(), FicklisteView(), MediaView(), F3View(), SkriptAdresseView(), SyncView(), SyncAnnounceView(), AppLatestView(), AppDownloadView()):
        hass.http.register_view(view)
