"""0.25.1: Partylisten der eigenen Konten für „Partys synchronisieren“ im Skript."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from custom_components.swinger_companion import partylisten
from custom_components.swinger_companion.termine import Stand, Termin


def _t(eid, status, tage, titel="Party"):
    start = datetime(2026, 12, 20, 21, 0, tzinfo=timezone.utc) + timedelta(days=tage)
    return Termin(event_id=eid, url=f"https://www.joyclub.de/event/{eid}.x.html", status=status, title=titel,
                  start=start, end=start + timedelta(hours=6), end_source="rule", location="Club", city="Stadt")


def _konto(platform, nick, termine, complete=True, push=True):
    at = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    stand = Stand(at, complete, {t.event_id: t for t in termine}) if push else None
    return SimpleNamespace(platform=platform, title=f"{nick}@JOYclub", options={"uid": "1", "nick": nick}, push=stand, pull=None,
                           data={t.event_id: t for t in termine} if push else None, last_update_success=complete)


def test_partylisten_je_konto_mit_status_und_stand():
    konten = [
        _konto("joyclub", "Eins", [_t("2", "bookmarked", 3), _t("1", "registered", 1), _t("3", "waitlist", 2)]),
        _konto("poppen", "Anderswo", [_t("9", "registered", 1)]),
        _konto("joyclub", "Leer", [], complete=False, push=False),
    ]
    out = partylisten(konten, "joyclub")
    assert [k["nick"] for k in out] == ["Eins", "Leer"]
    eins = out[0]
    assert [e["id"] for e in eins["events"]] == ["1", "3", "2"], "nach Beginn sortiert"
    assert [e["status"] for e in eins["events"]] == ["Angemeldet", "Angemeldet", "Vorgemerkt"], "Warteliste zählt als angemeldet"
    assert eins["complete"] is True
    assert eins["at"] == int(datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
    assert eins["events"][0]["date"].startswith("21.12.2026") or eins["events"][0]["date"].startswith("22.12.2026")
    assert eins["events"][0]["location"] == "Club"
    assert out[1] == {"uid": "1", "nick": "Leer", "title": "Leer@JOYclub", "at": 0, "complete": False, "events": []}
