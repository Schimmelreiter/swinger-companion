"""0.9: Schnittstelle für die Android-App JOY+ (Vorgabe JOYplus-HA-Schnittstelle.md, Schema-Version 1).

Kopplung ohne Link-Kopieren: Der Dienst ``pair_app`` erzeugt einen Einmal-Code (128 Bit, 5 Minuten, einmal
einlösbar) und verteilt den Link ``joyplus://pair?…`` als Benachrichtigung an die HA-Companion-App und als
QR-Code in einer HA-Meldung. Die App löst den Code ein und bekommt einen eigenen Geräte-Token; gespeichert wird
nur dessen SHA-256. Kein Zugriff auf HA selbst: die Endpunkte prüfen nur diesen Token.

0.9.0 liefert ``pair_v1`` und ``GET /v1/info``, 0.10.0 ``config_v1`` (``/v1/config``) und ``awo_check_v1``
(``/v1/awo_checks``); weitere Bereiche folgen als eigene Capabilities.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import logging
import secrets
import time
import uuid
from http import HTTPStatus
from typing import Any
from urllib.parse import urlencode

from aiohttp import web
from homeassistant.components import persistent_notification
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .app_config import ConfigError, app_config_of, awo_checks_of
from .const import CONF_NICK, CONF_PLATFORM, CONF_UID, DOMAIN, SUBENTRY_ACCOUNT

_LOGGER = logging.getLogger(__name__)

SCHEMA_VERSION = 1
CAPABILITIES = ["pair_v1", "config_v1", "awo_check_v1"]
CODE_TTL = 300  # Sekunden
STORE_KEY = f"{DOMAIN}.clients"
NOTIFY_TAG = "joyplus_pair"
NOTIFICATION_ID = f"{DOMAIN}_joyplus_pair"
API = "/api/swinger_companion"
MAX_TEXT = 100
MAX_ACCOUNTS = 20


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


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
            self.clients[found]["last_seen"] = dt_util.utcnow().isoformat()
            self._save()
        return found

    def revoke(self, client_ids: list[str]) -> int:
        removed = sum(self.clients.pop(c, None) is not None for c in client_ids)
        if removed:
            self._save()
        return removed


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


async def async_pair_app(hass: HomeAssistant, notify_target: str | None, label: str | None) -> dict[str, Any]:
    """Dienst pair_app: Code erzeugen und den Link verteilen."""
    code = clients_of(hass).new_code(label or "")
    uri = pair_uri(hass, code)
    sent = False
    if notify_target:
        service = notify_target.removeprefix("notify.")
        if hass.services.has_service("notify", service):
            await hass.services.async_call("notify", service, {
                "title": "JOY+ koppeln",
                "message": "Antippen, um JOY+ mit Home Assistant zu verbinden (5 Minuten gültig).",
                "data": {"clickAction": uri, "tag": NOTIFY_TAG},
            }, blocking=True)
            sent = True
        else:
            _LOGGER.warning("Benachrichtigungsdienst notify.%s nicht gefunden, nur QR-Code", service)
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


def _person(hass: HomeAssistant, entry: Any) -> dict[str, Any]:
    return app_config_of(hass).view(entry.entry_id, entry.title, _accounts(entry))


def _entries(hass: HomeAssistant) -> list[Any]:
    return [e for e in hass.config_entries.async_entries(DOMAIN) if not e.disabled_by]


def _etag(rev: int) -> str:
    return f'"{rev}"'


class ConfigView(HomeAssistantView):
    """GET /api/swinger_companion/v1/config – alle Personen mit ihren Einstellungen."""

    url = f"{API}/v1/config"
    name = "api:swinger_companion:v1_config"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        rev = app_config_of(hass).rev
        if request.headers.get("If-None-Match") == _etag(rev):
            return web.Response(status=HTTPStatus.NOT_MODIFIED, headers={"ETag": _etag(rev)})
        persons = {e.entry_id: _person(hass, e) for e in _entries(hass)}
        return web.json_response({"rev": rev, "persons": persons}, headers={"ETag": _etag(rev)})


class PersonConfigView(HomeAssistantView):
    """GET/PUT /api/swinger_companion/v1/config/persons/<person_id> – eine Person lesen oder ändern."""

    url = API + "/v1/config/persons/{person_id}"
    name = "api:swinger_companion:v1_config_person"
    requires_auth = False

    async def get(self, request: web.Request, person_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        entry = next((e for e in _entries(hass) if e.entry_id == person_id), None)
        if entry is None:
            return _error(HTTPStatus.NOT_FOUND, "unknown_person", "Person unbekannt")
        p = _person(hass, entry)
        if request.headers.get("If-None-Match") == _etag(p["rev"]):
            return web.Response(status=HTTPStatus.NOT_MODIFIED, headers={"ETag": _etag(p["rev"])})
        return web.json_response({"rev": app_config_of(hass).rev, "person_id": person_id, **p}, headers={"ETag": _etag(p["rev"])})

    async def put(self, request: web.Request, person_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        entry = next((e for e in _entries(hass) if e.entry_id == person_id), None)
        if entry is None:
            return _error(HTTPStatus.NOT_FOUND, "unknown_person", "Person unbekannt")
        try:
            body = await request.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return _error(HTTPStatus.BAD_REQUEST, "bad_request", "JSON-Objekt erwartet")
        cfg = app_config_of(hass)
        cur = _person(hass, entry)
        base = body.get("base_rev")
        if not isinstance(base, int) or isinstance(base, bool) or base < cur["rev"]:
            return web.json_response({"error": "conflict", "message": "Einstellungen wurden inzwischen geändert",
                                      "rev": cfg.rev, "person_id": person_id, **cur}, status=HTTPStatus.CONFLICT)
        try:
            cfg.from_app(person_id, body)
        except ConfigError as err:
            return _error(HTTPStatus.UNPROCESSABLE_ENTITY, "invalid", str(err))
        p = _person(hass, entry)
        return web.json_response({"rev": cfg.rev, "person_id": person_id, **p}, headers={"ETag": _etag(p["rev"])})


class AwoChecksView(HomeAssistantView):
    """GET /api/swinger_companion/v1/awo_checks?event=<id> – Prüfdatensätze des Skripts (Gäste, Einstellungen, Ergebnis)."""

    url = f"{API}/v1/awo_checks"
    name = "api:swinger_companion:v1_awo_checks"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if clients_of(hass).client_for(request) is None:
            return _error(HTTPStatus.UNAUTHORIZED, "unauthorized", "Gerät nicht (mehr) gekoppelt")
        event = request.query.get("event") or None
        return web.json_response({"items": awo_checks_of(hass).get(event)})


def _error(status: HTTPStatus, code: str, message: str) -> web.Response:
    return web.json_response({"error": code, "message": message}, status=status)


@callback
def async_register_views(hass: HomeAssistant) -> None:
    for view in (PairView(), PairQrView(), InfoView(), ConfigView(), PersonConfigView(), AwoChecksView()):
        hass.http.register_view(view)
