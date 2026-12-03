"""Sensoren je Konto: ungelesene Nachrichten, nächste Party, letzte Push- und Pull-Übertragung."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import EntityCategory
from homeassistant.util import dt as dt_util

from .entity import KontoEntity
from .termine import STATUS_REGISTERED, quellen_fuer

NACHRICHT_FELDER = {
    # Feld der Übertragung → Bedeutung (JOYclub ClubMail, poppen.de global/counter, xHamster)
    "nachrichten": "ungelesene Nachrichten", "unread_message_count": "ungelesene Einzelnachrichten",
    "inbox": "Postfach", "chat": "Chat", "system": "System", "visitor": "Besucher", "rate": "Bewertungen",
    "poke": "Anstupser", "friend_request": "Freundschaftsanfragen", "new_compliment_count": "Komplimente",
    "event_attended": "angemeldete Events", "event_bookmarked": "gemerkte Events",
    "notifications": "Benachrichtigungen", "friends": "Freundschaftsanfragen", "gifts": "Geschenke",
}


def konto_sensoren(entry, k) -> list[SensorEntity]:
    out: list[SensorEntity] = [Nachrichten(entry, k), LetzterPush(entry, k)]
    if k.platform in ("joyclub", "poppen"):
        out.append(NaechsteParty(entry, k))
    if k.platform == "joyclub":
        out.append(LetzterPull(entry, k))
    return out


class Nachrichten(KontoEntity, SensorEntity):
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_icon = "mdi:email-outline"

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "nachrichten")

    @property
    def native_value(self) -> int | None:
        n = self.konto.nachrichten
        for key in ("nachrichten", "unread_conversation_count", "inbox"):
            if isinstance(n.get(key), (int, float)):
                extra = (n.get("chat") or 0) if key == "inbox" else 0
                return int(n[key] + extra)
        return None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        n = self.konto.nachrichten
        return {k: v for k, v in n.items() if k in NACHRICHT_FELDER or k in ("quelle", "at")}


class NaechsteParty(KontoEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "next_party")

    def _next(self):
        now = dt_util.now()
        upcoming = [e for e in (self.konto.data or {}).values() if e.end > now and e.status == STATUS_REGISTERED]
        return min(upcoming, key=lambda e: e.start) if upcoming else None

    @property
    def native_value(self) -> datetime | None:
        ev = self._next()
        return ev.start if ev else None

    @property
    def extra_state_attributes(self) -> dict:
        ev = self._next()
        if ev is None:
            return {}
        return {"title": ev.display_title or ev.title, "original_title": ev.title, "location": ev.location, "address": ev.address,
                "end": ev.end.isoformat(), "end_source": ev.end_source, "url": ev.url, "event_id": ev.event_id}


class _Diag(KontoEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    methode = ""

    @property
    def diag(self):
        return self.konto.diag_push if self.methode == "push" else self.konto.diag_pull

    @property
    def native_value(self) -> datetime | None:
        return self.diag.erfolg_at

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        d = self.diag
        push_ok, pull_ok = quellen_fuer(self.konto.mode)
        return {"letzter_versuch": d.at.isoformat() if d.at else None, "ok": d.ok, "fehler": d.fehler or None,
                "vollstaendig": d.vollstaendig, "termine": d.termine, "modus": self.konto.mode,
                "genutzt": push_ok if self.methode == "push" else pull_ok}


class LetzterPush(_Diag):
    _attr_icon = "mdi:cloud-upload"
    methode = "push"

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "letzter_push")


class LetzterPull(_Diag):
    _attr_icon = "mdi:cloud-download"
    methode = "pull"

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "letzter_pull")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        # How JOYclub was read (GraphQL or HTML fallback), to see when the fallbacks can go
        heute = self.konto.zaehler.get(dt_util.now().date().isoformat(), {})
        return {**super().extra_state_attributes, "abrufe_heute": dict(heute), "abrufe_30_tage": self.konto.zaehler_summe()}
