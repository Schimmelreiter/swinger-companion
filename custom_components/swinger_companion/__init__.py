"""Swinger Companion: receives the data of the userscripts (Fickliste, meetings) for one person."""

from __future__ import annotations

import base64
import copy
import json
import logging
import re
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import quote

import voluptuous as vol
from aiohttp import web
from homeassistant.components import webhook
from homeassistant.components.http import HomeAssistantView
from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, Platform
from homeassistant.core import Event, HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.debounce import Debouncer
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util

from .const import (
    MAX_VIDEO,
    CONF_KEY,
    CONF_NICK,
    CONF_PLATFORM,
    CONF_SIGN,
    CONF_UID,
    CONF_WEBHOOK_ID,
    DOMAIN,
    MAX_BODY,
    PAYLOAD_FORMAT,
    PIC_DIR,
    PIC_URL,
    PLATFORM_NAMES,
    SIGNAL_UPDATE,
    SUBENTRY_ACCOUNT,
    SUBENTRY_FICKLISTE,
    THUMB_URL,
    F3M_URL,
)
from .data import PersonData, decrypt, encrypt, parse_part, parse_pic, pic_rel, sign
from .entity import PERSON_PRE, async_move_to_fickliste, async_person_device, async_remove_stale_devices
from .konto import Konto
from .sync import CalendarSync
from . import video_parts
from .app_config import AWO_MAX_LATEST
from .app_sync import clock_offset, observe_fick
from .media_import import _remux_ts, import_dir

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.BINARY_SENSOR, Platform.CALENDAR, Platform.SELECT, Platform.SENSOR, Platform.TEXT]
ANSWERS = {"accept": "yes", "reject": "no", "delete": "delete", "keep": "keep"}
STORE_VERSION = 1


@dataclass
class Runtime:
    store: Store
    data: PersonData
    kstore: Store | None = None
    konten: dict[str, Konto] | None = None
    # Gerät der Person (Eintrag); Fickliste-Personen und Konten hängen darunter (via_device_id, HA 2026.11)
    person_device_id: str | None = None
    # 0.23: Fickliste der Geräte und Sensoren aus Format 3 (f3fick.F3Liste)
    fick: Any = None

    def save_konten(self) -> None:
        if self.kstore is not None and self.konten is not None:
            self.kstore.async_delay_save(lambda: {k: v.as_dict() for k, v in (self.konten or {}).items()}, 2)


PARTY_STATUS_TEXT = {"registered": "Angemeldet", "waitlist": "Angemeldet", "bookmarked": "Vorgemerkt"}


def partylisten(konten: list[Any], platform: str) -> list[dict[str, Any]]:
    """0.25.1: kommende Partys aller eigenen Konten einer Seite (alle Personen des Haushalts) für „Partys synchronisieren“
    im Skript: je Konto Nick, Stand (ms) und ob er vollständig ist, die Partys wie im früheren Export (Datum TT.MM.JJJJ)."""
    out: list[dict[str, Any]] = []
    for k in konten:
        if k.platform != platform:
            continue
        staende = [s for s in (k.push, k.pull) if s is not None]
        at = max((s.at for s in staende), default=None)
        events = [{
            "id": t.event_id, "url": t.url, "name": t.title, "location": t.location or t.city,
            "date": dt_util.as_local(t.start).strftime("%d.%m.%Y %H:%M"),
            "status": PARTY_STATUS_TEXT.get(t.status, "Angemeldet"),
        } for t in sorted((k.data or {}).values(), key=lambda t: t.start)]
        out.append({"uid": str(k.options.get(CONF_UID) or ""), "nick": str(k.options.get(CONF_NICK) or ""), "title": k.title,
                    "at": int(at.timestamp() * 1000) if at else 0, "complete": bool(staende) and bool(k.last_update_success),
                    "events": events})
    return out


def alle_konten(hass: HomeAssistant) -> list[Konto]:
    """Alle Konten aller geladenen Einträge (für den Kalender-Abgleich)."""
    out: list[Konto] = []
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        out += list((entry.runtime_data.konten or {}).values())
    return out


type SCConfigEntry = ConfigEntry[Runtime]


def account_key(platform: str, uid: str, nick: str) -> str:
    return f"{platform}:{uid or nick.lower()}"


def subentry_for(entry: ConfigEntry, platform: str, uid: str, nick: str) -> ConfigSubentry | None:
    """The account's subentry: by its key, or (added by hand without ID) by platform and nick."""
    key = account_key(platform, uid, nick)
    subs = [s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_ACCOUNT]
    for sub in subs:
        if sub.unique_id == key:
            return sub
    for sub in subs:
        if sub.data.get(CONF_PLATFORM) == platform and nick and str(sub.data.get(CONF_NICK) or "").lower() == nick.lower():
            return sub
    return None


def pic_dir(hass: HomeAssistant, entry: ConfigEntry) -> Path:
    return Path(hass.config.path(PIC_DIR, entry.entry_id))


def pic_url(entry: ConfigEntry, pid: str, key: str) -> str:
    path = PIC_URL.format(entry_id=entry.entry_id, pid=quote(pid, safe=""), key=quote(key, safe=""))
    return f"{path}?s={sign(entry.data[CONF_SIGN], entry.entry_id, 'pic', pid, key)}"


