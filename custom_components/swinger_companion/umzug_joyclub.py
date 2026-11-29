"""0.7: Umzug von ha-joyclub (Domain joyclub) nach Swinger Companion.

Je joyclub-Eintrag (ein JOYclub-Konto, unique_id = JOYclub-uid):
- passendes Konto (Untereintrag "account", Plattform joyclub, gleiche uid) in einem Swinger-Companion-Eintrag suchen,
- Login (SSOAUTOID bzw. Cookie-Datei, FlareSolverr) und alle Optionen übernehmen, Modus "Pull" (wie bisher),
- gemeinsame Daten (gelernte Endzeiten, angelegte Termine je Zielkalender, Antworten) übernehmen,
- den joyclub-Eintrag deaktivieren (nicht löschen),
- auf Wunsch die Entitäts-IDs übernehmen: die alten Entitäten (Kalender, ClubMails, nächste Party) werden aus dem
  Register genommen, die neuen bekommen ihre IDs; Dashboards und Verlauf bleiben so erhalten.

Ohne "anwenden" wird nur gezeigt, was passieren würde. Cookies werden nie ausgegeben.
"""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store

from .const import (
    CONF_ABBREVIATIONS,
    CONF_BOOKMARKED,
    CONF_CANCELLED,
    CONF_CLEAN_TITLE,
    CONF_CLUBMAIL_MINUTES,
    CONF_COOKIE_FILE,
    CONF_DEFAULT_HOURS,
    CONF_DESCRIPTION,
    CONF_FLARESOLVERR,
    CONF_INVITE,
    CONF_MODE,
    CONF_PLATFORM,
    CONF_SCAN_HOURS,
    CONF_SSOAUTOID,
    CONF_SYNC,
    CONF_TARGET,
    CONF_UID,
    CONF_WAITLIST,
    DOMAIN,
    MODE_PULL,
    SUBENTRY_ACCOUNT,
)

OLD_DOMAIN = "joyclub"
OPTIONEN = (CONF_SYNC, CONF_TARGET, CONF_WAITLIST, CONF_BOOKMARKED, CONF_CANCELLED, CONF_INVITE, CONF_DESCRIPTION,
            CONF_CLEAN_TITLE, CONF_ABBREVIATIONS, CONF_DEFAULT_HOURS, CONF_SCAN_HOURS, CONF_CLUBMAIL_MINUTES)
# alte unique_id-Endung -> (Plattform, Schlüssel der neuen Entität)
ENTITAETEN = {"events": ("calendar", "termine"), "clubmail": ("sensor", "nachrichten"), "next_party": ("sensor", "next_party")}


def _ziel(hass: HomeAssistant, uid: str):
    for entry in hass.config_entries.async_entries(DOMAIN):
        for sub in entry.subentries.values():
            if (sub.subentry_type == SUBENTRY_ACCOUNT and sub.data.get(CONF_PLATFORM) == "joyclub"
                    and str(sub.data.get(CONF_UID) or "") == uid):
                return entry, sub
    return None, None


def _entitaeten(reg: er.EntityRegistry, old_entry_id: str, uid: str, entry, sub) -> list[dict[str, Any]]:
    out = []
    for e in er.async_entries_for_config_entry(reg, old_entry_id):
        for ende, (plattform, key) in ENTITAETEN.items():
            if e.unique_id == f"{uid}_{ende}" and e.domain == plattform:
                neu = reg.async_get_entity_id(plattform, DOMAIN, f"{entry.entry_id}_{sub.subentry_id}_{key}") if entry else None
                out.append({"alt": e.entity_id, "neu": neu})
    return out


async def async_umzug(hass: HomeAssistant, anwenden: bool, ids_uebernehmen: bool = True) -> dict[str, Any]:
    reg = er.async_get(hass)
    alt_store: Store = Store(hass, 1, OLD_DOMAIN)
    gemeinsam = await alt_store.async_load() or {}
    konten: list[dict[str, Any]] = []
    for old in hass.config_entries.async_entries(OLD_DOMAIN):
        uid = str(old.unique_id or "")
        entry, sub = _ziel(hass, uid)
        opts = {k: v for k, v in old.options.items() if k in OPTIONEN}
        info: dict[str, Any] = {
            "konto": old.title,
            "uid": uid,
            "ziel": f"{entry.title} / {sub.title}" if entry else None,
            "login": bool(old.data.get(CONF_SSOAUTOID) or old.data.get(CONF_COOKIE_FILE)),
            "optionen": sorted(opts),
            "zielkalender": opts.get(CONF_TARGET) if opts.get(CONF_SYNC) else None,
            "alt_deaktiviert": old.disabled_by is not None,
            "entitaeten": _entitaeten(reg, old.entry_id, uid, entry, sub),
            "status": "bereit" if entry else "kein Swinger-Companion-Konto mit dieser uid – übersprungen",
        }
        konten.append(info)
        if not anwenden or entry is None:
            continue
        data = dict(sub.data)
        data[CONF_MODE] = data.get(CONF_MODE) if data.get(CONF_MODE) not in (None, "push") else MODE_PULL
        for k in (CONF_SSOAUTOID, CONF_COOKIE_FILE, CONF_FLARESOLVERR):
            if old.data.get(k) or old.options.get(k):
                data[k] = old.options.get(k) or old.data.get(k)
        data.update(opts)
        if old.disabled_by is None:
            await hass.config_entries.async_set_disabled_by(old.entry_id, ConfigEntryDisabler.USER)
        if ids_uebernehmen:
            for paar in info["entitaeten"]:
                if paar["neu"] and reg.async_get(paar["alt"]):
                    reg.async_remove(paar["alt"])
                    reg.async_update_entity(paar["neu"], new_entity_id=paar["alt"])
                    paar["uebernommen"] = True
        hass.config_entries.async_update_subentry(entry, sub, data=data)
        info["status"] = "übernommen"
    sync = hass.data[DOMAIN]["sync"]
    zusammen = {
        "endzeiten": len(gemeinsam.get("rules") or {}),
        "termine_je_kalender": {k: len(v) for k, v in (gemeinsam.get("created") or {}).items()},
        "antworten": len(gemeinsam.get("decisions") or {}),
    }
    if anwenden and gemeinsam:
        for k, v in (gemeinsam.get("rules") or {}).items():
            sync.rules.setdefault(k, v)
        for ziel, termine in (gemeinsam.get("created") or {}).items():
            sync.created.setdefault(ziel, {}).update({k: v for k, v in termine.items() if k not in sync.created.get(ziel, {})})
        for k, v in (gemeinsam.get("decisions") or {}).items():
            sync.decisions.setdefault(k, v)
        for k, v in (gemeinsam.get("asked") or {}).items():
            sync.asked.setdefault(k, v)
        sync._save()
    return {"angewendet": anwenden, "konten": konten, "gemeinsam": zusammen}
