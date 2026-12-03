"""0.8.0: JOYclub per GraphQL (apiv2), HTML only as counted fallback."""

import json
from datetime import date, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.swinger_companion.joy import parser
from custom_components.swinger_companion.joy.api import GRAPH, JoyclubAuthError, JoyclubClient, JoyclubError
from custom_components.swinger_companion.konto import Diagnose, EventsCoordinator, Konto

# Invented example answers in the shape of the interface
EVENTS = {"eventAttendeeAdministration": {"getProfileEvents": {"__typename": "ProfileEventList", "list": [
    {"eventId": 11, "title": "Party Eins", "startDate": "2026-12-12T21:00:00+01:00",
     "location": {"__typename": "EventLocationRegistered", "name": "Club Beispiel", "city": "Musterstadt"},
     "isBookmarked": False, "onGuestlist": True, "onWaitinglist": False},
    {"eventId": 12, "title": "Party Zwei", "startDate": "2026-12-19T20:00:00",
     "location": {"__typename": "EventLocationAlternative", "city": "Beispielhausen"},
     "isBookmarked": False, "onGuestlist": False, "onWaitinglist": True},
    {"eventId": 13, "title": "Gemerkt", "startDate": "2026-12-20T20:00:00Z", "location": {},
     "isBookmarked": True, "onGuestlist": False, "onWaitinglist": False},
    {"eventId": 14, "title": "Weder noch", "startDate": "2026-12-21T20:00:00Z", "location": {},
     "isBookmarked": False, "onGuestlist": False, "onWaitinglist": False},
]}}}
VIEW = {"eventViewer": {"getEventConsumerView": {
    "__typename": "EventConsumerView", "eventId": 11, "title": "Party Eins", "description": "Einlass 21 Uhr<br>Ende 04:00 Uhr",
    "startDate": "2026-12-12T21:00:00+01:00", "registrationStatus": "REGISTERED",
    "location": {"__typename": "EventLocationRegistered", "name": "Club Beispiel", "street": "Musterweg 1",
                 "city": "Musterstadt", "zipCode": "12345"}}}}


def test_parse_graph_start() -> None:
    assert parser.parse_graph_start("2026-12-12T21:00:00+01:00").hour == 21
    assert parser.parse_graph_start("2026-12-12T20:00:00Z").hour == 21  # Berlin in winter
    naive = parser.parse_graph_start("2026-12-12T21:00:00")
    assert naive.hour == 21 and naive.tzinfo == parser.TZ
    assert parser.parse_graph_start(1765569600) == parser.parse_graph_start(1765569600000)
    assert parser.parse_graph_start("") is None and parser.parse_graph_start("morgen") is None and parser.parse_graph_start(None) is None


def test_parse_profile_events() -> None:
    cards = parser.parse_profile_events(EVENTS)
    assert [(c.event_id, c.status, c.city, c.day) for c in cards] == [
        ("11", parser.STATUS_REGISTERED, "Musterstadt", date(2026, 12, 12)),
        ("12", parser.STATUS_WAITLIST, "Beispielhausen", date(2026, 12, 19)),
        ("13", parser.STATUS_BOOKMARKED, "", date(2026, 12, 20)),
    ]
    assert cards[0].url == "https://www.joyclub.de/event/11.html"
    assert parser.parse_profile_events({"eventAttendeeAdministration": {"getProfileEvents": {"__typename": "Error"}}}) is None


def test_parse_consumer_view_fills_gaps() -> None:
    d = parser.EventDetails(title="Aus ICS", latitude=50.0, longitude=6.0)
    assert parser.parse_consumer_view(VIEW, d) is d
    assert d.title == "Aus ICS"  # the iCal file comes first, as with the event page
    assert d.address == "Club Beispiel, Musterweg 1, 12345 Musterstadt"
    assert d.description == "Einlass 21 Uhr Ende 04:00 Uhr"
    assert d.start == datetime(2026, 12, 12, 21, tzinfo=parser.TZ)
    assert d.extra["graph_status"] == "REGISTERED"
    assert parser.parse_consumer_view({"eventViewer": {"getEventConsumerView": {"__typename": "NotFound"}}}) is None


def _client(responses) -> JoyclubClient:
    c = JoyclubClient.__new__(JoyclubClient)
    c._lock = __import__("asyncio").Lock()
    c._token = None
    c.user_id = "4711"
    c.login = AsyncMock()
    c._request = AsyncMock(side_effect=responses)
    return c


async def test_graph_token_and_retry_with_new_token() -> None:
    c = _client([
        (200, "", json.dumps({"status_code": 200, "content": {"access_token": "t1"}})),
        (401, "", "{}"),
        (200, "", json.dumps({"access_token": "t2"})),
        (200, "", json.dumps({"data": EVENTS})),
    ])
    cards = await c.registrations_graph()
    assert [x.event_id for x in cards] == ["11", "12", "13"]
    calls = c._request.call_args_list
    assert calls[1].args[:2] == ("POST", GRAPH) and calls[1].kwargs["headers"]["Authorization"] == "Bearer t1"
    assert calls[1].kwargs["headers"]["X-Requested-With"] == "XMLHttpRequest"
    body = json.loads(calls[3].kwargs["data"])
    assert calls[3].kwargs["headers"]["Authorization"] == "Bearer t2"
    assert body["variables"] == {"userId": 4711, "ageRestriction": "FSK18", "timezone": "Europe/Berlin"}
    # token kept for the next call
    c._request.side_effect = [(200, "", json.dumps({"data": EVENTS}))]
    await c.registrations_graph()


