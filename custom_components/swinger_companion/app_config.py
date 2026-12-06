"""Einstellungen je Person und Prüfdatensätze des AWO-Faktors.

Die Einstellungen kommen seit 0.18 nur noch über den Abgleich je Einheit (``sync_v1``, docs/SYNC.md) vom Userscript
und von JOY+: ``general`` = globale Regeln (``SC.Regeln.load()``), ``joyclub_special`` = Schalter ``jaf_own``,
``joyclub`` = die JOYclub-eigenen Werte. Hier liegen sie unverändert im Format des Skripts; JOY+ rechnet sie selbst in
sein Schema um.

Prüfdatensätze (Webhook-Art ``awocheck``): Gästeliste, Einstellungen und Ergebnis, wie das Skript sie auf einer
Event-Seite gerechnet hat – damit JOY+ seine Rechnung automatisch gegen das Skript prüfen kann. Nur Ablage, keine Rechnung.
"""

from __future__ import annotations

import copy
from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN

CFG_STORE = f"{DOMAIN}.config"
AWO_STORE = f"{DOMAIN}.awo_checks"
AWO_KEEP_DAYS = 30
AWO_MAX_EVENTS = 200
AWO_PER_EVENT = 5
AWO_MAX_GUESTS = 3000
AWO_SOURCES = ("script", "joyplus")
AWO_MAX_LATEST = 100  # Events je Sammelabfrage
AWO_CLOCK_TOLERANCE_MS = 5000  # docs/SYNC.md: Geräteuhren, die mehr abweichen, werden umgerechnet



