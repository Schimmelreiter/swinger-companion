"""Laufzeit je Konto (Untereintrag): Termine und Nachrichten aus Push (Skripte) und Pull (Home Assistant fragt
JOYclub selbst ab, Code aus ha-joyclub), Diagnose je Methode."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from typing import TYPE_CHECKING, Any

import aiohttp
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .const import (
    CONF_ABBREVIATIONS,
    CONF_CLEAN_TITLE,
    CONF_CLUBMAIL_MINUTES,
    CONF_COOKIE_FILE,
    CONF_DEFAULT_HOURS,
    CONF_DESCRIPTION,
    CONF_FLARESOLVERR,
    CONF_MODE,
    CONF_NICK,
    CONF_PLATFORM,
    CONF_SCAN_HOURS,
    CONF_SSOAUTOID,
    DEFAULT_ABBREVIATIONS,
    DEFAULT_CLUBMAIL_MINUTES,
    DEFAULT_DEFAULT_HOURS,
    DEFAULT_SCAN_HOURS,
    DESCRIPTION_FULL,
    DESCRIPTION_SHORT,
    DOMAIN,
    MODE_PUSH,
    SIGNAL_ACCOUNT,
)
from .joy import parser
from .joy.api import JoyclubAuthError, JoyclubClient, JoyclubError
from .joy.cookies import CookieFileError, async_read_cookie_file
from .termine import (
    END_CLUB,
    END_DEFAULT,
    END_DESCRIPTION,
    END_RULE,
    Stand,
    Termin,
    quellen_fuer,
    termin_aus_push,
    zusammenfuehren,
)

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

_LOGGER = logging.getLogger(__name__)
DETAILS_MAX_AGE = timedelta(hours=24)
CLUB_MAX_AGE = timedelta(days=7)
ISSUE_COOKIE = "cookie_abgelaufen_{}"
# A rejected login is often transient (e.g. right after a restart): retry
# after 1, 5, 10, 15 minutes, then every 15 minutes. Report a repair only
# when the first login and all four retries failed (about half an hour).
LOGIN_RETRY_DELAYS = (60, 300, 600, 900)
LOGIN_ISSUE_AFTER = len(LOGIN_RETRY_DELAYS) + 1
# Days of GraphQL counters kept (to decide when the HTML fallbacks can go)
ZAEHLER_TAGE = 30
# What is counted per day (pull of JOYclub):
ZAEHLER = {
    "liste_graph": "Anmeldeliste per GraphQL gelesen",
    "liste_gleich": "GraphQL-Liste gleich der HTML-Liste",
    "liste_abweichung": "GraphQL-Liste weicht von der HTML-Liste ab",
    "liste_graph_fehler": "GraphQL-Liste fehlgeschlagen",
    "liste_html_fehler": "HTML-Liste fehlgeschlagen, GraphQL-Liste genutzt",
    "details_graph": "Event-Daten per GraphQL",
    "details_rueckfall": "Event-Daten per Event-Seite (GraphQL fehlgeschlagen)",
    "club_seite": "Event-Seite nur für den Club (Öffnungszeiten) gelesen",
}


@dataclass
class Diagnose:
    """Letzter Versuch je Methode (Push = Skript hat geschickt, Pull = Home Assistant hat abgefragt)."""

    at: datetime | None = None
    ok: bool | None = None
    fehler: str = ""
    vollstaendig: bool | None = None
    termine: int | None = None
    erfolg_at: datetime | None = None

    def as_dict(self) -> dict[str, Any]:
        return {"at": self.at.isoformat() if self.at else None, "ok": self.ok, "fehler": self.fehler,
                "vollstaendig": self.vollstaendig, "termine": self.termine,
                "erfolg_at": self.erfolg_at.isoformat() if self.erfolg_at else None}

    @classmethod
    def from_dict(cls, d: dict | None) -> Diagnose:
        d = d or {}
        p = lambda v: dt_util.parse_datetime(v) if v else None  # noqa: E731
        return cls(p(d.get("at")), d.get("ok"), d.get("fehler") or "", d.get("vollstaendig"), d.get("termine"), p(d.get("erfolg_at")))


@dataclass
class _Cached:
    details: parser.EventDetails
    fetched: datetime = field(default_factory=dt_util.utcnow)


class Konto:
    """Ein Konto auf einer Seite. Bietet für den Kalender-Abgleich dieselbe Form wie früher ha-joyclub:
    .title, .entry_id, .options (Einstellungen) und .data / .last_update_success (die Termine)."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, sub: ConfigSubentry, gespeichert: dict | None, regeln) -> None:
        self.hass = hass
        self.entry = entry
        self.sub = sub
        self.entry_id = sub.subentry_id
        self.platform: str = sub.data.get(CONF_PLATFORM, "")
        self.title = sub.title
        self.options: dict[str, Any] = dict(sub.data)
        self._regeln = regeln  # Callable → gelernte Endzeiten {rule_key: "HH:MM"}
        g = gespeichert or {}
        self.push: Stand | None = Stand.from_dict(g.get("push"))
        self.pull: Stand | None = Stand.from_dict(g.get("pull"))
        self.nachrichten: dict[str, Any] = g.get("nachrichten") or {}
        self.diag_push = Diagnose.from_dict(g.get("diag_push"))
        self.diag_pull = Diagnose.from_dict(g.get("diag_pull"))
        self.zaehler: dict[str, dict[str, int]] = {
            tag: {k: int(v) for k, v in z.items() if k in ZAEHLER}
            for tag, z in (g.get("zaehler") or {}).items() if isinstance(z, dict)
        }
        self.client: JoyclubClient | None = None
        self.events: EventsCoordinator | None = None
        self.clubmail: ClubmailCoordinator | None = None
        self.login_problem = False
        self._login_fehlschlaege = 0
        self._login_retry = None
        self._on_change: list = []

    # ---------- Form für Kalender und Abgleich ----------
    @property
    def mode(self) -> str:
        return (self.options.get(CONF_MODE) or MODE_PUSH) if self.platform == "joyclub" else MODE_PUSH

    @property
    def data(self) -> dict[str, Termin] | None:
        push_ok, pull_ok = quellen_fuer(self.mode)
        staende = [s for s, ok in ((self.push, push_ok), (self.pull, pull_ok)) if ok and s is not None]
        out = zusammenfuehren(staende)
        if out is None:
            return None
        now = dt_util.now()
        return {k: v for k, v in out.items() if v.end >= now}

    @property
    def alle_termine(self) -> dict[str, Termin]:
        """0.22: wie ``data``, aber auch Termine, deren Ende schon vorbei ist (für die Event-Historie)."""
        push_ok, pull_ok = quellen_fuer(self.mode)
        staende = [s for s, ok in ((self.push, push_ok), (self.pull, pull_ok)) if ok and s is not None]
        return zusammenfuehren(staende) or {}

    @property
    def last_update_success(self) -> bool:
        """Für das Löschen abgemeldeter Termine: nur, wenn der geltende Stand vollständig ist."""
        push_ok, pull_ok = quellen_fuer(self.mode)
        staende = [s for s, ok in ((self.push, push_ok), (self.pull, pull_ok)) if ok and s is not None]
        if not staende:
            return False
        neuester = max(staende, key=lambda s: s.at)
        voll = [s for s in staende if s.complete]
        return bool(voll) and max(voll, key=lambda s: s.at) is neuester and (
            not pull_ok or self.events is None or self.events.last_update_success)

    def as_dict(self) -> dict[str, Any]:
        return {"push": self.push.as_dict() if self.push else None, "pull": self.pull.as_dict() if self.pull else None,
                "nachrichten": self.nachrichten, "diag_push": self.diag_push.as_dict(), "diag_pull": self.diag_pull.as_dict(),
                "zaehler": self.zaehler}

    def zaehle(self, name: str) -> None:
        """Count one use of a way to read JOYclub (per day, the last ZAEHLER_TAGE days)."""
        tag = dt_util.now().date().isoformat()
        heute = self.zaehler.setdefault(tag, {})
        heute[name] = heute.get(name, 0) + 1
        for alt in sorted(self.zaehler)[:-ZAEHLER_TAGE]:
            del self.zaehler[alt]

    def zaehler_summe(self, tage: int = ZAEHLER_TAGE) -> dict[str, int]:
        """Counters summed over the last days (today included)."""
        ab = (dt_util.now().date() - timedelta(days=tage - 1)).isoformat()
        summe: dict[str, int] = {}
        for tag, z in self.zaehler.items():
            if tag >= ab:
                for k, v in z.items():
                    summe[k] = summe.get(k, 0) + v
        return summe

    @callback
    def geaendert(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_ACCOUNT.format(self.entry_id))
        for f in self._on_change:
            f(self)

    # ---------- Push (Skripte) ----------
    def _abk(self) -> dict[str, str]:
        return parser.parse_abbreviations(self.options.get(CONF_ABBREVIATIONS, DEFAULT_ABBREVIATIONS))

    @callback
    def push_termine(self, raw: list[dict], complete: bool, now: datetime) -> int:
        events: dict[str, Termin] = {}
        for r in raw if isinstance(raw, list) else []:
            if isinstance(r, dict) and (t := termin_aus_push(self.platform, r, int(self.options.get(CONF_DEFAULT_HOURS, DEFAULT_DEFAULT_HOURS)),
                                                              self._abk(), self.options.get(CONF_CLEAN_TITLE, True), self._regeln())):
                events[t.event_id] = t
        self.push = Stand(now, complete, events)
        self.diag_push = Diagnose(now, True, "", complete, len(events), now)
        self.geaendert()
        return len(events)

    @callback
    def push_nachrichten(self, counts: dict, now: datetime) -> None:
        clean = {str(k): v for k, v in (counts or {}).items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
        self.nachrichten = {"quelle": "push", "at": now.isoformat(), **clean}
        if self.diag_push.at is None or self.diag_push.at < now:
            self.diag_push = Diagnose(now, True, "", self.diag_push.vollstaendig, self.diag_push.termine, now)
        self.geaendert()

    # ---------- Pull (Home Assistant fragt JOYclub ab) ----------
    async def async_pull_start(self) -> None:
        _, pull_ok = quellen_fuer(self.mode)
        if self.platform != "joyclub" or not pull_ok:
            return
        sso = self.options.get(CONF_SSOAUTOID) or ""
        reader = None
        if path := self.options.get(CONF_COOKIE_FILE):

            async def reader() -> str | None:
                try:
                    return await async_read_cookie_file(self.hass, path)
                except CookieFileError as err:
                    _LOGGER.warning("Cookie-Datei von %s: %s", self.title, err)
                    return None

            sso = await reader() or sso
        if not sso:
            self._pull_fehler("kein Login-Cookie (SSOAUTOID) eingetragen", login=True, sofort=True)
            return
        session = async_create_clientsession(self.hass, cookie_jar=aiohttp.CookieJar())
        self.client = JoyclubClient(session, sso, self.options.get(CONF_FLARESOLVERR) or None, cookie_reader=reader)
        try:
            await self.client.login()
        except JoyclubAuthError as err:
            self._pull_fehler(f"Anmeldung abgelehnt: {err}", login=True)
            self._login_erneut_versuchen()
            return
        except JoyclubError as err:
            self._pull_fehler(str(err))
        self.events = EventsCoordinator(self.hass, self.entry, self)
        self.clubmail = ClubmailCoordinator(self.hass, self.entry, self)
        await self.events.async_refresh()
        await self.clubmail.async_refresh()

    @callback
    def _login_erneut_versuchen(self) -> None:
        """Start the pull again after the next delay of LOGIN_RETRY_DELAYS."""
        delay = LOGIN_RETRY_DELAYS[min(self._login_fehlschlaege, len(LOGIN_RETRY_DELAYS)) - 1]

        @callback
        def _retry(_now) -> None:
            self._login_retry = None
            self.entry.async_create_background_task(self.hass, self.async_pull_start(), f"{DOMAIN} pull {self.title}")

        if self._login_retry is not None:
            self._login_retry()
        self._login_retry = async_call_later(self.hass, delay, _retry)

    async def async_pull_stop(self) -> None:
        if self._login_retry is not None:
            self._login_retry()
            self._login_retry = None
        for c in (self.events, self.clubmail):
            if c is not None:
                await c.async_shutdown()

    @callback
    def _pull_fehler(self, text: str, login: bool = False, sofort: bool = False) -> None:
        now = dt_util.utcnow()
        self.diag_pull = Diagnose(now, False, text, self.diag_pull.vollstaendig, self.diag_pull.termine, self.diag_pull.erfolg_at)
        if login:
            self.login_problem = True
            self._login_fehlschlaege += 1
        if login and (sofort or self._login_fehlschlaege >= LOGIN_ISSUE_AFTER):
            ir.async_create_issue(self.hass, DOMAIN, ISSUE_COOKIE.format(self.entry_id), is_fixable=False,
                                  severity=ir.IssueSeverity.WARNING, translation_key="cookie_abgelaufen",
                                  translation_placeholders={"konto": self.title})
        self.geaendert()

    @callback
    def pull_ok(self, events: dict[str, Termin] | None = None, clubmail: dict | None = None) -> None:
        now = dt_util.utcnow()
        if events is not None:
            self.pull = Stand(now, True, events)
            self.diag_pull = Diagnose(now, True, "", True, len(events), now)
        if clubmail is not None:
            self.nachrichten = {"quelle": "pull", "at": now.isoformat(), "nachrichten": clubmail.get("unread_conversation_count"),
                                **{k: v for k, v in clubmail.items() if isinstance(v, (int, float))}}
            if events is None:
                self.diag_pull = Diagnose(now, True, "", self.diag_pull.vollstaendig, self.diag_pull.termine, now)
        # Also after a reload, when the problem flag of the old instance is gone
        self.login_problem = False
        self._login_fehlschlaege = 0
        ir.async_delete_issue(self.hass, DOMAIN, ISSUE_COOKIE.format(self.entry_id))
        if self.client and self.client.ssoautoid and self.client.ssoautoid != self.options.get(CONF_SSOAUTOID):
            # aus der Cookie-Datei erneuert: merken (gilt auch, wenn die Datei später fehlt)
            self.hass.config_entries.async_update_subentry(self.entry, self.sub, data={**self.sub.data, CONF_SSOAUTOID: self.client.ssoautoid})
        self.geaendert()


class EventsCoordinator(DataUpdateCoordinator[dict[str, Termin]]):
    """Eigene künftige Events eines JOYclub-Kontos (aus ha-joyclub)."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, konto: Konto) -> None:
        hours = konto.options.get(CONF_SCAN_HOURS, DEFAULT_SCAN_HOURS)
        super().__init__(hass, _LOGGER, name=f"{DOMAIN} {konto.title} Termine", update_interval=timedelta(hours=hours), config_entry=entry)
        self.konto = konto
        self._cache: dict[str, _Cached] = {}
        self._clubs: dict[str, tuple[dict[int, tuple[str, str]], datetime]] = {}

    async def _async_update_data(self) -> dict[str, Termin]:
        client = self.konto.client
        try:
            cards = await self._registrations()
            now = dt_util.now()
            events: dict[str, Termin] = {}
            for card in cards:
                if card.day and card.day < (now - timedelta(days=1)).date():
                    continue
                cached = self._cache.get(card.event_id)
                if cached is None or dt_util.utcnow() - cached.fetched > DETAILS_MAX_AGE:
                    try:
                        cached = _Cached(await self._details(card))
                    except JoyclubAuthError:
                        raise
                    except JoyclubError as err:
                        _LOGGER.warning("Event %s: %s", card.event_id, err)
                        if cached is None:
                            continue
                    self._cache[card.event_id] = cached
                await self._club_page_if_needed(card, cached.details)
                hours = await self._club_hours(cached.details.club_url)
                ev = self._build(card, cached.details, hours)
                if ev and ev.end >= now:
                    events[ev.event_id] = ev
            self._cache = {k: v for k, v in self._cache.items() if k in {c.event_id for c in cards}}
        except JoyclubAuthError as err:
            self.konto._pull_fehler(f"Anmeldung abgelehnt: {err}", login=True)
            raise UpdateFailed(str(err)) from err
        except JoyclubError as err:
            self.konto._pull_fehler(str(err))
            raise UpdateFailed(str(err)) from err
        self.konto.pull_ok(events=events)
        return events

    async def _registrations(self) -> list[parser.Card]:
        """Own events. For now from the HTML list, compared with the GraphQL list (counted); GraphQL if HTML fails.

        Known from the userscript: getOwnEventRelation keeps a cancelled registration as "on the guest list".
        The comparison shows whether GetEventsOfUserQuery has the same problem before the HTML list goes.
        """
        client = self.konto.client
        try:
            graph = await client.registrations_graph()
        except JoyclubAuthError:
            raise
        except JoyclubError as err:
            _LOGGER.debug("%s: GraphQL list failed: %s", self.konto.title, err)
            self.konto.zaehle("liste_graph_fehler")
            graph = None
        else:
            self.konto.zaehle("liste_graph")
        try:
            html = await client.registrations()
        except JoyclubAuthError:
            raise
        except JoyclubError as err:
            if graph is None:
                raise
            _LOGGER.info("%s: HTML list failed (%s), GraphQL list used", self.konto.title, err)
            self.konto.zaehle("liste_html_fehler")
            return graph
        if graph is not None:
            a = {c.event_id: c.status for c in html}
            b = {c.event_id: c.status for c in graph}
            # An empty status in the HTML list means "not shown there" (read later from the event page), not a difference
            other = sorted(f"{k}: {a[k]}/{b[k]}" for k in a.keys() & b.keys() if a[k] and a[k] != b[k])
            if a.keys() == b.keys() and not other:
                self.konto.zaehle("liste_gleich")
            else:
                self.konto.zaehle("liste_abweichung")
                _LOGGER.info(
                    "%s: GraphQL list differs from the HTML list: only HTML %s, only GraphQL %s, other status %s",
                    self.konto.title, sorted(a.keys() - b.keys()), sorted(b.keys() - a.keys()), other,
                )
        return html

    async def _details(self, card: parser.Card) -> parser.EventDetails:
        """Event data per GraphQL; the event page only if that fails (counted)."""
        client = self.konto.client
        try:
            details = await client.event_details_graph(card)
        except JoyclubAuthError:
            raise
        except JoyclubError as err:
            _LOGGER.debug("Event %s: GraphQL failed (%s), event page read", card.event_id, err)
            self.konto.zaehle("details_rueckfall")
            return await client.event_details(card)
        self.konto.zaehle("details_graph")
        _LOGGER.debug("Event %s: status list %s, GraphQL %s", card.event_id, card.status, details.extra.get("graph_status"))
        return details

    async def _club_page_if_needed(self, card: parser.Card, d: parser.EventDetails) -> None:
        """GraphQL has no club profile: read the event page only if the end needs the club's opening hours."""
        if d.club_url or d.extra.get("page_read") or not d.extra.get("graph") or d.start is None:
            return
        title, location = d.title or card.title, d.location_name or card.city
        if parser.end_from_description(d.description, d.start) or parser.end_from_description(d.ics_description, d.start):
            return
        if self.konto._regeln().get(parser.rule_key(title, location)):
            return
        try:
            await self.konto.client.add_event_page(card, d)
        except JoyclubAuthError:
            raise
        except JoyclubError as err:
            _LOGGER.debug("Event %s: event page for the club: %s", card.event_id, err)
            return
        self.konto.zaehle("club_seite")

    async def _club_hours(self, url: str) -> dict[int, tuple[str, str]]:
        if not url:
            return {}
        cached = self._clubs.get(url)
        if cached and dt_util.utcnow() - cached[1] < CLUB_MAX_AGE:
            return cached[0]
        try:
            hours = await self.konto.client.club_hours(url)
        except JoyclubAuthError:
            raise
        except JoyclubError as err:
            _LOGGER.debug("Club %s: %s", url, err)
            return cached[0] if cached else {}
        self._clubs[url] = (hours, dt_util.utcnow())
        return hours

    def _build(self, card: parser.Card, d: parser.EventDetails, hours: dict[int, tuple[str, str]] | None = None) -> Termin | None:
        start = d.start
        if start is None:
            return None
        o = self.konto.options
        title = d.title or card.title
        location = d.location_name or card.city
        key = parser.rule_key(title, location)
        end = (parser.end_from_description(d.description, start) or parser.end_from_description(d.ics_description, start)
               or parser.end_from_description(d.extra.get("page_text", ""), start))
        source = END_DESCRIPTION
        if end is None and (rule := self.konto._regeln().get(key)):
            h, m = (int(x) for x in rule.split(":"))
            end, source = parser.end_after(start, time(h, m)), END_RULE
        if end is None and (end := parser.end_from_opening_hours(hours or {}, start)):
            source = END_CLUB
        if end is None:
            end, source = start + timedelta(hours=o.get(CONF_DEFAULT_HOURS, DEFAULT_DEFAULT_HOURS)), END_DEFAULT
        url = card.url or f"https://www.joyclub.de/event/{card.event_id}.html"
        display = title
        if o.get(CONF_CLEAN_TITLE, True):
            display = parser.clean_title(title, parser.parse_abbreviations(o.get(CONF_ABBREVIATIONS, DEFAULT_ABBREVIATIONS)))
        return Termin(event_id=card.event_id, url=url, status=card.status or d.status or parser.STATUS_REGISTERED, title=title,
                      start=start, end=end, end_source=source, location=location, address=d.address, city=card.city,
                      latitude=d.latitude, longitude=d.longitude, display_title=display,
                      description=_description(d, url, o.get(CONF_DESCRIPTION, DESCRIPTION_SHORT)), platform="joyclub")


def _description(d: parser.EventDetails, url: str, mode: str) -> str:
    short = d.ics_description
    full = d.description if d.description != d.extra.get("page_text") else ""
    text = (full or short) if mode == DESCRIPTION_FULL else (short or full)
    if parser.event_url_in(text):
        return text.strip()
    return f"{text.strip()}\n\n{url}".strip()


class ClubmailCoordinator(DataUpdateCoordinator[dict]):
    """Ungelesene ClubMails eines JOYclub-Kontos (aus ha-joyclub)."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, konto: Konto) -> None:
        minutes = konto.options.get(CONF_CLUBMAIL_MINUTES, DEFAULT_CLUBMAIL_MINUTES)
        super().__init__(hass, _LOGGER, name=f"{DOMAIN} {konto.title} ClubMail", update_interval=timedelta(minutes=minutes), config_entry=entry)
        self.konto = konto

    async def _async_update_data(self) -> dict:
        try:
            state = await self.konto.client.refresh_clubmail()
        except JoyclubAuthError as err:
            self.konto._pull_fehler(f"Anmeldung abgelehnt: {err}", login=True)
            raise UpdateFailed(str(err)) from err
        except JoyclubError as err:
            self.konto._pull_fehler(str(err))
            raise UpdateFailed(str(err)) from err
        if state is None:
            self.konto._pull_fehler("ClubMail-Zähler nicht gefunden")
            raise UpdateFailed("ClubMail counter not found")
        self.konto.pull_ok(clubmail=state)
        return state


def konto_name(sub: ConfigSubentry) -> str:
    return sub.data.get(CONF_NICK) or sub.title