def _write(path: Path, raw: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(raw)
    tmp.replace(path)


def _finish_video(part: Path, target: Path) -> int:
    """Received MPEG-TS → MP4 under its final name; returns its size (0 when it failed)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    part.replace(target)
    video_parts.drop(part)
    _remux_ts(target)
    return target.stat().st_size if target.is_file() else 0


def _unlink(base: Path, files: list[str]) -> None:
    for rel in files:
        path = (base / rel).resolve()
        if base.resolve() in path.parents:
            path.unlink(missing_ok=True)


def thumb_url(entry: ConfigEntry, data: Any, pid: str) -> str | None:
    # 0.23: aus Format 3 – das erste Bild der Person als Vorschaubild
    bild = next((m for m in data.medien(pid) if m["art"] != "video"), None)
    return f3m_url(entry, bild["sha"], 160) if bild else None


def f3m_url(entry: ConfigEntry, sha: str, w: int | None = None) -> str:
    """0.23: signierte Adresse einer Format-3-Datei (die Oberfläche kann für <img> kein Token schicken)."""
    path = F3M_URL.format(entry_id=entry.entry_id, sha=sha)
    return f"{path}?s={sign(entry.data[CONF_SIGN], entry.entry_id, 'f3m', sha)}" + (f"&w={w}" if w else "")


CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
STATUS_OPTIONS = ["none", "want", "done", "no", "never"]


async def _register_icons(hass: HomeAssistant) -> None:
    """Icon set sc:schlampe, sc:penis, ... for the frontend."""
    try:
        from homeassistant.components.frontend import add_extra_js_url
        from homeassistant.components.http import StaticPathConfig
    except ImportError:  # frontend package missing (tests)
        return
    path = Path(__file__).parent / "frontend" / "sc-icons.js"
    await hass.http.async_register_static_paths([StaticPathConfig(f"/{DOMAIN}/sc-icons.js", str(path), True)])
    version = (await hass.async_add_executor_job(path.stat)).st_mtime_ns
    try:
        add_extra_js_url(hass, f"/{DOMAIN}/sc-icons.js?v={version}")
    except KeyError:  # frontend not loaded (tests)
        pass


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if hass.http is not None:
        await _register_icons(hass)
    # 0.7: Kalender-Abgleich (aus ha-joyclub) – gemeinsam für alle Konten
    sync = CalendarSync(hass)
    await sync.async_load()
    hass.data.setdefault(DOMAIN, {})["sync"] = sync
    # 0.7: gemeinsames Gedächtnis der Skripte (lesbar, SQLite im Konfigurationsordner)
    from .gedaechtnis import Gedaechtnis

    ged = Gedaechtnis(Path(hass.config.path(DOMAIN, "gedaechtnis.db")))
    hass.data[DOMAIN]["gedaechtnis"] = ged

    async def _ged_zu(_event: Event) -> None:
        # Kalender-Abgleich nicht mehr nachlaufen lassen (Debouncer-Zeitgeber)
        if (deb := hass.data[DOMAIN].get("debouncer")) is not None:
            deb.async_shutdown()
        await hass.async_add_executor_job(ged.schliessen)
        if (unsub := hass.data[DOMAIN].get("partys_unsub")) is not None:
            unsub()

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, _ged_zu)

    async def _run_sync() -> None:
        await sync.async_sync([(k, k) for k in alle_konten(hass)])

    hass.data[DOMAIN]["debouncer"] = Debouncer(hass, _LOGGER, cooldown=10, immediate=False, function=_run_sync)

    # 0.9: Schnittstelle für die App JOY+ (Kopplung, /v1/info)
    from .app_api import AppClients, async_pair_app, async_register_views

    clients = AppClients(hass)
    await clients.async_load()
    hass.data[DOMAIN]["app_clients"] = clients
    # Einstellungen je Person (über sync_v1) und Prüfdatensätze des AWO-Faktors
    from .app_config import AppConfig, AwoChecks

    app_cfg, awo_checks = AppConfig(hass), AwoChecks(hass)
    await app_cfg.async_load()
    await awo_checks.async_load()
    hass.data[DOMAIN]["app_config"] = app_cfg
    hass.data[DOMAIN]["awo_checks"] = awo_checks
    # 0.18.1: Prüfläufe der Debug-Version des Userscripts (Paare zweier eigener Konten)
    from .pruef import PruefStore

    pruef = PruefStore(hass)
    await pruef.async_load()
    hass.data[DOMAIN]["pruef"] = pruef
    # 0.11: Fickliste und Medien für JOY+
    from .app_fick import AppFick

    app_fick = AppFick(hass)
    await app_fick.async_load()
    hass.data[DOMAIN]["app_fick"] = app_fick
    # 0.21: Dateien der Fickliste Format 3 (nach SHA-256, gemeinsam für alle eigenen Personen)
    from .f3media import F3Media

    f3m = F3Media(hass)
    await f3m.async_load()
    hass.data[DOMAIN]["f3media"] = f3m
    hass.async_add_executor_job(f3m.cleanup_parts)
    # 0.17: Abgleich je Einheit nach docs/SYNC.md (sync_v1)
    from .app_sync import SyncHub, setup_bridges

    hub = SyncHub(hass)
    await hub.async_load()
    hass.data[DOMAIN]["app_sync"] = hub
    setup_bridges(hass, hub)

    # 0.23: Änderungen an der Fickliste (Format 3) → Geräte und Sensoren aller Einträge aktualisieren
    @callback
    def _f3_geaendert(pid: str, units: list[str], _by: str) -> None:
        from . import f3 as f3mod  # noqa: PLC0415

        if pid != f3mod.F3_PID or not any(u.startswith(("f3/eintrag/", "f3/treffen/", "f3/bezug/", "f3/konto/", "f3/person/", "f3/ich/")) for u in units):
            return
        for e in hass.config_entries.async_loaded_entries(DOMAIN):
            if getattr(getattr(e, "runtime_data", None), "fick", None) is not None:
                async_dispatcher_send(hass, SIGNAL_UPDATE.format(e.entry_id))
                async_remove_stale_devices(hass, e)

    hub.listeners.append(_f3_geaendert)
    # 0.22: Event-Historie (f3/party/…): alle 10 Minuten aus den Terminen der Konten, Gästelisten am Partytag
    from homeassistant.helpers.event import async_track_time_interval

    from .partys import PartyHistorie

    from .gastbilder import GastBilder

    bilder = GastBilder(hass, f3m)
    await bilder.async_load()
    historie = PartyHistorie(hub, lambda: alle_konten(hass), bilder)
    hass.data[DOMAIN]["partys"] = historie

    async def _partys(_now: Any = None) -> None:
        try:
            await historie.async_lauf()
        except Exception:  # noqa: BLE001 – ein Fehler hier darf nichts anderes aufhalten
            _LOGGER.exception("Event-Historie")

    hass.data[DOMAIN]["partys_unsub"] = async_track_time_interval(hass, _partys, timedelta(minutes=10))
    hass.data[DOMAIN]["version"] = str((await async_get_integration(hass, DOMAIN)).version or "")
    if hass.http is not None:
        async_register_views(hass)

    async def pair_app(call: ServiceCall) -> ServiceResponse:
        return await async_pair_app(hass, call.data.get("notify_target"), call.data.get("label"))

    hass.services.async_register(DOMAIN, "pair_app", pair_app, schema=vol.Schema({
        vol.Optional("notify_target"): cv.string, vol.Optional("label"): cv.string}),
        supports_response=SupportsResponse.OPTIONAL)

    async def refresh(call: ServiceCall) -> None:
        for k in alle_konten(hass):
            for c in (k.events, k.clubmail):
                if c is not None:
                    await c.async_request_refresh()
        await hass.data[DOMAIN]["debouncer"].async_call()

    async def answer(call: ServiceCall) -> None:
        sync.decide(str(call.data["event_id"]), ANSWERS[call.data["answer"]])
        await _run_sync()

    async def preview(call: ServiceCall) -> ServiceResponse:
        """Was der nächste Abgleich täte, ohne etwas zu ändern."""
        return {"actions": await sync.async_sync([(k, k) for k in alle_konten(hass)], dry_run=True)}

    hass.services.async_register(DOMAIN, "refresh", refresh)

    hass.services.async_register(DOMAIN, "preview", preview, supports_response=SupportsResponse.ONLY)

    async def partys_nachtragen(call: ServiceCall) -> dict:
        """0.22: vergangene Partys (Links, je Zeile) in die Event-Historie übernehmen."""
        from .partys import async_nachtragen

        zeilen = str(call.data.get("links") or "").splitlines()
        return {"partys": await async_nachtragen(hass.data[DOMAIN]["partys"], zeilen, probelauf=call.data.get("probelauf", False))}

    hass.services.async_register(DOMAIN, "partys_nachtragen", partys_nachtragen, schema=vol.Schema(
        {vol.Required("links"): cv.string, vol.Optional("probelauf", default=False): cv.boolean}),
                                 supports_response=SupportsResponse.OPTIONAL)
    hass.services.async_register(DOMAIN, "answer", answer, schema=vol.Schema(
        {vol.Required("event_id"): cv.string, vol.Required("answer"): vol.In(list(ANSWERS))}))

    async def _target(call: ServiceCall) -> tuple[SCConfigEntry, str]:
        dev = dr.async_get(hass).async_get(call.data["device_id"])
        for ident in (i for d, i in (dev.identifiers if dev else set()) if d == DOMAIN):
            if ident.startswith(PERSON_PRE):
                # 0.25: gemeinsames Gerät – die eigene Person aus „ich“, sonst die einzige, die die Person führt
                pid = ident[len(PERSON_PRE):]
                kand = [e for e in hass.config_entries.async_loaded_entries(DOMAIN)
                        if e.entry_id in dev.config_entries and e.runtime_data.fick.person(pid)]
                if call.data.get("ich"):
                    kand = [e for e in kand if call.data["ich"] in (e.entry_id, e.title)]
                if len(kand) == 1:
                    return kand[0], pid
                if len(kand) > 1:
                    raise ServiceValidationError(translation_domain=DOMAIN, translation_key="which_own_person")
                continue
            if "_p_" in ident:
                eid, pid = ident.split("_p_", 1)
                entry = hass.config_entries.async_get_entry(eid)
                if entry and entry.state is ConfigEntryState.LOADED and entry.runtime_data.fick.person(pid):
                    return entry, pid
        raise ServiceValidationError(translation_domain=DOMAIN, translation_key="not_a_person")

    async def set_status(call: ServiceCall) -> None:
        entry, pid = await _target(call)
        st = call.data["status"]
        await async_changed(hass, entry, pid, status=None if st == "none" else st)

    async def set_notes(call: ServiceCall) -> None:
        entry, pid = await _target(call)
        await async_changed(hass, entry, pid, notes=call.data.get("notes") or "")

    async def add_meet(call: ServiceCall) -> None:
        entry, pid = await _target(call)
        d = call.data
        meet = {"id": "m" + secrets.token_hex(5), "date": d["date"].isoformat(), "where": d.get("where") or "", "club": d.get("club") or "",
                "note": d.get("note") or "", "link": d.get("link") or "", "at": int(time.time() * 1000)}
        if d.get("time"):
            meet["time"] = d["time"].strftime("%H:%M")
        await async_changed(hass, entry, pid, meet=meet)

    async def import_files(call: ServiceCall) -> ServiceResponse:
        entry, pid = await _target(call)
        src = Path(call.data["path"])
        cfg = Path(hass.config.config_dir).resolve()
        ok = await hass.async_add_executor_job(lambda: src.is_dir() and (hass.config.is_allowed_path(str(src)) or src.resolve().is_relative_to(cfg)))
        if not ok:
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="bad_folder")
        rt = entry.runtime_data
        res = await hass.async_add_executor_job(import_dir, src, pic_dir(hass, entry), pid, dict(rt.data.pics.get(pid) or {}))
        now = dt_util.utcnow()
        for a in res["added"]:
            rt.data.add_pic(pid, a["key"], a["type"], a["size"], now, sha=a["sha"], source="local")
        for a in res["upgraded"]:
            old = (rt.data.pics.get(pid) or {}).get(a["key"]) or {}
            rt.data.add_pic(pid, a["key"], a["type"], a["size"], now, sha=a["sha"], source=old.get("source") or "script", upgraded=True)
        rt.store.async_delay_save(rt.data.as_dict, 1)
        # 0.23: dieselben Dateien als selbst zugefügte Medien der Person in Format 3 (gemeinsame Ablage _f3/)
        f3m = hass.data[DOMAIN].get("f3media")
        if f3m is not None and (res["added"] or res["upgraded"]):
            from .f3fick import medium_ablegen  # noqa: PLC0415

            ch = []
            for a in res["added"] + res["upgraded"]:
                info = await hass.async_add_executor_job(medium_ablegen, f3m, pic_dir(hass, entry) / pic_rel(pid, a["key"], a["type"]), a["type"])
                if info is None:
                    continue
                f3m.add(info["sha"], info["datei"])
                wert = {"art": "video" if a["type"].startswith("video/") else "bild", "src": "", "sha": info["sha"], "at": int(time.time() * 1000)}
                wert.update({k: info["datei"][k] for k in ("dhash", "px") if k in info["datei"]})
                ch.append((f"f3/person/{pid}/medium/{a['key']}", wert))
            rt.fick._schreiben(ch)
        async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))
        return {"added": len(res["added"]), "upgraded": len(res["upgraded"]), "videos": sum(a["type"].startswith("video/") for a in res["added"]),
                "duplicates": res["duplicates"], "skipped": res["skipped"]}

    dev = {vol.Required("device_id"): cv.string, vol.Optional("ich"): cv.string}
    hass.services.async_register(DOMAIN, "import_files", import_files, schema=vol.Schema({**dev, vol.Required("path"): cv.string}),
                                 supports_response=SupportsResponse.OPTIONAL)
    hass.services.async_register(DOMAIN, "set_status", set_status, schema=vol.Schema({**dev, vol.Required("status"): vol.In(STATUS_OPTIONS)}))
    hass.services.async_register(DOMAIN, "set_notes", set_notes, schema=vol.Schema({**dev, vol.Optional("notes", default=""):
                                                                               vol.All(cv.string, vol.Length(max=8000))}))
    hass.services.async_register(DOMAIN, "add_meet", add_meet, schema=vol.Schema({
        **dev, vol.Required("date"): cv.date, vol.Optional("time"): cv.time, vol.Optional("where"): cv.string,
        vol.Optional("club"): cv.string, vol.Optional("link"): cv.url, vol.Optional("note"): cv.string}))

    async def f3_import(call: ServiceCall) -> dict[str, Any]:
        """0.20: Einheiten der Fickliste Format 3 aus einer Datei in /config übernehmen (Umzug, nur Administratoren).

        Datei: ``{"changes": [{unit, ts, value} | {unit, ts, deleted: true}]}``; je Einheit gewinnt wie immer die jüngere.
        ``dry_run``: nur prüfen und zählen, nichts speichern."""
        from .app_sync import SyncHub, sync_of  # noqa: PLC0415

        path = Path(hass.config.path(call.data["file"])).resolve()
        if not str(path).startswith(str(Path(hass.config.config_dir).resolve()) + "/") or not path.is_file():
            raise HomeAssistantError(f"Datei nicht unter /config gefunden: {call.data['file']}")
        data = await hass.async_add_executor_job(lambda: json.loads(path.read_text("utf-8")))
        changes = [c for c in (data.get("changes") or []) if isinstance(c, dict) and str(c.get("unit") or "").startswith("f3/")]
        hub = sync_of(hass)
        target = hub
        if call.data.get("dry_run"):
            target = SyncHub(None)
            target.persons = copy.deepcopy(hub.persons)
            target.seq = hub.seq
        res: list[dict[str, Any]] = []
        for i in range(0, len(changes), 2000):
            res += target.put("umzug", changes[i:i + 2000], str(call.data.get("by") or "umzug"))
        bad = [r for r in res if not r.get("accepted")]
        return {"changes": len(changes), "accepted": len(res) - len(bad), "rejected": len(bad),
                "errors": [{"unit": r["unit"], "error": r.get("error") or "älter als der Stand in HA"} for r in bad[:50]],
                "dry_run": bool(call.data.get("dry_run"))}

    from homeassistant.helpers.service import async_register_admin_service  # noqa: PLC0415

    async_register_admin_service(hass, DOMAIN, "f3_import", f3_import, schema=vol.Schema({
        vol.Required("file"): cv.string, vol.Optional("dry_run", default=False): cv.boolean, vol.Optional("by"): cv.string}),
        supports_response=SupportsResponse.ONLY)
    return True


async def async_changed(hass: HomeAssistant, entry: SCConfigEntry, pid: str, **kw: Any) -> None:
    """A change made in Home Assistant (0.23: als Format-3-Einheiten in den Abgleich, die Skripte übernehmen sie)."""
    try:
        entry.runtime_data.fick.aendern(pid, **kw)
    except ValueError as err:
        raise ServiceValidationError(str(err)) from err
    async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))
    if "alias" in kw:
        async_remove_stale_devices(hass, entry)


async def async_remove_config_entry_device(hass: HomeAssistant, entry: SCConfigEntry, device: dr.DeviceEntry) -> bool:
    """Devices of persons that are no longer in the list may be removed by hand."""
    ids = {i for d, i in device.identifiers if d == DOMAIN}
    pids = {p["id"] for p in entry.runtime_data.fick.persons}
    return (not any(i == f"{entry.entry_id}_p_{pid}" or i == f"{PERSON_PRE}{pid}" for i in ids for pid in pids)
            and entry.entry_id not in ids)


async def async_setup_entry(hass: HomeAssistant, entry: SCConfigEntry) -> bool:
    store: Store = Store(hass, STORE_VERSION, f"{DOMAIN}.{entry.entry_id}")
    kstore: Store = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.konten")
    gespeichert = await kstore.async_load() or {}
    if not any(s.subentry_type == SUBENTRY_FICKLISTE for s in entry.subentries.values()):
        # 0.7: feste Gruppe "Fickliste" (vor dem Update-Listener angelegt, löst also kein Neuladen aus)
        hass.config_entries.async_add_subentry(entry, ConfigSubentry(
            data={}, subentry_type=SUBENTRY_FICKLISTE, title="Fickliste", unique_id=SUBENTRY_FICKLISTE))
    entry.runtime_data = rt = Runtime(store, PersonData.from_dict(await store.async_load()), kstore, {})
    rt.person_device_id = async_person_device(hass, entry)
    # 0.23: Fickliste aus Format 3; Geräte und Entitäten der Format-2-Personen ziehen um, wo das eindeutig ist
    from .f3fick import F3Liste

    rt.fick = F3Liste(hass.data[DOMAIN]["app_sync"], entry, hass.data[DOMAIN].get("f3media"))
    async_umzug_f3(hass, entry)
    sync: CalendarSync = hass.data[DOMAIN]["sync"]
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_ACCOUNT:
            k = Konto(hass, entry, sub, gespeichert.get(sub.subentry_id), lambda: sync.rules)
            k._on_change.append(lambda _k: (rt.save_konten(), hass.async_create_task(hass.data[DOMAIN]["debouncer"].async_call())))
            rt.konten[sub.subentry_id] = k
    if not hass.data.get(f"{DOMAIN}_view"):
        hass.http.register_view(ThumbView())
        hass.http.register_view(PicView())
        hass.http.register_view(F3MView())
        hass.data[f"{DOMAIN}_view"] = True
    webhook.async_register(hass, DOMAIN, f"Swinger Companion {entry.title}", entry.data[CONF_WEBHOOK_ID],
                           _handle_webhook, allowed_methods=["POST"], local_only=False)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    async_move_to_fickliste(hass, entry)
    # 0.25: ein gemeinsames Gerät je Person – alte Geräte (eines je eigener Person) weg, Entitäts-IDs einmal angleichen
    async_remove_stale_devices(hass, entry)
    async_ids_angleichen(hass, entry)
    entry.async_on_unload(entry.add_update_listener(_reload))
    # Abruf durch Home Assistant (Pull) im Hintergrund starten: ein Fehler dort hält den Eintrag nicht auf
    for k in rt.konten.values():
        entry.async_create_background_task(hass, k.async_pull_start(), f"{DOMAIN} pull {k.title}")
    hass.async_create_task(hass.data[DOMAIN]["debouncer"].async_call())
    return True


async def _reload(hass: HomeAssistant, entry: SCConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: SCConfigEntry) -> bool:
    webhook.async_unregister(hass, entry.data[CONF_WEBHOOK_ID])
    rt = entry.runtime_data
    await rt.store.async_save(rt.data.as_dict())
    for k in (rt.konten or {}).values():
        await k.async_pull_stop()
    if rt.kstore is not None:
        await rt.kstore.async_save({key: k.as_dict() for key, k in (rt.konten or {}).items()})
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: SCConfigEntry) -> None:
    if (cfg := hass.data.get(DOMAIN, {}).get("app_config")) is not None:
        cfg.remove(entry.entry_id)
    if (checks := hass.data.get(DOMAIN, {}).get("awo_checks")) is not None:
        checks.remove(entry.entry_id)
    if (fick := hass.data.get(DOMAIN, {}).get("app_fick")) is not None:
        fick.items.pop(entry.entry_id, None)
    if (hub := hass.data.get(DOMAIN, {}).get("app_sync")) is not None:
        hub.remove(entry.entry_id)
    await Store(hass, STORE_VERSION, f"{DOMAIN}.{entry.entry_id}").async_remove()
    await Store(hass, 1, f"{DOMAIN}.{entry.entry_id}.konten").async_remove()


def _entry_for_webhook(hass: HomeAssistant, webhook_id: str) -> SCConfigEntry | None:
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        if entry.data.get(CONF_WEBHOOK_ID) == webhook_id:
            return entry
    return None


async def _handle_webhook(hass: HomeAssistant, webhook_id: str, request: web.Request) -> web.Response:
    entry = _entry_for_webhook(hass, webhook_id)
    if entry is None:
        return web.json_response({"error": "unknown"}, status=HTTPStatus.NOT_FOUND)
    if (request.content_length or 0) > MAX_BODY:
        return web.json_response({"error": "too large"}, status=HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"error": "no json"}, status=HTTPStatus.BAD_REQUEST)
    key = entry.data[CONF_KEY]
    try:
        payload = decrypt(key, body)
    except ValueError:
        _LOGGER.warning("Swinger Companion %s: data with a wrong key – is the address in the script up to date?", entry.title)
        return web.json_response({"error": "key"}, status=HTTPStatus.FORBIDDEN)
    if payload.get("format") != PAYLOAD_FORMAT or payload.get("v") != 1:
        _LOGGER.warning("Swinger Companion %s: data in an unknown format (%s %s) rejected", entry.title, payload.get("format"), payload.get("v"))
        return web.json_response({"error": "format"}, status=HTTPStatus.BAD_REQUEST)
    if payload.get("kind") in F3_KINDS:
        return web.json_response(encrypt(entry.data[CONF_KEY], await _handle_f3media(hass, payload)))
    # 0.21: die Fickliste kommt aus dem Skript nur noch als Format 3 (sync_v1, f3/…); alte Skripte werden abgewiesen
    if FORMAT2_SCRIPT_LOCKED and payload.get("kind") in FORMAT2_KINDS:
        _LOGGER.info("Swinger Companion %s: Fickliste Format 2 from script %s rejected (update the script)",
                     entry.title, str(payload.get("script") or "")[:12])
        return web.json_response(encrypt(key, {"ok": False, "error": "format2", "text": "Fickliste Format 2 wird nicht mehr angenommen – Skript aktualisieren"}),
                                 status=HTTPStatus.GONE)
    if payload.get("kind") == "pic":
        return await _handle_pic(hass, entry, payload)
    if payload.get("kind") == "vidpart":
        return await _handle_vidpart(hass, entry, payload)
    if payload.get("kind") == "vidresume":
        return await _handle_vidresume(hass, entry, payload)
    if payload.get("kind") == "rec":
        return await _handle_rec(hass, entry, payload)
    if payload.get("kind") == "pruef":
        return web.json_response(encrypt(key, hass.data[DOMAIN]["pruef"].handle(payload)))
    if payload.get("kind") == "mem":
        ged = hass.data[DOMAIN]["gedaechtnis"]
        quelle = f"{payload.get('platform') or ''}:{(payload.get('account') or {}).get('nick') or ''} {payload.get('script') or ''}".strip()
        try:
            seit = int(payload.get("since") or 0)
        except (TypeError, ValueError):
            seit = 0
        ans = await hass.async_add_executor_job(ged.abgleichen, seit, payload.get("changes") or [], quelle,
                                                clock_offset(payload.get("now")))
        return web.json_response(encrypt(key, ans))
    if payload.get("kind") == "sync":
        return web.json_response(encrypt(key, _handle_sync(hass, entry, payload)))
    if payload.get("kind") == "partys":
        # 0.25.1: Partylisten der eigenen Konten (Skript „Partys synchronisieren“ ohne Export/Zwischenablage)
        pf = str(payload.get("platform") or "joyclub")
        return web.json_response(encrypt(key, {"ok": True, "konten": partylisten(alle_konten(hass), pf)}))
    if payload.get("kind") == "awocheck":
        res = hass.data[DOMAIN]["awo_checks"].add(entry.entry_id, payload, source="script")
        return web.json_response(encrypt(key, {"ok": False} if res is None else {"ok": True, **res}))
    if payload.get("kind") == "awoget":
        # 0.16: neueste AWO-Werte dieser Person für die Event-Listen des Skripts (auch aus JOY+), ohne Gästeliste
        ids = [str(e) for e in (payload.get("event_ids") or []) if str(e).isdigit()][:AWO_MAX_LATEST]
        items = [{k: c.get(k) for k in ("event_id", "awo", "computed_at", "source", "guest_hash", "script")}
                 for c in hass.data[DOMAIN]["awo_checks"].latest(ids, {entry.entry_id})]
        return web.json_response(encrypt(key, {"ok": True, "items": items}))
    platform = str(payload.get("platform") or "")
    acc = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    uid, nick = str(acc.get(CONF_UID) or ""), str(acc.get(CONF_NICK) or "").strip()
    if platform not in PLATFORM_NAMES or not (uid or nick):
        _LOGGER.warning("Swinger Companion %s: %s data from platform %r without a known account rejected (script %s)",
                        entry.title, payload.get("kind"), platform, payload.get("script"))
        return web.json_response({"error": "account"}, status=HTTPStatus.BAD_REQUEST)
    sub = subentry_for(entry, platform, uid, nick)
    akey = sub.unique_id if sub is not None and sub.unique_id else account_key(platform, uid, nick)
    rt = entry.runtime_data
    if payload.get("kind") in ("cal", "msg", "konto"):
        return await _handle_konto(hass, entry, payload, sub, platform, uid, nick, akey)
    rt.data.ack(payload.get("ack"))
    if files := rt.data.drop_pics(payload.get("dropPics")):
        await hass.async_add_executor_job(_unlink, pic_dir(hass, entry), files)
    try:
        need = rt.data.apply(payload, akey, dt_util.utcnow())
    except ValueError:
        return web.json_response({"error": "persons"}, status=HTTPStatus.BAD_REQUEST)
    # 0.17 (sync_v1): Felder der Fickliste mit ihrer Änderungszeit in den Abgleich (neuere gewinnen)
    observe_fick(hass.data[DOMAIN]["app_sync"], entry, clock_offset(payload.get("now")),
                 f"script {str(payload.get('script') or '')[:12]} {nick or uid}@{platform}".strip())
    if sub is None:
        _LOGGER.info("Swinger Companion %s: new account %s@%s (first data), added as a device", entry.title, nick or uid, PLATFORM_NAMES[platform])
        # first data of this account: it becomes a device of this person (the entry reloads, so save now)
        await rt.store.async_save(rt.data.as_dict())
        hass.config_entries.async_add_subentry(entry, ConfigSubentry(
            data={CONF_PLATFORM: platform, CONF_UID: uid, CONF_NICK: nick}, subentry_type=SUBENTRY_ACCOUNT,
            title=f"{nick or uid}@{PLATFORM_NAMES[platform]}", unique_id=akey))
    else:
        rt.store.async_delay_save(rt.data.as_dict, 2)
        async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))
        async_remove_stale_devices(hass, entry)
    back = await _pics_back(hass, entry, payload)
    return web.json_response(encrypt(key, {"ok": True, "count": len(rt.data.persons), "need": need, "needPics": rt.data.need_pics(),
                                            "changes": rt.data.pending(), "picsBack": back}))


SYNC_SCRIPT_PREFIXES = ("cfg/", "ign/", "white/", "f3/")  # Format 2 der Fickliste wie bisher als „changes“; Format 3 (0.20) hier


def _handle_sync(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> dict[str, Any]:
    """0.17 (sync_v1, docs/SYNC.md): Änderungen je Einheit vom Skript; zurück das Ergebnis je Einheit und alles,
    was seit ``since`` neu ist (Einstellungen, interne Ignorierliste, Ausnahmen)."""
    hub = hass.data[DOMAIN]["app_sync"]
    acc = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    who = f"script {str(payload.get('script') or '')[:12]} {acc.get(CONF_NICK) or acc.get(CONF_UID) or ''}@{payload.get('platform') or ''}"
    offset = clock_offset(payload.get("now"))
    changes = [c for c in payload.get("changes") or [] if isinstance(c, dict)
               and str(c.get("unit") or "").startswith(SYNC_SCRIPT_PREFIXES)]
    results = hub.put(entry.entry_id, changes, who.strip(), offset)
    try:
        since = int(payload.get("since") or 0)
    except (TypeError, ValueError):
        since = 0
    mine = {r["unit"] for r in results if r.get("accepted")}
    # 0.21: das Skript kann sich auf einen Teil beschränken (z. B. nur ``f3/`` für die Fickliste)
    want = tuple(p for p in SYNC_SCRIPT_PREFIXES if p in (payload.get("prefixes") or SYNC_SCRIPT_PREFIXES))
    items, seq, more = hub.since(since, {entry.entry_id}, want or SYNC_SCRIPT_PREFIXES)
    return {"ok": True, "seq": seq, "more": more, "clock_offset_ms": offset,
            "fick_pending": len(entry.runtime_data.data.pending()),
            "results": [r for r in results if not r.get("accepted")] + [{"unit": u, "accepted": True} for u in sorted(mine)],
            "items": [{k: v for k, v in i.items() if k != "person_id"} for i in items if i["unit"] not in mine]}


PICS_BACK_MAX = 10  # small pictures sent back per transfer


def _small_jpeg(path: Path) -> bytes | None:
    """A small JPEG (longest side 320 px) of a stored picture, or None."""
    from io import BytesIO  # noqa: PLC0415
    from PIL import Image, ImageOps  # noqa: PLC0415 - Pillow ships with Home Assistant
    try:
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((320, 320))
            out = BytesIO()
            im.save(out, "JPEG", quality=80)
            return out.getvalue()
    except (OSError, ValueError):
        return None


async def _pics_back(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> dict[str, str]:
    """0.7.3: persons the script has no picture of (no thumbKey) but Home Assistant has pictures of, e.g. imported by
    hand: the first picture goes back as a small data URL, so the Fickliste in the script shows it too."""
    tk = payload.get("thumbKeys")
    if not isinstance(tk, dict):
        return {}
    d = entry.runtime_data.data
    out: dict[str, str] = {}
    for p in d.persons:
        if len(out) >= PICS_BACK_MAX:
            break
        if p["id"] in tk:
            continue
        info = d.pics.get(p["id"]) or {}
        key = next((k for k in d.pic_list(p["id"]) if info[k]["type"].startswith("image/")), None)
        if key is None:
            continue
        raw = await hass.async_add_executor_job(_small_jpeg, pic_dir(hass, entry) / info[key]["file"])
        if raw:
            out[p["id"]] = "data:image/jpeg;base64," + base64.b64encode(raw).decode()
    return out


async def _handle_konto(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any], sub: ConfigSubentry | None,
                        platform: str, uid: str, nick: str, akey: str) -> web.Response:
    """0.7: Termine (kind "cal": events, complete) und Nachrichten (kind "msg": counts) eines Kontos; 0.21: "konto" macht es
    nur bekannt."""
    key = entry.data[CONF_KEY]
    if sub is None:
        _LOGGER.info("Swinger Companion %s: new account %s@%s (first %s), added as a device; the script sends again",
                     entry.title, nick or uid, PLATFORM_NAMES[platform], payload["kind"])
        # erstes Lebenszeichen des Kontos: als Gerät anlegen (der Eintrag lädt neu), das Skript schickt erneut
        hass.config_entries.async_add_subentry(entry, ConfigSubentry(
            data={CONF_PLATFORM: platform, CONF_UID: uid, CONF_NICK: nick}, subentry_type=SUBENTRY_ACCOUNT,
            title=f"{nick or uid}@{PLATFORM_NAMES[platform]}", unique_id=akey))
        return web.json_response(encrypt(key, {"ok": False, "retry": True}))
    konto = (entry.runtime_data.konten or {}).get(sub.subentry_id)
    if konto is None:
        return web.json_response(encrypt(key, {"ok": False, "retry": True}))
    now = dt_util.utcnow()
    out: dict[str, Any] = {"ok": True}
    if payload["kind"] == "konto":
        pass  # 0.21: nur bekannt machen (Gerät), z. B. eroNity ohne Termine und Nachrichten
    elif payload["kind"] == "cal":
        out["count"] = konto.push_termine(payload.get("events") or [], bool(payload.get("complete")), now)
    else:
        konto.push_nachrichten(payload.get("counts") or {}, now)
    return web.json_response(encrypt(key, out))


def rec_file(hass: HomeAssistant, entry: ConfigEntry, platform: str, nick: str, now: datetime) -> Path:
    """File of a recorder upload: <picture folder>/.rekorder/<time>_<platform>_<nick>.json (names reduced to safe characters)."""
    safe = lambda v: re.sub(r"[^A-Za-z0-9_-]+", "_", v)[:40] or "x"  # noqa: E731
    return pic_dir(hass, entry) / ".rekorder" / f"{now.strftime('%Y%m%d-%H%M%S')}_{safe(platform)}_{safe(nick)}.json"


async def _handle_rec(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> web.Response:
    """Recorder data of a script (page structures and requests, already reduced by the script), kept as a file for analysis."""
    key = entry.data[CONF_KEY]
    data = payload.get("data")
    if not isinstance(data, (dict, list)):
        return web.json_response(encrypt(key, {"ok": False, "error": "no data"}))
    acc = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    path = rec_file(hass, entry, str(payload.get("platform") or ""), str(acc.get(CONF_NICK) or acc.get(CONF_UID) or ""), dt_util.utcnow())
    raw = json.dumps({"script": str(payload.get("script") or ""), "platform": str(payload.get("platform") or ""), "account": acc, "data": data},
                     ensure_ascii=False, indent=1).encode()
    await hass.async_add_executor_job(_write, path, raw)
    _LOGGER.info("Swinger Companion %s: recorder data stored (%d KB)", entry.title, len(raw) // 1024)
    return web.json_response(encrypt(key, {"ok": True, "file": path.name, "size": len(raw)}))


async def _handle_pic(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> web.Response:
    """One full picture of a person (sent one by one after the list, when Home Assistant asked for it)."""
    key = entry.data[CONF_KEY]
    pid, pkey = str(payload.get("pid") or ""), str(payload.get("k") or "")
    rt = entry.runtime_data
    if not rt.data.wants_pic(pid, pkey):
        return web.json_response(encrypt(key, {"ok": False, "error": "unknown picture"}))
    pic = parse_pic(payload.get("mime"), payload.get("data"))
    if pic is None:
        return web.json_response(encrypt(key, {"ok": False, "error": "bad picture"}))
    rel = rt.data.add_pic(pid, pkey, pic[0], len(pic[1]), dt_util.utcnow())
    await hass.async_add_executor_job(_write, pic_dir(hass, entry) / rel, pic[1])
    rt.store.async_delay_save(rt.data.as_dict, 5)
    async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))
    return web.json_response(encrypt(key, {"ok": True, "stored": pkey, "needPics": rt.data.need_pics()}))


F3_KINDS = ("f3have", "f3put", "f3get", "f3vid")
FORMAT2_KINDS = (None, "", "fick", "pic", "vidpart", "vidresume")   # ohne kind: Personen der Fickliste (Format 2)
# Die Format-2-Verarbeitung bleibt für JOY+ (bis dort Format 3 läuft) und die Tests ihrer Logik; Skripte schreiben nicht mehr hinein.
FORMAT2_SCRIPT_LOCKED = True


def _f3_finish_video(part: Path, tmp: Path) -> tuple[str, int] | None:
    """Empfangene MPEG-TS-Stücke → MP4; SHA-256 und Größe (None, wenn es nicht ging)."""
    from .app_fick import file_sha256  # noqa: PLC0415

    if not _finish_video(part, tmp):
        return None
    sha = file_sha256(tmp)
    return (sha, tmp.stat().st_size) if sha else None


async def _handle_f3media(hass: HomeAssistant, payload: dict[str, Any]) -> dict[str, Any]:
    """0.21 (Format 3): Dateien nach SHA-256 – ``f3have`` (welche fehlen), ``f3put`` (Stück einer Datei),
    ``f3get`` (Stück oder Vorschaubild einer Datei), ``f3vid`` (Video aus HLS-Stücken, SHA erst am Ende)."""
    from .app_fick import THUMB_DIR, THUMB_SIZES, make_thumb  # noqa: PLC0415
    from .f3media import F3MediaError  # noqa: PLC0415

    f3m = hass.data[DOMAIN]["f3media"]
    kind = payload.get("kind")
    try:
        if kind == "f3have":
            have = set(f3m.have(payload.get("shas") or []))
            return {"ok": True, "have": sorted(have), "infos": {s: {k: v for k, v in f3m.info(s).items() if k != "file"} for s in have}}
        if kind == "f3put":
            try:
                raw = base64.b64decode(str(payload.get("data") or ""), validate=False)
            except ValueError:
                return {"ok": False, "error": "data"}
            res = await hass.async_add_executor_job(f3m.put_part, payload.get("sha"), payload.get("mime"), payload.get("size"),
                                                    payload.get("off"), raw)
            if res.get("new"):
                f3m.add(str(payload["sha"]).lower(), res["info"])
            info = res.get("info")
            return {"ok": True, **({"next": res["next"]} if "next" in res else {"done": True, "px": info.get("px"), "dhash": info.get("dhash")})}
        if kind == "f3get":
            sha = str(payload.get("sha") or "").lower()
            info = f3m.info(sha)
            if info is None:
                return {"ok": False, "error": "unbekannt"}
            if (w := payload.get("w")) and info["type"].startswith("image/"):
                size = next((x for x in THUMB_SIZES if x >= int(w)), THUMB_SIZES[-1])
                thumb = f3m.base / THUMB_DIR / f"{sha}_{size}.jpg"
                if not await hass.async_add_executor_job(thumb.is_file) and not await hass.async_add_executor_job(
                        make_thumb, f3m.path(sha), thumb, size):
                    return {"ok": False, "error": "nicht lesbar"}
                data = await hass.async_add_executor_job(thumb.read_bytes)
                return {"ok": True, "mime": "image/jpeg", "size": len(data), "off": 0, "data": base64.b64encode(data).decode()}
            off = int(payload.get("off") or 0)
            got = await hass.async_add_executor_job(f3m.read, sha, off, int(payload.get("len") or (2 << 20)))
            if got is None:
                return {"ok": False, "error": "Datei fehlt"}
            info, data = got
            return {"ok": True, "mime": info["type"], "size": info["size"], "off": off, "data": base64.b64encode(data).decode()}
        if kind == "f3vid":
            up = str(payload.get("up") or "")
            if not re.fullmatch(r"[A-Za-z0-9_-]{6,64}", up):
                return {"ok": False, "error": "up"}
            if payload.get("abort"):
                # 0.26.1: abgebrochener Upload (im Skript abgewählt) – Teilstücke sofort löschen
                def _weg() -> int:
                    n = 0
                    for f in (f3m.base / ".parts").glob(f"vid-{up}.*"):
                        f.unlink(missing_ok=True)
                        n += 1
                    return n
                return {"ok": True, "removed": await hass.async_add_executor_job(_weg)}
            raw = parse_part(payload.get("mime"), payload.get("data"))
            i = payload.get("i")
            if raw is None or not isinstance(i, int) or i < 0:
                return {"ok": False, "error": "bad part"}
            part = f3m.base / ".parts" / f"vid-{up}.ts"
            res = await hass.async_add_executor_job(video_parts.put_part, part, i, raw)
            if res != "ok":
                return {"ok": False, "error": res}
            if not payload.get("last"):
                return {"ok": True, "next": i + 1}
            tmp = f3m.base / ".parts" / f"vid-{up}.mp4"
            got = await hass.async_add_executor_job(_f3_finish_video, part, tmp)
            if got is None:
                return {"ok": False, "error": "bad video"}
            sha, size = got
            rel = f"{sha[:2]}/{sha}.mp4"
            await hass.async_add_executor_job(lambda: ((f3m.base / rel).parent.mkdir(parents=True, exist_ok=True), tmp.replace(f3m.base / rel)))
            f3m.add(sha, {"file": rel, "type": "video/mp4", "size": size, "at": int(dt_util.utcnow().timestamp() * 1000)})
            return {"ok": True, "done": True, "sha": sha, "size": size}
    except (F3MediaError, TypeError, ValueError) as err:
        return {"ok": False, "error": str(err)}
    return {"ok": False, "error": "kind"}


def _part_file(hass: HomeAssistant, entry: SCConfigEntry, pid: str, pkey: str) -> Path:
    return pic_dir(hass, entry) / ".parts" / pic_rel(pid, pkey, "video/mp4")


async def _handle_vidresume(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> web.Response:
    """Where an interrupted video continues: index of the first part to send (two before the last complete one)."""
    key = entry.data[CONF_KEY]
    pid, pkey = str(payload.get("pid") or ""), str(payload.get("k") or "")
    if not entry.runtime_data.data.wants_pic(pid, pkey):
        return web.json_response(encrypt(key, {"ok": False, "error": "unknown picture"}))
    nxt = await hass.async_add_executor_job(video_parts.resume_index, _part_file(hass, entry, pid, pkey))
    return web.json_response(encrypt(key, {"ok": True, "next": nxt}))


async def _handle_vidpart(hass: HomeAssistant, entry: SCConfigEntry, payload: dict[str, Any]) -> web.Response:
    """One part of a video (HLS pieces in order, i = 0, 1, …; last = True ends it), stored as MP4 at the end.

    A part sent again is compared by MD5: the same one continues the transfer, another one starts the video over.
    """
    key = entry.data[CONF_KEY]
    pid, pkey = str(payload.get("pid") or ""), str(payload.get("k") or "")
    rt = entry.runtime_data
    if not rt.data.wants_pic(pid, pkey):
        return web.json_response(encrypt(key, {"ok": False, "error": "unknown picture"}))
    raw = parse_part(payload.get("mime"), payload.get("data"))
    i = payload.get("i")
    if raw is None or not isinstance(i, int) or i < 0:
        return web.json_response(encrypt(key, {"ok": False, "error": "bad part"}))
    part = _part_file(hass, entry, pid, pkey)
    res = await hass.async_add_executor_job(video_parts.put_part, part, i, raw)
    if res != "ok":
        return web.json_response(encrypt(key, {"ok": False, "error": res}))
    if await hass.async_add_executor_job(video_parts.size, part) > MAX_VIDEO:
        await hass.async_add_executor_job(video_parts.drop, part)
        return web.json_response(encrypt(key, {"ok": False, "error": "too large"}))
    if not payload.get("last"):
        return web.json_response(encrypt(key, {"ok": True, "next": i + 1}))
    rel = pic_rel(pid, pkey, "video/mp4")
    size = await hass.async_add_executor_job(_finish_video, part, pic_dir(hass, entry) / rel)
    if not size:
        return web.json_response(encrypt(key, {"ok": False, "error": "bad video"}))
    rt.data.add_pic(pid, pkey, "video/mp4", size, dt_util.utcnow())
    rt.store.async_delay_save(rt.data.as_dict, 5)
    async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))
    return web.json_response(encrypt(key, {"ok": True, "stored": pkey, "needPics": rt.data.need_pics()}))


class ThumbView(HomeAssistantView):
    """Small profile pictures, reachable only with a signed address (the frontend cannot send tokens for <img>)."""

    url = "/api/swinger_companion/thumb/{entry_id}/{pid}"
    name = "api:swinger_companion:thumb"
    requires_auth = False

    async def get(self, request: web.Request, entry_id: str, pid: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN or not hasattr(entry, "runtime_data"):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        t = entry.runtime_data.data.thumbs.get(pid)
        if not t or request.query.get("k") != t["key"] or request.query.get("s") != sign(entry.data[CONF_SIGN], entry_id, pid, t["key"]):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.Response(body=base64.b64decode(t["data"]), content_type=t["type"],
                            headers={"Cache-Control": "private, max-age=31536000, immutable"})


class PicView(HomeAssistantView):
    """Full pictures of the Fickliste, reachable only with a signed address."""

    url = "/api/swinger_companion/pic/{entry_id}/{pid}/{key}"
    name = "api:swinger_companion:pic"
    requires_auth = False

    async def get(self, request: web.Request, entry_id: str, pid: str, key: str) -> web.StreamResponse:
        hass: HomeAssistant = request.app["hass"]
        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN or not hasattr(entry, "runtime_data"):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        if request.query.get("s") != sign(entry.data[CONF_SIGN], entry_id, "pic", pid, key):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        info = (entry.runtime_data.data.pics.get(pid) or {}).get(key)
        if not info:
            return web.Response(status=HTTPStatus.NOT_FOUND)
        path = pic_dir(hass, entry) / info["file"]
        if not await hass.async_add_executor_job(path.is_file):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(path, headers={"Cache-Control": "private, max-age=31536000, immutable", "Content-Type": info["type"]})


@callback
def person_view(entry: SCConfigEntry, p: dict[str, Any]) -> dict[str, Any]:
    """A person summary with its signed picture addresses (small picture and all full pictures); 0.23: Format 3."""
    out = {k: v for k, v in p.items() if k not in ("pic_keys", "notes_full", "app", "_medien")}
    fick = entry.runtime_data.fick
    out["thumb"] = thumb_url(entry, fick, p["id"])
    medien = fick.medien(p["id"])
    out["pics"] = [f3m_url(entry, m["sha"]) for m in medien if m["art"] != "video"]
    out["videos"] = [f3m_url(entry, m["sha"]) for m in medien if m["art"] == "video"]
    return out


class F3MView(HomeAssistantView):
    """0.23: Dateien von Format 3 (Bilder, Videos, Vorschaubild ``w``) für die Oberfläche, nur mit signierter Adresse."""

    url = "/api/swinger_companion/f3m/{entry_id}/{sha}"
    name = "api:swinger_companion:f3m"
    requires_auth = False

    async def get(self, request: web.Request, entry_id: str, sha: str) -> web.StreamResponse:
        from .app_fick import THUMB_DIR, THUMB_SIZES, make_thumb  # noqa: PLC0415

        hass: HomeAssistant = request.app["hass"]
        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN or request.query.get("s") != sign(entry.data[CONF_SIGN], entry_id, "f3m", sha):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        f3m = hass.data.get(DOMAIN, {}).get("f3media")
        info = f3m.info(sha) if f3m is not None else None
        if not info:
            return web.Response(status=HTTPStatus.NOT_FOUND)
        path = f3m.base / info["file"]
        cache = {"Cache-Control": "private, max-age=31536000, immutable"}
        if (w := request.query.get("w")) and not str(info.get("type", "")).startswith("video/"):
            size = next((s for s in THUMB_SIZES if w.isdigit() and s >= int(w)), THUMB_SIZES[-1])
            thumb = f3m.base / THUMB_DIR / f"{sha}_{size}.jpg"
            if (not await hass.async_add_executor_job(thumb.is_file)
                    and not await hass.async_add_executor_job(make_thumb, path, thumb, size)):
                return web.Response(status=HTTPStatus.NOT_FOUND)
            return web.FileResponse(thumb, headers={**cache, "Content-Type": "image/jpeg"})
        if not await hass.async_add_executor_job(path.is_file):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(path, headers={**cache, "Content-Type": info.get("type") or "application/octet-stream"})


@callback
def async_umzug_f3(hass: HomeAssistant, entry: SCConfigEntry) -> None:
    """0.23: Geräte und Entitäten der Format-2-Personen auf die Format-3-Person umziehen (Verlauf bleibt), wo das über die
    Konten eindeutig ist; bereits umgezogene oder schon vorhandene Ziele bleiben unberührt."""
    from .app_sync import f3_view  # noqa: PLC0415
    from .f3fick import f3_kennungen  # noqa: PLC0415

    rt = entry.runtime_data
    ich = rt.fick.ich
    if not ich or not rt.data.persons:
        return
    karte = f3_kennungen(f3_view(hass.data[DOMAIN]["app_sync"]), rt.data.persons, ich)
    dreg, ereg = dr.async_get(hass), er.async_get(hass)
    # Fickliste-Geräte hängen unter der Person (via_device_id): async_get_device findet solche Kind-Geräte nicht (HA 2026.12)
    geraete = {i: d for d in dr.async_entries_for_config_entry(dreg, entry.entry_id) for dom, i in d.identifiers if dom == DOMAIN}
    for alt, neu in karte.items():
        alt_ident, neu_ident = f"{entry.entry_id}_p_{alt}", f"{entry.entry_id}_p_{neu}"
        dev = geraete.get(alt_ident)
        if dev is not None and neu_ident not in geraete:
            dreg.async_update_device(dev.id, new_identifiers={(DOMAIN, neu_ident)})
            for ent in er.async_entries_for_device(ereg, dev.id, include_disabled_entities=True):
                if ent.unique_id.startswith(alt_ident + "_"):
                    neu_uid = neu_ident + ent.unique_id[len(alt_ident):]
                    if ereg.async_get_entity_id(ent.domain, DOMAIN, neu_uid) is None:
                        ereg.async_update_entity(ent.entity_id, new_unique_id=neu_uid)
            continue
        # 0.23.1: schon (ohne Umzug) neu angelegt, die alte Entität gelöscht → die neue bekommt die alte entity_id zurück,
        # damit Verlauf, Dashboards und Automationen weiter passen
        for (dom, plattform, uid), geloescht in list(getattr(ereg, "deleted_entities", {}).items()):
            if plattform != DOMAIN or not uid.startswith(alt_ident + "_"):
                continue
            neu_id = ereg.async_get_entity_id(dom, DOMAIN, neu_ident + uid[len(alt_ident):])
            if neu_id and neu_id != geloescht.entity_id and ereg.async_get(geloescht.entity_id) is None:
                ereg.async_update_entity(neu_id, new_entity_id=geloescht.entity_id)


@callback
def async_ids_angleichen(hass: HomeAssistant, entry: SCConfigEntry) -> None:
    """0.25: Entitäts-IDs der Fickliste einmal an Gerät und Namen angleichen (Verlauf bleibt).

    Bis 0.24 hatte jede eigene Person ein eigenes Gerät je Person; gleiche Namen unterschied Home Assistant nur mit
    „_2“, „_3“. Jetzt hängen die Entitäten aller eigenen Personen am gemeinsamen Gerät der Person und tragen die eigene
    Person im Namen, z. B. „Status (SizeQueenAC)“ → ``select.<person>_status_sizequeenac``. Von Hand vergebene IDs
    (ohne den alten Namen der Person am Anfang) bleiben; die Umstellung läuft je Eintrag nur einmal.
    """
    if entry.data.get("ids_v25"):
        return
    from homeassistant.util import slugify  # noqa: PLC0415

    ereg, dreg = er.async_get(hass), dr.async_get(hass)
    ich = slugify(entry.title)
    for ent in er.async_entries_for_config_entry(ereg, entry.entry_id):
        if not ent.unique_id.startswith(f"{entry.entry_id}_p_") or not ent.device_id:
            continue
        dev = dreg.async_get(ent.device_id)
        if dev is None or not any(d == DOMAIN and i.startswith(PERSON_PRE) for d, i in dev.identifiers):
            continue   # noch nicht am gemeinsamen Gerät (die Plattform legt es beim ersten Zeichnen an)
        key = ent.unique_id.rsplit("_", 1)[-1] if ent.translation_key is None else ent.translation_key
        basis = {"status": "status", "notes": "anmerkung", "alias": "eigener_name", "fick_last_meet": "letztes_treffen"}.get(key or "", slugify(key or ""))
        ziel = f"{ent.domain}.{slugify(dev.name_by_user or dev.name or '')}_{basis}_{ich}"
        if ent.entity_id == ziel or ereg.async_get(ziel) is not None or not hass.states.async_available(ziel):
            continue
        ereg.async_update_entity(ent.entity_id, new_entity_id=ziel)
    hass.config_entries.async_update_entry(entry, data={**entry.data, "ids_v25": True})
