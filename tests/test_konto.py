"""0.7: Termine und Nachrichten je Konto (Push), Zusammenführen, poppen-Links, Einstellungen je Konto."""

from datetime import timedelta

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.swinger_companion import sync
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN, SUBENTRY_ACCOUNT
from custom_components.swinger_companion.data import decrypt, encrypt
from custom_components.swinger_companion.termine import Stand, Termin, termin_aus_push, zusammenfuehren

from .test_integration import _entry


def _base(platform="joyclub", uid="123", nick="TestNick", **kw):
    p = {"format": "swinger-companion", "v": 1, "platform": platform, "account": {"uid": uid, "nick": nick}}
    p.update(kw)
    return p


def _ev(eid, days=5, **kw):
    start = (dt_util.now() + timedelta(days=days)).replace(hour=20, minute=0, second=0, microsecond=0)
    d = {"id": eid, "title": f"Party {eid}", "start": start.isoformat(), "status": "registered", "location": "Club X"}
    d.update(kw)
    return d


async def _post(client, entry, payload):
    key = entry.data[CONF_KEY]
    r = await client.post(f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", json=encrypt(key, payload))
    assert r.status == 200
    return decrypt(key, await r.json())


async def _reconf(hass, entry, subentry_id):
    return await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_ACCOUNT), context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": subentry_id})


def _states(hass, ending):
    return [s for s in hass.states.async_all() if s.entity_id.endswith(ending)]


