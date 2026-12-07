"""JOYclub client: session from the long-lived SSOAUTOID cookie, registrations, events, ClubMail."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit

import aiohttp
from yarl import URL

from . import parser

_LOGGER = logging.getLogger(__name__)

BASE = "https://www.joyclub.de"
IDENTITY = "https://identity.joyclub.com"
REGISTRATIONS = BASE + "/dates_partys/events/registrations/"
SCROLL = BASE + "/dates_partys/dates_partys_scroll_data"
ICS = BASE + "/ical/download/?i_cal_id={id}&i_cal_type=i_cal_event"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36"
)
MAX_PAGES = 30
API2 = "https://apiv2.joyclub.com"
GRAPH = API2 + "/graph/"
ACCESS_TOKEN = BASE + "/webauth/access_token"
# The access token of the website is short-lived; the website itself asks for a new one every few minutes
TOKEN_MAX_AGE = 240
AGE = "FSK18"  # highest age rating: all events (lower values hide the 18+ events)

# Only the fields the integration uses (the server rejects unknown fields, introspection is off)
Q_OWN_EVENTS = """query GetEventsOfUserQuery($userId: Int!, $ageRestriction: EventAgeRestriction!, $timezone: String!) {
  eventAttendeeAdministration { getProfileEvents(guestId: $userId, ageRestriction: $ageRestriction, timezone: $timezone) {
    __typename ... on ProfileEventList { list { eventId title startDate: start
      location { __typename ... on EventLocationAlternative { city } ... on EventLocationRegistered { name city } }
      isBookmarked onGuestlist onWaitinglist } } } } }"""
Q_EVENT = """query GetEventConsumerView($eventId: Int!, $ageRestriction: EventAgeRestriction!) {
  eventViewer { getEventConsumerView(eventId: $eventId, ageRestriction: $ageRestriction) {
    __typename ... on EventConsumerView { eventId title description startDate: start
      location { __typename ... on EventLocationAlternative { name street city zipCode }
                 ... on EventLocationRegistered { name street city zipCode } }
      registrationStatus } ... on BaseError { message } } } }"""

# 0.22: Gästeliste einer Party (wie die Seite sie zeigt; anonyme und externe Gäste ohne Namen)
Q_GUESTS = """query GetEventGuestListQuery($eventId: Int!, $registrationGenders: [UniversalGender]!, $pagination: PaginationInput!,
  $ageRestriction: EventAgeRestriction!) { eventAttendeeAdministration { getEventGuestsByRelevance(eventId: $eventId,
  registrationGenders: $registrationGenders, pagination: $pagination, ageRestriction: $ageRestriction) {
    __typename ... on GetEventGuestsByRelevanceResponse { guests { edges { node { __typename
      ... on RegularEventGuestView { guestId name registrationGender age agePartner
        avatar { __typename ... on ImageUIData { system_image webp_image_source_set { source_list { resource_path width } } } } }
      ... on AnonymousEventGuestView { registrationGender age agePartner }
      ... on ExternalEventGuestView { registrationGender age } } }
      pageInfo { endCursor hasNextPage } totalCount } } ... on BaseError { message } } } }"""


class JoyclubError(Exception):
    """JOYclub not reachable or answered unexpectedly."""


class JoyclubAuthError(JoyclubError):
    """The SSOAUTOID cookie is no longer accepted."""


def _is_challenge(status: int, text: str) -> bool:
    return status in (403, 503) and ("challenge-platform" in text or "Just a moment" in text)


class JoyclubClient:
    """One JOYclub account."""

    def __init__(
        self,
        session: aiohttp.ClientSession,
        ssoautoid: str,
        flaresolverr: str | None = None,
        cookie_reader: Callable[[], Awaitable[str | None]] | None = None,
    ) -> None:
        self._session = session
        self._ssoautoid = ssoautoid
        # Reads the cookie again (from a file) when JOYclub rejects the current one
        self._cookie_reader = cookie_reader
        self._flaresolverr = (flaresolverr or "").rstrip("/") or None
        self._user_agent = USER_AGENT
        self._lock = asyncio.Lock()
        self.user_id: str | None = None
        self.nick: str | None = None
        self.clubmail: dict | None = None
        self._token: tuple[str, float] | None = None
        self._set_sso_cookie()

    def _set_sso_cookie(self) -> None:
        # SSOAUTOID, or the newer "FUP_sso_autologin=<value>" (parser.extract_ssoautoid), both for identity.joyclub.com
        name, value = "SSOAUTOID", self._ssoautoid
        if self._ssoautoid.startswith(parser.FUP_AUTOLOGIN + "="):
            name, value = self._ssoautoid.split("=", 1)
        self._session.cookie_jar.update_cookies({name: value}, URL(IDENTITY + "/"))

    # ------------------------------------------------------------ transport
    async def _request(self, method: str, url: str, **kwargs: Any) -> tuple[int, str, str]:
        headers = {"User-Agent": self._user_agent, "Accept-Language": "de-DE,de;q=0.9", **kwargs.pop("headers", {})}
        try:
            async with self._session.request(
                method, url, headers=headers, timeout=aiohttp.ClientTimeout(total=40), **kwargs
            ) as r:
                text = await r.text(errors="replace")
                status, final = r.status, str(r.url)
        except (aiohttp.ClientError, TimeoutError) as err:
            raise JoyclubError(f"{method} {url}: {err}") from err
        if _is_challenge(status, text) and self._flaresolverr:
            await self._solve_challenge(url)
            return await self._request(method, url, headers=headers, **kwargs)
        return status, final, text

    async def _solve_challenge(self, url: str) -> None:
        """Let FlareSolverr pass the Cloudflare challenge and take over its cookies and user agent."""
        cookies = [
            {"name": c.key, "value": c.value, "domain": c["domain"] or ".joyclub.de"} for c in self._session.cookie_jar
        ]
        try:
            async with self._session.post(
                self._flaresolverr + "/v1",
                json={"cmd": "request.get", "url": url, "cookies": cookies, "maxTimeout": 60000},
                timeout=aiohttp.ClientTimeout(total=90),
            ) as r:
                data = await r.json(content_type=None)
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            raise JoyclubError(f"FlareSolverr: {err}") from err
        sol = (data or {}).get("solution") or {}
        if data.get("status") != "ok" or not sol:
            raise JoyclubError(f"FlareSolverr: {data.get('message')}")
        self._user_agent = sol.get("userAgent") or self._user_agent
        for c in sol.get("cookies") or []:
            self._session.cookie_jar.update_cookies(
                {c["name"]: c["value"]}, URL("https://" + c["domain"].lstrip(".") + "/")
            )
        _LOGGER.debug("Cloudflare challenge solved by FlareSolverr")

    @property
    def ssoautoid(self) -> str:
        return self._ssoautoid

    async def login(self) -> None:
        """Log in; if the cookie is rejected and it comes from a file, read the file again once."""
        try:
            await self._login_once()
        except JoyclubAuthError:
            if self._cookie_reader is None:
                raise
            new = await self._cookie_reader()
            if not new or new == self._ssoautoid:
                raise
            _LOGGER.info("JOYclub cookie renewed from the cookie file")
            self._ssoautoid = new
            self._set_sso_cookie()
            await self._login_once()

    async def _login_once(self) -> None:
        """OAuth flow of the website; SSOAUTOID makes identity.joyclub.com issue a code without password."""
        status, url, _ = await self._request("GET", BASE + "/webauth/login/")
        query = dict(parse_qsl(urlsplit(url).query))
        if "code_challenge" not in query:
            # already logged in (the website sent us on)
            status, _, page = await self._request("GET", REGISTRATIONS)
            if parser.session_user_id(page):
                self._remember(page)
                return
            raise JoyclubError(f"Unexpected login page {urlsplit(url).path} ({status})")
        auth = {
            k: query[k]
            for k in (
                "client_id",
                "redirect_uri",
                "response_type",
                "scope",
                "state",
                "code_challenge",
                "code_challenge_method",
            )
        }
        auth["desire"] = "login"
        status, _, body = await self._request(
            "GET", IDENTITY + "/authorize?" + urlencode(auth), headers={"Accept": "application/json", "Referer": url}
        )
        try:
            answer = json.loads(body)
        except ValueError as err:
            raise JoyclubError(f"authorize: no JSON ({status})") from err
        if not answer.get("code"):
            raise JoyclubAuthError("SSOAUTOID not accepted (login required)")
        await self._request(
            "GET",
            auth["redirect_uri"]
            + "?"
            + urlencode(
                {"code": answer["code"], "state": answer.get("state", ""), "origin_url": query.get("origin_url", "")}
            ),
        )
        status, _, page = await self._request("GET", REGISTRATIONS)
        if not parser.session_user_id(page):
            raise JoyclubAuthError("Login did not result in a session")
        self._remember(page)

    def _remember(self, page: str) -> None:
        self.user_id = parser.session_user_id(page)
        self.clubmail = parser.clubmail_state(page) or self.clubmail

    async def _get_page(self, url: str) -> str:
        """GET a page of the logged in area; logs in again once if the session has expired."""
        async with self._lock:
            for attempt in (1, 2):
                status, final, page = await self._request("GET", url)
                if status == 200 and parser.session_user_id(page):
                    self._remember(page)
                    return page
                if attempt == 1 and (
                    status in (401, 403) or "identity.joyclub.com" in final or not parser.session_user_id(page)
                ):
                    await self.login()
                    continue
                raise JoyclubError(f"GET {urlsplit(url).path}: HTTP {status}")
        raise JoyclubError("unreachable")

    # ------------------------------------------------------------ GraphQL interface (apiv2)
    async def _api_token(self, force: bool = False) -> str:
        """Access token of the website for apiv2; logs in again once if the session has expired."""
        loop = asyncio.get_running_loop()
        if not force and self._token and loop.time() - self._token[1] < TOKEN_MAX_AGE:
            return self._token[0]
        async with self._lock:
            for attempt in (1, 2):
                status, _, body = await self._request(
                    "GET", ACCESS_TOKEN, headers={"Accept": "application/json", "X-Requested-With": "XMLHttpRequest"}
                )
                try:
                    answer = json.loads(body)
                    # {"content": {"access_token": ...}} like all JSON answers of the website
                    token = (answer.get("content") or answer).get("access_token")
                except (ValueError, AttributeError):
                    token = None
                if status == 200 and isinstance(token, str) and token:
                    self._token = (token, loop.time())
                    return token
                if attempt == 1:
                    await self.login()
        raise JoyclubError(f"no access token for the interface (HTTP {status})")

    async def graph(self, operation: str, query: str, variables: dict) -> dict:
        """One GraphQL operation; returns its data, raises JoyclubError if the server reports errors."""
        body = json.dumps({"operationName": operation, "query": query, "variables": variables})
        for force in (False, True):
            token = await self._api_token(force)
            status, _, text = await self._request(
                "POST",
                GRAPH,
                data=body,
                headers={
                    "Authorization": f"Bearer {token}",
                    "X-Requested-With": "XMLHttpRequest",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "Origin": BASE,
                },
            )
            if status not in (401, 403):
                break
        try:
            answer = json.loads(text)
        except ValueError as err:
            raise JoyclubError(f"{operation}: no JSON (HTTP {status})") from err
        if status != 200 or answer.get("errors") or not isinstance(answer.get("data"), dict):
            messages = "; ".join(str(e.get("message", ""))[:120] for e in answer.get("errors") or [] if isinstance(e, dict))
            raise JoyclubError(f"{operation}: HTTP {status} {messages}".strip())
        return answer["data"]

    async def registrations_graph(self) -> list[parser.Card]:
        """Own events (registered, waiting list, bookmarked) from the GraphQL interface."""
        if not self.user_id:
            raise JoyclubError("own user id unknown")
        data = await self.graph(
            "GetEventsOfUserQuery",
            Q_OWN_EVENTS,
            {"userId": int(self.user_id), "ageRestriction": AGE, "timezone": "Europe/Berlin"},
        )
        cards = parser.parse_profile_events(data)
        if cards is None:
            raise JoyclubError("GetEventsOfUserQuery: no event list in the answer")
        return cards

    async def guests_graph(self, event_id: str) -> list[dict[str, Any]]:
        """Gästeliste einer Party (alle Seiten): [{n?, t, a, l?, anon?}] wie in der Gästeliste sichtbar."""
        out: list[dict[str, Any]] = []
        after: str | None = None
        for _ in range(50):
            pagination: dict[str, Any] = {"first": 200, **({"after": after} if after else {})}
            data = await self.graph("GetEventGuestListQuery", Q_GUESTS, {"eventId": int(event_id), "registrationGenders": [],
                                                                          "pagination": pagination, "ageRestriction": AGE})
            g = ((data.get("eventAttendeeAdministration") or {}).get("getEventGuestsByRelevance") or {})
            if not isinstance(g.get("guests"), dict):
                raise JoyclubError(f"GetEventGuestListQuery: {g.get('__typename')} {str(g.get('message') or '')[:120]}".strip())
            for ed in g["guests"].get("edges") or []:
                if isinstance(ed, dict) and isinstance(ed.get("node"), dict):
                    out.append(parser.guest_from_graph(ed["node"]))
            pi = g["guests"].get("pageInfo") or {}
            if not pi.get("hasNextPage") or not pi.get("endCursor") or pi.get("endCursor") == after:
                break
            after = pi["endCursor"]
        return out

    async def guests_page(self, event_id: str, url: str | None = None) -> list[dict[str, Any]]:
        """0.22.3: Gästeliste über die Webseite (Event-Seite, dann POST /event/guests_scroll_data seitenweise) – wenn
        GraphQL die Party sperrt; die Webseite zeigt sie weiter. [{n?, t, a, l?, anon?}] wie guests_graph."""
        seite = url or f"{BASE}/event/{int(event_id)}.html"
        page = await self._get_page(seite)
        ck = re.search(r'data-cache-killer="([^"]+)"', page)
        if not ck:
            raise JoyclubError("Gästeliste (Web): cache_killer fehlt")
        out: list[dict[str, Any]] = []
        seen: set[str] = set()
        for number in range(1, 101):
            if number > 1:
                await asyncio.sleep(0.4)
            status, _, body = await self._request(
                "POST", f"{BASE}/event/guests_scroll_data",
                data={"cache_killer": ck.group(1), "data": json.dumps({"event_id": int(event_id), "gender": "alle", "page": number},
                                                                       separators=(",", ":"))},
                headers={"X-Requested-With": "XMLHttpRequest", "Referer": seite})
            try:
                elements = json.loads(body)["content"].get("elements") or []
            except (ValueError, KeyError, TypeError, AttributeError) as err:
                raise JoyclubError(f"Gästeliste (Web) Seite {number}: HTTP {status}") from err
            sig = str(hash("".join(elements)))
            if sig in seen:   # dieselbe Seite noch einmal: Ende
                break
            seen.add(sig)
            neu = 0
            for key, g in parser.guest_cards("".join(elements)):
                if key.startswith("p") and key in seen:
                    continue
                if key.startswith("x"):
                    key = f"x{number}:{key}"
                seen.add(key)
                out.append(g)
                neu += 1
            if not elements or not neu:
                break
        return out

    async def event_details_graph(self, card: parser.Card) -> parser.EventDetails:
        """Start, location and coordinates from the iCal file, the rest from the GraphQL interface (no event page)."""
        data = await self.graph("GetEventConsumerView", Q_EVENT, {"eventId": int(card.event_id), "ageRestriction": AGE})
        details = parser.EventDetails()
        try:
            status, _, ics = await self._request("GET", ICS.format(id=card.event_id))
        except JoyclubError:
            status, ics = 0, ""
        if status == 200 and "BEGIN:VEVENT" in ics:
            parser.parse_ics(ics, details)
        if parser.parse_consumer_view(data, details) is None:
            view = (data.get("eventViewer") or {}).get("getEventConsumerView") or {}
            raise JoyclubError(f"GetEventConsumerView: {view.get('__typename')} {str(view.get('message') or '')[:120]}".strip())
        if not details.description:
            details.description = details.ics_description
        details.extra["graph"] = True
        return details

    async def add_event_page(self, card: parser.Card, details: parser.EventDetails) -> None:
        """Read the event page as well (club profile link, for opening hours)."""
        details.extra["page_read"] = True
        parser.parse_event_page(await self._get_page(card.url or f"{BASE}/event/{card.event_id}.html"), details)

    # ------------------------------------------------------------ data
    async def registrations(self) -> list[parser.Card]:
        """All own events from "Dates & Events → registrations" (all pages)."""
        page = await self._get_page(REGISTRATIONS)
        cards = {c.event_id: c for c in parser.parse_registration_cards(page)}
        sp = parser.scroll_params(page)
        if sp:
            cache_killer, params = sp
            for number in range(2, MAX_PAGES + 1):
                data = dict(params, page=number)
                status, _, body = await self._request(
                    "POST",
                    SCROLL,
                    data={"cache_killer": cache_killer, "data": json.dumps(data, separators=(",", ":"))},
                    headers={"X-Requested-With": "XMLHttpRequest", "Referer": REGISTRATIONS},
                )
                try:
                    content = json.loads(body)["content"]
                except (ValueError, KeyError, TypeError) as err:
                    raise JoyclubError(f"scroll page {number}: HTTP {status}") from err
                for c in parser.parse_registration_cards("".join(content.get("elements") or [])):
                    cards.setdefault(c.event_id, c)
                if content.get("is_last_page"):
                    break
        return list(cards.values())

    async def event_details(self, card: parser.Card) -> parser.EventDetails:
        """Start, location and coordinates from the iCal file, description and status from the event page."""
        details = parser.EventDetails()
        page_error: JoyclubError | None = None
        try:
            page = await self._get_page(card.url or f"{BASE}/event/{card.event_id}.html")
        except JoyclubAuthError:
            raise
        except JoyclubError as err:  # the iCal file alone still gives title, start and a shortened text
            page, page_error = "", err
        try:
            status, _, ics = await self._request("GET", ICS.format(id=card.event_id))
        except JoyclubError:
            if page_error is not None:
                raise
            status, ics = 0, ""
        if status == 200 and "BEGIN:VEVENT" in ics:
            parser.parse_ics(ics, details)  # structured start/location/coordinates first
        elif page_error is not None:
            raise page_error
        if page:
            parser.parse_event_page(page, details)
        else:
            details.description = details.ics_description
        return details

    async def club_hours(self, url: str) -> dict[int, tuple[str, str]]:
        """Regular opening hours from a club profile."""
        return parser.opening_hours(await self._get_page(url))

    async def refresh_clubmail(self) -> dict | None:
        """Unread ClubMails (from the navigation of a light page)."""
        await self._get_page(BASE + "/my_joy/feed/friends/")
        return self.clubmail
