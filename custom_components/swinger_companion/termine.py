"""Termine (eigene Partys/Events) und Nachrichten je Konto: von den Skripten geschickt (Push) oder von Home Assistant
selbst abgefragt (Pull, JOYclub). Je Quelle wird der letzte Stand gemerkt; es gilt die neueste VOLLSTÄNDIGE
Übertragung, neuere unvollständige ergänzen sie nur (sie löschen nichts)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.util import dt as dt_util

from .const import MODE_BOTH, MODE_PULL, MODE_PUSH
from .joy import parser

STATUS_REGISTERED = parser.STATUS_REGISTERED
STATUS_WAITLIST = parser.STATUS_WAITLIST
STATUS_BOOKMARKED = parser.STATUS_BOOKMARKED
STATUSES = {STATUS_REGISTERED, STATUS_WAITLIST, STATUS_BOOKMARKED}

END_DESCRIPTION = "description"
END_RULE = "rule"
END_CLUB = "opening_hours"
END_DEFAULT = "default"
END_PLATFORM = "platform"  # die Seite nennt das Ende selbst (poppen.de)


@dataclass
class Termin:
    """Ein eigener Termin (angemeldet, Warteliste oder gemerkt)."""

    event_id: str  # JOYclub: Event-Nummer; poppen.de: "poppen:<cms_id>"
    url: str
    status: str
    title: str
    start: datetime
    end: datetime
    end_source: str
    location: str = ""
    address: str = ""
    city: str = ""
    latitude: float | None = None
    longitude: float | None = None
    display_title: str = ""
    description: str = ""
    platform: str = "joyclub"
    gaeste: list | None = None   # 0.22: Gästeliste, wie das Skript sie schickt (poppen.de); JOYclub holt HA selbst

    @property
    def rule_key(self) -> str:
        return parser.rule_key(self.title, self.location or self.city)

    def as_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["start"], d["end"] = self.start.isoformat(), self.end.isoformat()
        return d

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> Termin | None:
        start = dt_util.parse_datetime(str(d.get("start") or ""))
        end = dt_util.parse_datetime(str(d.get("end") or ""))
        if start is None or end is None:
            return None
        known = {k: d[k] for k in cls.__dataclass_fields__ if k in d and k not in ("start", "end")}
        return cls(**{**known, "start": start, "end": end})


@dataclass
class Stand:
    """Letzte Übertragung einer Quelle."""

    at: datetime
    complete: bool
    events: dict[str, Termin] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {"at": self.at.isoformat(), "complete": self.complete, "events": [e.as_dict() for e in self.events.values()]}

    @classmethod
    def from_dict(cls, d: dict[str, Any] | None) -> Stand | None:
        if not d or not (at := dt_util.parse_datetime(str(d.get("at") or ""))):
            return None
        evs = {t.event_id: t for t in (Termin.from_dict(x) for x in d.get("events") or []) if t}
        return cls(at, bool(d.get("complete")), evs)


def anreichern(t: Termin, andere: Termin) -> Termin:
    """0.24.2: Lücken eines Termins aus einer anderen Quelle füllen (gleicher Termin, gleicher Beginn).

    Die Skripte schicken oft nur den Ort (Stadt) und kein Ende; der Abruf durch Home Assistant kennt Club, Anschrift
    und ein besseres Ende. Status und Titel bleiben von der maßgeblichen Quelle."""
    if andere is t or andere.event_id != t.event_id:
        return t
    neu: dict[str, Any] = {}
    if not t.address and andere.address:
        neu["address"] = andere.address
        if andere.location and (not t.location or t.location in (t.city, andere.city)):
            neu["location"] = andere.location
        if not t.city and andere.city:
            neu["city"] = andere.city
    if t.latitude is None and andere.latitude is not None:
        neu["latitude"], neu["longitude"] = andere.latitude, andere.longitude
    if t.end_source == END_DEFAULT and andere.end_source != END_DEFAULT and andere.start == t.start:
        neu["end"], neu["end_source"] = andere.end, andere.end_source
    if not t.description and andere.description:
        neu["description"] = andere.description
    if not neu:
        return t
    from dataclasses import replace
    return replace(t, **neu)


def zusammenfuehren(staende: list[Stand]) -> dict[str, Termin] | None:
    """Die neueste vollständige Übertragung, ergänzt um neuere unvollständige; None, solange keine vollständige da ist.

    0.24.2: Lücken eines Termins (Club, Anschrift, Ende) füllen die anderen Quellen."""
    voll = [s for s in staende if s.complete]
    if not voll:
        teile = sorted(staende, key=lambda s: s.at)
        if not teile:
            return None
        out: dict[str, Termin] = {}
        for s in teile:
            out.update(s.events)
    else:
        basis = max(voll, key=lambda s: s.at)
        out = dict(basis.events)
        for s in sorted(staende, key=lambda s: s.at):
            if s is not basis and s.at > basis.at:
                out.update(s.events)
    for eid in list(out):
        for s in sorted(staende, key=lambda s: s.at, reverse=True):
            if (x := s.events.get(eid)) is not None:
                out[eid] = anreichern(out[eid], x)
    return out


def termin_aus_push(platform: str, raw: dict[str, Any], default_hours: int, abk: dict[str, str] | None,
                    clean: bool, rules: dict[str, str]) -> Termin | None:
    """Ein Termin, wie ihn ein Skript schickt: id, url, status, title, start, [end], location, address, city, lat, lon,
    description. Fehlt das Ende, wie beim Abruf: aus dem Text, gelernt, sonst Standarddauer."""
    start = dt_util.parse_datetime(str(raw.get("start") or ""))
    if start is None:
        return None
    start = dt_util.as_local(start)
    eid = str(raw.get("id") or raw.get("event_id") or "").strip()
    if not eid:
        return None
    if platform != "joyclub" and not eid.startswith(platform + ":"):
        eid = f"{platform}:{eid}"
    status = raw.get("status") if raw.get("status") in STATUSES else STATUS_REGISTERED
    title = str(raw.get("title") or "").strip()
    location = str(raw.get("location") or "").strip()
    city = str(raw.get("city") or "").strip()
    desc = str(raw.get("description") or "")
    end, source = None, END_PLATFORM
    if raw.get("end") and (e := dt_util.parse_datetime(str(raw["end"]))) and e > start:
        end = dt_util.as_local(e)
    if end is None and (e := parser.end_from_description(desc, start)):
        end, source = e, END_DESCRIPTION
    if end is None and (rule := rules.get(parser.rule_key(title, location or city))):
        h, m = (int(x) for x in rule.split(":"))
        end, source = parser.end_after(start, time(h, m)), END_RULE
    if end is None:
        end, source = start + timedelta(hours=default_hours), END_DEFAULT
    url = str(raw.get("url") or "")
    if platform == "joyclub" and not url:
        url = f"https://www.joyclub.de/event/{eid}.html"
    display = parser.clean_title(title, abk or {}) if clean else title
    if url and url not in desc:
        desc = f"{desc.strip()}\n\n{url}".strip()

    def num(v: Any) -> float | None:
        try:
            return float(v) if v not in (None, "") else None
        except (TypeError, ValueError):
            return None

    return Termin(event_id=eid, url=url, status=status, title=title, start=start, end=end, end_source=source,
                  location=location, address=str(raw.get("address") or ""), city=city, latitude=num(raw.get("lat")),
                  longitude=num(raw.get("lon")), display_title=display, description=desc, platform=platform,
                  gaeste=raw["gaeste"][:3000] if isinstance(raw.get("gaeste"), list) else None)


def quellen_fuer(mode: str) -> tuple[bool, bool]:
    """(Push zählt, Pull zählt) für einen Modus."""
    return mode in (MODE_PUSH, MODE_BOTH), mode in (MODE_PULL, MODE_BOTH)
