"""Kalender je Konto: eigene Termine (angemeldet, Warteliste, gemerkt) aus Push und/oder Pull."""

from __future__ import annotations

from datetime import datetime

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from . import SCConfigEntry
from .entity import KontoEntity
from .sync import suffix
from .termine import Termin

KALENDER_PLATTFORMEN = ("joyclub", "poppen")


def _to_calendar(hass: HomeAssistant, ev: Termin) -> CalendarEvent:
    return CalendarEvent(start=ev.start, end=ev.end, summary=(ev.display_title or ev.title) + suffix(hass, ev.status),
                         location=ev.address or ev.location, description=ev.description or ev.url, uid=f"{ev.platform}-{ev.event_id}")


async def async_setup_entry(hass: HomeAssistant, entry: SCConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    for k in (entry.runtime_data.konten or {}).values():
        if k.platform in KALENDER_PLATTFORMEN:
            async_add_entities([KontoKalender(entry, k)], config_subentry_id=k.entry_id)


class KontoKalender(KontoEntity, CalendarEntity):
    """Eigene Termine eines Kontos."""

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "termine")

    def _sorted(self) -> list[Termin]:
        return sorted((self.konto.data or {}).values(), key=lambda e: e.start)

    @property
    def event(self) -> CalendarEvent | None:
        now = dt_util.now()
        return next((_to_calendar(self.hass, e) for e in self._sorted() if e.end > now), None)

    @property
    def extra_state_attributes(self) -> dict:
        nxt = next((e for e in self._sorted() if e.end > dt_util.now()), None)
        if nxt is None:
            return {}
        return {"event_id": nxt.event_id, "status": nxt.status, "url": nxt.url, "end_source": nxt.end_source,
                "latitude": nxt.latitude, "longitude": nxt.longitude}

    async def async_get_events(self, hass: HomeAssistant, start_date: datetime, end_date: datetime) -> list[CalendarEvent]:
        return [_to_calendar(hass, e) for e in self._sorted() if e.end > start_date and e.start < end_date]