async def test_graph_logs_in_again_for_a_token_and_reports_errors() -> None:
    c = _client([
        (302, "", "<html>"),
        (200, "", json.dumps({"access_token": "t"})),
        (200, "", json.dumps({"errors": [{"message": "Cannot query field x"}], "data": None})),
    ])
    with pytest.raises(JoyclubError, match="Cannot query field x"):
        await c.registrations_graph()
    c.login.assert_awaited_once()
    c = _client([(403, "", "nope"), (403, "", "nope")])
    with pytest.raises(JoyclubError, match="no access token"):
        await c._api_token()


async def test_event_details_graph_with_ics() -> None:
    ics = "BEGIN:VEVENT\r\nSUMMARY:Party Eins\r\nGEO:50.1;6.1\r\nDTSTART;TZID=Europe/Berlin:20261212T210000\r\nDESCRIPTION:kurz\r\nEND:VEVENT"
    c = _client([(200, "", json.dumps({"access_token": "t"})), (200, "", json.dumps({"data": VIEW})), (200, "", ics)])
    d = await c.event_details_graph(parser.Card("11"))
    assert (d.latitude, d.longitude) == (50.1, 6.1) and d.ics_description == "kurz"
    assert d.description.startswith("Einlass") and d.extra["graph"] is True
    assert d.address == "Club Beispiel, Musterweg 1, 12345 Musterstadt"  # LOCATION missing in the iCal file


def _coordinator(hass: HomeAssistant, client) -> EventsCoordinator:
    k = Konto.__new__(Konto)
    k.hass, k.title, k.client, k.zaehler, k.options = hass, "Test@JOYclub", client, {}, {}
    k.diag_pull = Diagnose.from_dict(None)
    k._regeln = lambda: {}
    co = EventsCoordinator.__new__(EventsCoordinator)
    co.konto = k
    return co


def _cards(*pairs):
    return [parser.Card(eid, status=st) for eid, st in pairs]


async def test_list_compared_and_counted(hass: HomeAssistant) -> None:
    client = SimpleNamespace(registrations_graph=AsyncMock(return_value=_cards(("1", "registered"))),
                             registrations=AsyncMock(return_value=_cards(("1", "registered"))))
    co = _coordinator(hass, client)
    assert [c.event_id for c in await co._registrations()] == ["1"]
    # no status in the HTML list: not a difference
    client.registrations.return_value = _cards(("1", ""))
    await co._registrations()
    client.registrations.return_value = _cards(("1", "registered"))
    # cancelled on the website, still on the guest list per GraphQL: HTML wins, counted
    client.registrations_graph.return_value = _cards(("1", "registered"), ("2", "registered"))
    assert [c.event_id for c in await co._registrations()] == ["1"]
    client.registrations_graph.side_effect = JoyclubError("x")
    await co._registrations()
    client.registrations_graph.side_effect = None
    client.registrations.side_effect = JoyclubError("HTML kaputt")
    assert [c.event_id for c in await co._registrations()] == ["1", "2"]
    assert co.konto.zaehler_summe() == {"liste_graph": 4, "liste_gleich": 2, "liste_abweichung": 1,
                                        "liste_graph_fehler": 1, "liste_html_fehler": 1}
    client.registrations_graph.side_effect = JoyclubError("x")
    with pytest.raises(JoyclubError, match="HTML kaputt"):
        await co._registrations()
    client.registrations_graph.side_effect = JoyclubAuthError("abgelaufen")
    with pytest.raises(JoyclubAuthError):
        await co._registrations()


async def test_details_fallback_and_club_page(hass: HomeAssistant) -> None:
    start = datetime(2026, 12, 12, 21, tzinfo=parser.TZ)
    page = parser.EventDetails(title="von der Seite")
    client = SimpleNamespace(event_details_graph=AsyncMock(side_effect=JoyclubError("x")),
                             event_details=AsyncMock(return_value=page), add_event_page=AsyncMock())
    co = _coordinator(hass, client)
    assert await co._details(parser.Card("1")) is page
    # GraphQL: the end is in the description, no event page needed
    d = parser.EventDetails(start=start, description="21.00 Uhr bis 04.00 Uhr", extra={"graph": True})
    client.event_details_graph.side_effect, client.event_details_graph.return_value = None, d
    assert await co._details(parser.Card("1")) is d
    await co._club_page_if_needed(parser.Card("1"), d)
    client.add_event_page.assert_not_awaited()
    # no end known: the event page is read for the club's opening hours
    d2 = parser.EventDetails(start=start, description="Party", extra={"graph": True})
    await co._club_page_if_needed(parser.Card("2"), d2)
    client.add_event_page.assert_awaited_once()
    assert co.konto.zaehler_summe() == {"details_rueckfall": 1, "details_graph": 1, "club_seite": 1}


def test_counters_keep_30_days(hass: HomeAssistant) -> None:
    k = Konto.__new__(Konto)
    k.zaehler = {f"2026-10-{d:02d}": {"liste_graph": 1} for d in range(1, 32)}
    k.zaehle("details_graph")
    assert len(k.zaehler) == 30 and "2026-10-01" not in k.zaehler and "2026-10-02" not in k.zaehler
