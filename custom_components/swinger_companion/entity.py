"""Devices and the base of per-person entities (each person of the Fickliste is a device below the person entry)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .const import DOMAIN, SIGNAL_UPDATE, SUBENTRY_FICKLISTE


def fickliste_id(entry) -> str | None:
    """Untereintrag "Fickliste" des Eintrags (legt async_setup_entry an)."""
    return next((s.subentry_id for s in entry.subentries.values() if s.subentry_type == SUBENTRY_FICKLISTE), None)


@callback
def async_move_to_fickliste(hass: HomeAssistant, entry) -> None:
    """Fickliste-Personen, die noch ohne Untereintrag geführt werden, in den Untereintrag "Fickliste" verschieben.

    Seit HA 2026.11 gehört ein Gerät zu genau einem Untereintrag (config_subentry_id).
    """
    sub_id = fickliste_id(entry)
    if sub_id is None:
        return
    reg = dr.async_get(hass)
    for dev in dr.async_entries_for_config_entry(reg, entry.entry_id):
        fick = any(d == DOMAIN and i.startswith(f"{entry.entry_id}_p_") for d, i in dev.identifiers)
        if fick and dev.config_subentry_id is None:
            reg.async_update_device(dev.id, new_config_subentry_id=sub_id)


@callback
def async_person_device(hass: HomeAssistant, entry) -> str:
    """Gerät der Person anlegen bzw. finden; seine ID ist via_device_id der Fickliste- und Konto-Geräte."""
    info = person_device(entry)
    # DeviceInfo ist bis HA 2026.11 ein dict, ab 2026.12 ein Objekt mit Attributen – beides lesen
    get = info.get if isinstance(info, dict) else (lambda k: getattr(info, k, None))
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers=get("identifiers"), name=get("name"),
        manufacturer=get("manufacturer"), model=get("model"), entry_type=get("entry_type")).id


def _via(entry) -> str | None:
    rt = getattr(entry, "runtime_data", None)
    return getattr(rt, "person_device_id", None)


def person_device(entry) -> DeviceInfo:
    return DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=f"Swinger Companion {entry.title}",
                      manufacturer="Swinger Companion", model="Person", entry_type=DeviceEntryType.SERVICE)


def fick_ident(entry, pid: str) -> tuple[str, str]:
    return (DOMAIN, f"{entry.entry_id}_p_{pid}")


def fick_device(entry, p: dict[str, Any]) -> DeviceInfo:
    pfs = sorted({x.get("pf") for x in p.get("profiles") or [] if x.get("pf")})
    url = next((x.get("url") for x in p.get("profiles") or [] if x.get("url") and not x.get("dead")), None)
    return DeviceInfo(identifiers={fick_ident(entry, p["id"])}, name=p["name"], manufacturer="Swinger Companion",
                      model="Fickliste", model_id=", ".join(pfs) or None, configuration_url=url,
                      via_device_id=_via(entry), entry_type=DeviceEntryType.SERVICE)


@callback
def async_remove_stale_devices(hass: HomeAssistant, entry) -> None:
    """Persons no longer in the list: remove their devices (with their entities)."""
    reg = dr.async_get(hass)
    keep = {fick_ident(entry, p["id"])[1] for p in entry.runtime_data.data.persons}
    names = {fick_ident(entry, p["id"])[1]: entry.runtime_data.data.view(p)["name"] for p in entry.runtime_data.data.persons}
    for dev in dr.async_entries_for_config_entry(reg, entry.entry_id):
        idents = {i for d, i in dev.identifiers if d == DOMAIN}
        if any(i.startswith(f"{entry.entry_id}_p_") for i in idents) and not idents & keep:
            reg.async_update_device(dev.id, remove_config_entry_id=entry.entry_id)
            continue
        # own name set or changed: device follows ("Name (Nick)"), unless renamed by hand
        new = next((names[i] for i in idents if i in names), None)
        if new and dev.name != new:
            reg.async_update_device(dev.id, name=new)


@callback
def async_track_persons(hass: HomeAssistant, entry, make: Callable[[str], list[Entity]], add: Callable[[list[Entity]], None]) -> None:
    """Add entities for every person now and whenever new persons arrive."""
    known: set[str] = set()

    @callback
    def _new() -> None:
        ents: list[Entity] = []
        data = entry.runtime_data.data
        for p in data.persons:
            # 0.19.1: persons that are only the target of a bezug get no device of their own (they get one once they
            # have a status or a meeting)
            if p["id"] not in known and not data.nur_bezug(p):
                known.add(p["id"])
                ents.extend(make(p["id"]))
        if ents:
            add(ents, config_subentry_id=fickliste_id(entry))

    _new()
    entry.async_on_unload(async_dispatcher_connect(hass, SIGNAL_UPDATE.format(entry.entry_id), _new))


class FickEntity(Entity):
    """An entity of one person of the Fickliste."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, entry, pid: str, key: str) -> None:
        self.entry = entry
        self.pid = pid
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry.entry_id}_p_{pid}_{key}"
        p = entry.runtime_data.data.person(pid) or {"id": pid, "name": pid}
        self._attr_device_info = fick_device(entry, p)

    @property
    def p(self) -> dict[str, Any] | None:
        d = self.entry.runtime_data.data
        p = d.person(self.pid)
        return d.view(p) if p else None

    @property
    def available(self) -> bool:
        return self.p is not None

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_UPDATE.format(self.entry.entry_id), self.async_write_ha_state))


def account_device(entry, sub) -> DeviceInfo:
    """Ein Konto als Gerät unter der Person (wie der Sensor „Letzte Übertragung“)."""
    from .const import CONF_NICK, CONF_PLATFORM, PLATFORM_NAMES
    pf = sub.data.get(CONF_PLATFORM) or ""
    return DeviceInfo(identifiers={(DOMAIN, f"{entry.entry_id}_{sub.subentry_id}")}, name=sub.title,
                      manufacturer=PLATFORM_NAMES.get(pf, pf), model=f"Konto {sub.data.get(CONF_NICK) or ''}".strip(),
                      via_device_id=_via(entry), entry_type=DeviceEntryType.SERVICE)


class KontoEntity(Entity):
    """Basis für Entitäten eines Kontos (Termine, Nachrichten, Diagnose)."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, entry, konto, key: str) -> None:
        self.entry = entry
        self.konto = konto
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry.entry_id}_{konto.entry_id}_{key}"
        self._attr_device_info = account_device(entry, konto.sub)

    async def async_added_to_hass(self) -> None:
        from .const import SIGNAL_ACCOUNT
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_ACCOUNT.format(self.konto.entry_id), self.async_write_ha_state))