async def test_push_cal_msg(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry = await _entry(hass)
    client = await hass_client_no_auth()

    # unbekanntes Konto: wird angelegt, Skript soll erneut schicken
    ans = await _post(client, entry, _base(kind="cal", complete=True, events=[_ev("1735481")]))
    assert ans == {"ok": False, "retry": True}
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert [s.title for s in entry.subentries.values() if s.subentry_type == SUBENTRY_ACCOUNT] == ["TestNick@JOYclub"]

    ans = await _post(client, entry, _base(kind="cal", complete=True,
                                           events=[_ev("1735481", description="Event-Zeit: 21.00 Uhr bis 04.00 Uhr"), _ev("2", days=9)]))
    assert ans == {"ok": True, "count": 2}
    await hass.async_block_till_done()
    cal = [s for s in hass.states.async_all("calendar")]
    assert len(cal) == 1
    assert cal[0].attributes["message"].startswith("Party 1735481")
    assert cal[0].attributes["url"] == "https://www.joyclub.de/event/1735481.html"
    assert cal[0].attributes["end_source"] == "description"

    # unvollständig: ergänzt nur, löscht nichts
    ans = await _post(client, entry, _base(kind="cal", complete=False, events=[_ev("3", days=1)]))
    assert ans["count"] == 1
    await hass.async_block_till_done()
    cal = hass.states.get(cal[0].entity_id)
    assert cal.attributes["message"].startswith("Party 3")
    # vollständig ohne 3 und 2: nur noch 1735481
    await _post(client, entry, _base(kind="cal", complete=True, events=[_ev("1735481")]))
    await hass.async_block_till_done()
    assert hass.states.get(cal.entity_id).attributes["event_id"] == "1735481"

    # Nachrichten
    ans = await _post(client, entry, _base(kind="msg", counts={"nachrichten": 4, "chat": 2, "x": "kein Wert", "b": True}))
    assert ans == {"ok": True}
    await hass.async_block_till_done()
    msg = [s for s in hass.states.async_all("sensor") if s.entity_id.endswith(("nachrichten", "messages"))]
    assert msg and msg[0].state == "4"


async def test_poppen_cal(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry = await _entry(hass)
    client = await hass_client_no_auth()
    ev = _ev("777", url="https://www.poppen.de/events/club-x/party/777")
    ev["end"] = (dt_util.parse_datetime(ev["start"]) + timedelta(hours=8)).isoformat()
    pl = _base("poppen", "55", "PNick", kind="cal", complete=True, events=[ev])
    assert (await _post(client, entry, pl))["retry"]
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert (await _post(client, entry, pl))["count"] == 1
    await hass.async_block_till_done()
    cal = hass.states.async_all("calendar")[0]
    assert cal.attributes["event_id"] == "poppen:777" and cal.attributes["end_source"] == "platform"


def test_zusammenfuehren() -> None:
    now = dt_util.utcnow()

    def t(eid):
        return termin_aus_push("joyclub", _ev(eid), 6, None, False, {})

    assert zusammenfuehren([]) is None
    alt = Stand(now - timedelta(hours=2), True, {"1": t("1"), "2": t("2")})
    teil_vorher = Stand(now - timedelta(hours=3), False, {"9": t("9")})
    teil_nachher = Stand(now - timedelta(hours=1), False, {"3": t("3")})
    neu = Stand(now, True, {"1": t("1")})
    assert set(zusammenfuehren([alt, teil_vorher, teil_nachher])) == {"1", "2", "3"}
    assert set(zusammenfuehren([alt, teil_nachher, neu])) == {"1"}
    assert set(zusammenfuehren([teil_vorher, teil_nachher])) == {"9", "3"}


def test_termin_aus_push() -> None:
    assert termin_aus_push("joyclub", {"id": "1"}, 6, None, False, {}) is None
    assert termin_aus_push("joyclub", {"start": dt_util.now().isoformat()}, 6, None, False, {}) is None
    t = termin_aus_push("poppen", _ev("5", status="quatsch", lat="51.5", lon=""), 6, None, False, {})
    assert t.event_id == "poppen:5" and t.status == "registered" and t.latitude == 51.5 and t.longitude is None
    assert t.end - t.start == timedelta(hours=6) and t.end_source == "default"
    t = termin_aus_push("joyclub", _ev("6", location="Faro"), 6, None, False, {"party 6|faro": "03:00"})
    assert t.end_source in ("rule", "default")
    assert Termin.from_dict(t.as_dict()) == t


def test_poppen_links() -> None:
    url = "https://www.poppen.de/events/club-x/swinger-party/12345"
    assert sync.termin_url_in(f"Text\n\n{url}\nmehr") == url
    assert sync.CalendarSync._eid_of_url(url) == "poppen:12345"
    assert sync.termin_url_in("https://www.poppen.de/p/nick") == ""
    assert sync.CalendarSync._eid_of_url("https://www.joyclub.de/event/1735481.party.html") == "1735481"


async def test_reconfigure(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry = await _entry(hass)
    client = await hass_client_no_auth()
    for pf, uid, nick in (("poppen", "55", "PNick"), ("xhamster", "9", "XNick")):
        await _post(client, entry, _base(pf, uid, nick, kind="msg", counts={}))
        await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    subs = {s.data["platform"]: s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_ACCOUNT}

    res = await _reconf(hass, entry, subs["xhamster"].subentry_id)
    assert res["type"] == "abort" and res["reason"] == "nothing_to_configure"

    res = await _reconf(hass, entry, subs["poppen"].subentry_id)
    assert res["type"] == "form" and "mode" not in {str(k) for k in res["data_schema"].schema}
    res = await hass.config_entries.subentries.async_configure(res["flow_id"], {"sync": True})
    assert res["type"] == "form" and res["errors"] == {"target_calendar": "target_needed"}
    res = await hass.config_entries.subentries.async_configure(res["flow_id"], {"sync": True, "target_calendar": "calendar.ziel"})
    assert res["type"] == "abort" and res["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert entry.subentries[subs["poppen"].subentry_id].data["target_calendar"] == "calendar.ziel"


async def test_joy_pull_needs_cookie(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry = await _entry(hass)
    client = await hass_client_no_auth()
    await _post(client, entry, _base(kind="msg", counts={}))
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    sub = next(s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_ACCOUNT)
    res = await _reconf(hass, entry, sub.subentry_id)
    res = await hass.config_entries.subentries.async_configure(res["flow_id"], {"mode": "pull"})
    assert res["type"] == "form" and res["errors"].get("cookies") == "cookie_needed"
    res = await hass.config_entries.subentries.async_configure(res["flow_id"], {"mode": "push"})
    assert res["type"] == "abort"


async def test_fickliste_subentry(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.7: person device and the persons of the list belong to the fixed subentry "Fickliste"."""
    from homeassistant.helpers import device_registry as dr, entity_registry as er

    from .test_integration import _payload

    entry = await _entry(hass)
    client = await hass_client_no_auth()
    await _post(client, entry, _payload())
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    fl = [s for s in entry.subentries.values() if s.subentry_type == "fickliste"]
    assert len(fl) == 1 and fl[0].title == "Fickliste"
    devs = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    person = next(d for d in devs if d.model == "Person")
    for d in devs:
        assert d.config_subentry_id is not None, d.name
        assert (d.config_subentry_id == fl[0].subentry_id) == (d.model in ("Person", "Fickliste")), d.name
        # Fickliste-Personen und Konten hängen unter dem Gerät der Person (via_device_id statt via_device)
        assert (d.via_device_id == person.id) == (d.model != "Person"), d.name
    ents = er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
    assert all(e.config_subentry_id is not None for e in ents)
    # a reload keeps exactly one
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert len([s for s in entry.subentries.values() if s.subentry_type == "fickliste"]) == 1


async def test_import_joyclub(hass: HomeAssistant, hass_client_no_auth, hass_storage) -> None:
    """0.7: ha-joyclub moves to the matching account: login, options, shared data, entity IDs; others are skipped."""
    from unittest.mock import patch

    from homeassistant.helpers import entity_registry as er
    try:
        from pytest_homeassistant_custom_component.common import MockConfigEntry
    except ImportError:  # Test-Umgebung aus dem core-Repository
        from pytest_homeassistant.common import MockConfigEntry

    hass_storage["joyclub"] = {"version": 1, "minor_version": 1, "key": "joyclub",
                               "data": {"rules": {"party a|faro": "03:00"}, "created": {"calendar.ziel": {"1735481": {"uid": "x"}}},
                                        "decisions": {}, "asked": {}}}
    old = MockConfigEntry(domain="joyclub", unique_id="123", title="TestNick",
                          data={"ssoautoid": "geheim", "cookie_file": "", "flaresolverr": ""},
                          options={"sync": True, "target_calendar": "calendar.ziel", "default_hours": 7, "fremd": 1})
    old.add_to_hass(hass)
    other = MockConfigEntry(domain="joyclub", unique_id="999", title="Andere", data={"ssoautoid": "x"})
    other.add_to_hass(hass)
    reg = er.async_get(hass)
    reg.async_get_or_create("sensor", "joyclub", "123_clubmail", config_entry=old, suggested_object_id="joyclub_testnick_ungelesene_clubmails")
    reg.async_get_or_create("calendar", "joyclub", "123_events", config_entry=old, suggested_object_id="joyclub_testnick_termine")

    entry = await _entry(hass)
    client = await hass_client_no_auth()
    await _post(client, entry, _base(kind="msg", counts={}))
    await hass.async_block_till_done()

    with patch("custom_components.swinger_companion.konto.Konto.async_pull_start"):
        res = await hass.services.async_call(DOMAIN, "import_joyclub", {}, blocking=True, return_response=True)
        assert res["angewendet"] is False
        by = {k["uid"]: k for k in res["konten"]}
        assert by["123"]["status"] == "bereit" and by["123"]["login"] and by["123"]["zielkalender"] == "calendar.ziel"
        assert "geheim" not in str(res)
        assert by["999"]["ziel"] is None
        assert {p["alt"] for p in by["123"]["entitaeten"]} == {"sensor.joyclub_testnick_ungelesene_clubmails", "calendar.joyclub_testnick_termine"}
        assert all(p["neu"] for p in by["123"]["entitaeten"])
        assert res["gemeinsam"] == {"endzeiten": 1, "termine_je_kalender": {"calendar.ziel": 1}, "antworten": 0}

        res = await hass.services.async_call(DOMAIN, "import_joyclub", {"apply": True}, blocking=True, return_response=True)
        await hass.async_block_till_done()
    assert {k["uid"]: k["status"] for k in res["konten"]}["123"] == "übernommen"
    assert hass.config_entries.async_get_entry(old.entry_id).disabled_by is not None
    assert hass.config_entries.async_get_entry(other.entry_id).disabled_by is None
    entry = hass.config_entries.async_get_entry(entry.entry_id)
    sub = next(s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_ACCOUNT)
    assert sub.data["mode"] == "pull" and sub.data["ssoautoid"] == "geheim" and sub.data["target_calendar"] == "calendar.ziel"
    assert sub.data["default_hours"] == 7 and "fremd" not in sub.data
    e = reg.async_get("sensor.joyclub_testnick_ungelesene_clubmails")
    assert e is not None and e.platform == DOMAIN
    assert reg.async_get("calendar.joyclub_testnick_termine").platform == DOMAIN
    sync = hass.data[DOMAIN]["sync"]
    assert sync.rules["party a|faro"] == "03:00" and "1735481" in sync.created["calendar.ziel"]


async def test_gedaechtnis(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.7: shared memory: newer wins, deltas by seq, own changes are not echoed, readable SQLite."""
    import os
    import sqlite3

    path = hass.config.path("swinger_companion", "gedaechtnis.db")
    for f in (path, path + "-wal", path + "-shm"):
        if os.path.exists(f):
            os.remove(f)
    entry = await _entry(hass)
    client = await hass_client_no_auth()
    mem = lambda since, ch: _base(kind="mem", since=since, changes=ch)  # noqa: E731
    a = await _post(client, entry, mem(0, [{"s": "fick", "id": "j:1", "t": 100, "data": {"id": "j:1", "status": "want"}},
                                         {"s": "meta", "id": "x", "t": 5, "data": {"k": "x"}},
                                         {"s": "boese", "id": "y", "t": 1, "data": {}}]))
    assert a["ok"] and a["angenommen"] == 2 and a["items"] == [] and a["seq"] == 2
    # another browser: gets both, sends an older and a newer state
    b = await _post(client, entry, mem(0, [{"s": "fick", "id": "j:1", "t": 50, "data": {"id": "j:1", "status": "old"}}]))
    assert b["angenommen"] == 0 and {i["id"] for i in b["items"]} == {"x"}  # j:1 was sent by it: not echoed
    c = await _post(client, entry, mem(0, []))
    assert [i["data"]["status"] for i in c["items"] if i["id"] == "j:1"] == ["want"]
    d = await _post(client, entry, mem(c["seq"], [{"s": "fick", "id": "j:1", "t": 200, "data": {"id": "j:1", "status": "done"}}]))
    assert d["angenommen"] == 1 and d["items"] == []
    e = await _post(client, entry, mem(a["seq"], []))
    assert [(i["id"], i["data"]["status"]) for i in e["items"]] == [("j:1", "done")]
    rows = await hass.async_add_executor_job(lambda: sqlite3.connect(path).execute("select ablage, id, daten from eintrag order by ablage").fetchall())
    assert rows[0][0] == "fick" and '"status":"done"' in rows[0][2]
    await hass.async_add_executor_job(hass.data["swinger_companion"]["gedaechtnis"].schliessen)
    for f in (path, path + "-wal", path + "-shm"):
        if os.path.exists(f):
            os.remove(f)