class AppConfig:
    """Einstellungen je Person (Schlüssel: entry_id) mit globalem ``rev``."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, 1, CFG_STORE)
        self.rev = 0
        self.persons: dict[str, dict[str, Any]] = {}
        # 0.17 (sync_v1): (person_id, Abschnitt, neuer Wert, von wem) nach jeder Änderung eines Abschnitts
        self.on_change: list[Any] = []

    async def async_load(self) -> None:
        data = await self._store.async_load() or {}
        self.rev = int(data.get("rev") or 0)
        self.persons = {k: v for k, v in (data.get("persons") or {}).items() if isinstance(v, dict)}

    def _save(self) -> None:
        self._store.async_delay_save(lambda: {"rev": self.rev, "persons": self.persons}, 2)

    def _bump(self, p: dict[str, Any], section: str, by: str, pid: str = "", who: str = "") -> None:
        self.rev += 1
        p.setdefault("sec_rev", {})[section] = self.rev
        p.setdefault("by", {})[section] = by
        p["rev"] = self.rev
        p["updated_at"] = dt_util.utcnow().isoformat()
        for fn in self.on_change:
            fn(pid, section, p.get(section), who or by)

    def set_section(self, pid: str, sec: str, value: Any, by: str, who: str = "") -> bool:
        """0.17: ein Abschnitt aus dem Abgleich je Einstellung (sync_v1). ``by`` "script" oder "app" (für ``apply``
        an ältere Skripte), ``who`` die volle Angabe des Partners."""
        p = self.persons.setdefault(pid, {})
        if sec == "joyclub_special":
            value = bool(value)
        elif not isinstance(value, dict):
            return False
        if p.get(sec) == value:
            return False
        p[sec] = copy.deepcopy(value)
        self._bump(p, sec, by, pid, who)
        self._save()
        return True

    def remove(self, pid: str) -> None:
        if self.persons.pop(pid, None) is not None:
            self.rev += 1
            self._save()


class AwoChecks:
    """Prüfdatensätze je Person und Event (die letzten 5 je Event, höchstens 200 Events, 30 Tage).

    0.16 (awo_write_v1, docs/SYNC.md „Letzte Änderung gewinnt“): Datensätze kommen vom Userscript (Webhook,
    ``source`` "script") und aus JOY+ (``POST /v1/awo_checks``, ``source`` "joyplus"). Gültig ist je Event und
    Person der Datensatz mit dem jüngsten Berechnungszeitpunkt ``computed_at`` (ms), gleich aus welcher Quelle.
    Ein Datensatz desselben Stands (Gäste-Hash und Einstellungen) ersetzt einen älteren, nie einen neueren.
    Mit ``now`` (Uhr des Senders) gleicht HA abweichende Geräteuhren aus.
    """

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, 1, AWO_STORE)
        self.data: dict[str, dict[str, list[dict[str, Any]]]] = {}

    async def async_load(self) -> None:
        self.data = (await self._store.async_load() or {}).get("persons") or {}
        self._cleanup()

    @staticmethod
    def source_of(item: dict[str, Any]) -> str:
        """Quelle eines Datensatzes; ältere Datensätze ohne ``source`` an ``script`` erkennen."""
        if item.get("source") in AWO_SOURCES:
            return item["source"]
        return "joyplus" if str(item.get("script") or "").lower().startswith("joyplus") else "script"

    @staticmethod
    def ts_of(item: dict[str, Any]) -> int:
        """Berechnungszeitpunkt in ms; ältere Datensätze ohne gültiges ``computed_at`` nach Eingang."""
        v = item.get("computed_at")
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 10**12:
            return int(v)
        try:
            return int(datetime.fromisoformat(str(item.get("received_at"))).timestamp() * 1000)
        except (TypeError, ValueError):
            return 0

    def _cleanup(self) -> None:
        old = (dt_util.utcnow() - timedelta(days=AWO_KEEP_DAYS)).isoformat()
        for pid, evs in list(self.data.items()):
            for eid in list(evs):
                fresh = [c for c in evs[eid] if str(c.get("received_at") or "") >= old]
                evs[eid] = sorted(fresh, key=self.ts_of)[-AWO_PER_EVENT:]
                if not evs[eid]:
                    del evs[eid]
            if len(evs) > AWO_MAX_EVENTS:
                for eid in sorted(evs, key=lambda e: self.ts_of(evs[e][-1]))[:len(evs) - AWO_MAX_EVENTS]:
                    del evs[eid]
            if not evs:
                del self.data[pid]

    def add(self, pid: str, payload: dict[str, Any], source: str | None = None) -> dict[str, Any] | None:
        """Datensatz übernehmen. ``None`` bei ungültigen Daten, sonst ``{accepted, clock_offset_ms, current}``:
        ``accepted`` heißt, er ist jetzt der gültige Stand des Events; sonst steht der neuere in ``current``."""
        eid = str(payload.get("event_id") or "")
        guests = payload.get("guests")
        if not eid.isdigit() or not isinstance(guests, list) or len(guests) > AWO_MAX_GUESTS:
            return None
        if not isinstance(payload.get("awo"), dict):
            return None
        server_ms = int(dt_util.utcnow().timestamp() * 1000)
        offset = 0
        now = payload.get("now")
        if isinstance(now, (int, float)) and not isinstance(now, bool) and abs(server_ms - now) > AWO_CLOCK_TOLERANCE_MS:
            offset = int(server_ms - now)
        item = {k: payload.get(k) for k in ("event_id", "guest_hash", "guests", "tabs", "awo", "cfg", "computed_at", "script")}
        ts = item.get("computed_at")
        item["computed_at"] = int(ts) + offset if isinstance(ts, (int, float)) and not isinstance(ts, bool) and ts > 10**12 else server_ms
        item["computed_at"] = min(item["computed_at"], server_ms)  # nichts aus der Zukunft
        item["account"] = (payload.get("account") or {}).get("nick") if isinstance(payload.get("account"), dict) else None
        item["source"] = source if source in AWO_SOURCES else self.source_of(item)
        item["received_at"] = dt_util.utcnow().isoformat()
        lst = self.data.setdefault(pid, {}).setdefault(eid, [])
        same = [c for c in lst if c.get("guest_hash") == item["guest_hash"] and c.get("cfg") == item["cfg"]]
        if any(self.ts_of(c) >= item["computed_at"] for c in same):
            pass  # derselbe Stand ist schon gleich alt oder neuer berechnet: nichts ändern
        else:
            for c in same:
                lst.remove(c)
            lst.append(item)
            self._cleanup()
            self._store.async_delay_save(lambda: {"persons": self.data}, 5)
        cur = max(self.data.get(pid, {}).get(eid) or [item], key=self.ts_of)
        return {"accepted": cur is item, "clock_offset_ms": offset,
                "current": {"person_id": pid, **{k: v for k, v in cur.items() if k != "guests"}, "source": self.source_of(cur)}}

    def get(self, event_id: str | None, pids: set[str] | None = None, source: str | None = None) -> list[dict[str, Any]]:
        out = []
        for pid, evs in self.data.items():
            if pids is not None and pid not in pids:
                continue
            for eid, lst in evs.items():
                if event_id and eid != event_id:
                    continue
                out.extend({"person_id": pid, **c, "source": self.source_of(c)} for c in lst
                           if source is None or self.source_of(c) == source)
        return sorted(out, key=self.ts_of)

    def latest(self, event_ids: list[str], pids: set[str] | None = None, source: str | None = None) -> list[dict[str, Any]]:
        """Je Event und Person der gültige (jüngst berechnete) Datensatz, ohne Gästeliste."""
        out = []
        wanted = set(event_ids)
        for pid, evs in self.data.items():
            if pids is not None and pid not in pids:
                continue
            for eid in wanted & set(evs):
                cand = [c for c in evs[eid] if source is None or self.source_of(c) == source]
                if cand:
                    c = max(cand, key=self.ts_of)
                    out.append({"person_id": pid, **{k: v for k, v in c.items() if k != "guests"},
                                "source": self.source_of(c)})
        return sorted(out, key=lambda c: (c.get("event_id") or "", c.get("person_id") or ""))

    def remove(self, pid: str) -> None:
        if self.data.pop(pid, None) is not None:
            self._store.async_delay_save(lambda: {"persons": self.data}, 5)


def app_config_of(hass: HomeAssistant) -> AppConfig:
    return hass.data[DOMAIN]["app_config"]


def awo_checks_of(hass: HomeAssistant) -> AwoChecks:
    return hass.data[DOMAIN]["awo_checks"]
