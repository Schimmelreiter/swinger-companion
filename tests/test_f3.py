"""0.20: Fickliste Format 3 (docs/FORMAT3.md) im Abgleich."""

import re
import time
import pytest

from homeassistant.core import HomeAssistant

from custom_components.swinger_companion import f3
from custom_components.swinger_companion.app_sync import SyncHub, f3_view

from .test_app_sync import API, _setup

NOW = int(time.time() * 1000)


def _put(hub: SyncHub, pid: str, *changes):
    return hub.put(pid, [{"unit": u, "ts": ts, **({"deleted": True} if v is DEL else {"value": v})} for u, v, ts in changes], "test")


DEL = object()


def test_parse_and_check() -> None:
    assert f3.parse("f3/eintrag/i:w/p:a/status") == ("eintrag", "i:w/p:a", "status")
    assert f3.parse("f3/konto/joyclub:123/medium/joyclub-9/personen") == ("konto", "joyclub:123", "medium/joyclub-9/personen")
    assert f3.parse("f3/bezug/p:a|p:b/art") == ("bezug", "p:a|p:b", "art")
    assert f3.parse("f3/person/x:1") is None and f3.parse("f3/konto/joyclub:1/quatsch") is None
    assert f3.check("f3/eintrag/i:w/p:a/status", "done") == "done"
    for unit, bad in (("f3/eintrag/i:w/p:a/status", "gef"), ("f3/bezug/p:a|p:b/art", "paar"),
                      ("f3/eintrag/i:w/p:a/medien/joyclub:1", "manche"), ("f3/konto/joyclub:1/url", "http://x"),
                      ("f3/konto/joyclub:1/medium/k1/personen", ["joyclub:1"])):
        try:
            f3.check(unit, bad)
            raise AssertionError(unit)
        except f3.F3Error:
            pass
    assert f3.check("f3/konto/joyclub:1/medium/k1/personen", ["p:a", "i:w", "p:a"]) == ["p:a", "i:w"]
    assert f3.check("f3/konto/joyclub:1/medium/k1/personen", []) == [], "zeigt niemanden"


def test_hub_view_shared_and_timestamps() -> None:
    hub = SyncHub(None)
    r = _put(hub, "entryW",
             ("f3/person/p:a", True, NOW - 5000), ("f3/person/p:b", True, NOW - 5000),
             ("f3/konto/joyclub:11", True, NOW - 5000), ("f3/konto/joyclub:11/nick", "AnnaUndBernd", NOW - 5000),
             ("f3/konto/joyclub:11/typ", "Paar", NOW - 5000),
             ("f3/konto/joyclub:11/person/p:a", True, NOW - 5000), ("f3/konto/joyclub:11/person/p:b", True, NOW - 4000),
             ("f3/konto/joyclub:11/medium/joyclub-1", {"art": "bild", "src": "https://x/1.jpg", "at": 1}, NOW - 4000),
             ("f3/konto/joyclub:11/medium/joyclub-1/personen", ["p:b"], NOW - 3000),
             ("f3/eintrag/i:w/p:a", True, NOW - 5000), ("f3/eintrag/i:w/p:a/status", "done", NOW - 2000),
             ("f3/eintrag/i:w/p:a/medien/joyclub:11", "person", NOW - 2000),
             ("f3/eintrag/i:w/p:a/verlauf/1000", "angelegt", NOW - 2000),
             ("f3/treffen/t:1", True, NOW - 1000), ("f3/treffen/t:1/ich", "i:w", NOW - 1000),
             ("f3/treffen/t:1/person/p:a", True, NOW - 1000), ("f3/treffen/t:1/konto", "joyclub:11", NOW - 1000),
             ("f3/bezug/p:a|p:b", True, NOW - 1000), ("f3/bezug/p:a|p:b/art", "stamm", NOW - 1000))
    assert all(x["accepted"] for x in r), [x for x in r if not x["accepted"]]
    assert "_f3" in hub.persons and "entryW" not in hub.persons, "gemeinsamer Bereich, nicht je Person"
    v = f3_view(hub)
    k = v["konto"]["joyclub:11"]
    assert sorted(k["personen"]) == ["p:a", "p:b"] and k["typ"] == "Paar"
    assert k["medien"][0] == {"k": "joyclub-1", "art": "bild", "src": "https://x/1.jpg", "at": 1, "personen": ["p:b"]}
    _put(hub, "entryW", ("f3/konto/joyclub:11/medium/joyclub-2", {"art": "bild", "src": "https://x/2.jpg"}, NOW - 4000),
         ("f3/konto/joyclub:11/medium/joyclub-2/personen", [], NOW - 3000))
    m2 = next(m for m in f3_view(hub)["konto"]["joyclub:11"]["medien"] if m["k"] == "joyclub-2")
    assert m2["personen"] == [], "„zeigt niemanden“ bleibt von „nicht angegeben“ unterscheidbar"
    k = f3_view(hub)["konto"]["joyclub:11"]
    assert k["medien"][0]["k"] == "joyclub-1"
    assert k["_ts"]["person/p:b"] == NOW - 4000 and k["_ts"]["medium/joyclub-1/personen"] == NOW - 3000
    e = v["eintrag"]["i:w/p:a"]
    assert e["status"] == "done" and e["medien"] == {"joyclub:11": "person"} and e["_ts"]["status"] == NOW - 2000
    assert e["verlauf"] == [{"at": 1000, "was": "angelegt"}]
    assert v["treffen"]["t:1"]["personen"] == ["p:a"] and v["bezug"]["p:a|p:b"]["art"] == "stamm"
    # jüngerer Stand gewinnt je Element, älterer wird abgelehnt
    r = _put(hub, "entryS", ("f3/eintrag/i:w/p:a/status", "want", NOW - 2500), ("f3/eintrag/i:w/p:a/status", "never", NOW - 100))
    assert [x["accepted"] for x in r] == [False, True]
    # Löschen eines Datensatzes: weg aus der Sicht, ältere Feldänderungen werden abgelehnt
    _put(hub, "entryS", ("f3/bezug/p:a|p:b", DEL, NOW - 50))
    assert "p:a|p:b" not in f3_view(hub)["bezug"]
    r = _put(hub, "entryW", ("f3/bezug/p:a|p:b/text", "x", NOW - 60))
    assert r[0]["accepted"] is False and r[0]["error"] == "Eintrag gelöscht"
    # unbekannte Einheit
    r = _put(hub, "entryW", ("f3/person/p:a/alias", "x", NOW), ("f3/irgendwas/1", True, NOW))
    assert [x["accepted"] for x in r] == [False, False]
    # since: Format 3 kommt für jede eigene Person mit
    items, _seq, _more = hub.since(0, {"entryS"}, ("f3/",))
    assert any(i["unit"] == "f3/konto/joyclub:11" for i in items)


async def test_api(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": entry.entry_id, "now": NOW, "changes": [
        {"unit": "f3/person/p:a", "ts": NOW - 10, "value": True},
        {"unit": "f3/eintrag/i:w/p:a", "ts": NOW - 10, "value": True},
        {"unit": "f3/eintrag/i:w/p:a/status", "ts": NOW - 10, "value": "want"}]})
    assert all(x["accepted"] for x in (await r.json())["results"])
    d = await (await client.get(f"{API}/f3", headers=auth)).json()
    assert d["format"] == 3 and d["eintrag"]["i:w/p:a"]["status"] == "want" and "p:a" in d["person"]
    assert (await client.get(f"{API}/f3")).status == 401
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert "f3_v1" in info["capabilities"]
    # 0.22.2: Webhook-Adresse des Userscripts für JOY+ (nur gekoppelt)
    assert "skript_adresse_v1" in info["capabilities"]
    assert (await client.get(f"{API}/skript_adresse")).status == 401
    r = await client.get(f"{API}/skript_adresse", headers=auth)
    assert r.headers.get("Cache-Control") == "no-store"
    alle = (await r.json())["adressen"]
    assert [x["person_id"] for x in alle] == [entry.entry_id]
    assert re.fullmatch(r"https?://[^#\s]+/api/webhook/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{43}", alle[0]["adresse"]), "Form wie im Skript"
    assert alle[0]["adresse"].endswith("#" + entry.data["key"])
    eine = await (await client.get(f"{API}/skript_adresse", headers=auth, params={"person_id": entry.entry_id})).json()
    assert eine["adresse"] == alle[0]["adresse"] and eine["person_label"] == entry.title
    assert (await client.get(f"{API}/skript_adresse", headers=auth, params={"person_id": "weg"})).status == 422


def test_manual_media_on_person() -> None:
    hub = SyncHub(None)
    r = _put(hub, "e", ("f3/person/p:a", True, NOW - 10),
             ("f3/person/p:a/medium/local-ab12", {"art": "bild", "src": ""}, NOW - 10),
             ("f3/person/p:a/medium/local-ab13/personen", [], NOW - 10))
    assert all(x["accepted"] for x in r)
    m = {x["k"]: x for x in f3_view(hub)["person"]["p:a"]["medien"]}
    assert m["local-ab12"]["art"] == "bild" and m["local-ab13"]["personen"] == []


def test_medium_fingerprints() -> None:
    v = f3.check("f3/konto/joyclub:1/medium/joyclub-5", {"art": "bild", "src": "", "sha": "a" * 64, "dhash": "0f" * 8, "px": 1200, "x": 1})
    assert v == {"art": "bild", "src": "", "sha": "a" * 64, "dhash": "0f" * 8, "px": 1200}
    assert "dhash" not in f3.check("f3/konto/joyclub:1/medium/joyclub-5", {"art": "bild", "dhash": "zz"})


async def test_import_service(hass: HomeAssistant, hass_client_no_auth, tmp_path) -> None:
    import json as _json

    from custom_components.swinger_companion.app_sync import sync_of
    from custom_components.swinger_companion.const import DOMAIN

    entry, _auth = await _setup(hass)
    f = __import__("pathlib").Path(hass.config.path("f3-test.json"))
    f.write_text(_json.dumps({"changes": [
        {"unit": "f3/person/p:a", "ts": NOW - 10, "value": True},
        {"unit": "f3/person/p:a/ich", "ts": NOW - 10, "value": "i:w"},
        {"unit": "f3/eintrag/i:w/p:a", "ts": NOW - 10, "value": True},
        {"unit": "f3/eintrag/i:w/p:a/status", "ts": NOW - 10, "value": "gef"},
        {"unit": "cfg/general/x", "ts": NOW, "value": 1}]}), "utf-8")
    dry = await hass.services.async_call(DOMAIN, "f3_import", {"file": "f3-test.json", "dry_run": True}, blocking=True, return_response=True)
    assert dry["changes"] == 4 and dry["accepted"] == 3 and dry["rejected"] == 1 and dry["dry_run"]
    assert "f3/person/p:a" not in (sync_of(hass).persons.get("_f3") or {})
    res = await hass.services.async_call(DOMAIN, "f3_import", {"file": "f3-test.json"}, blocking=True, return_response=True)
    assert res["accepted"] == 3 and res["errors"][0]["unit"] == "f3/eintrag/i:w/p:a/status"
    assert f3_view(sync_of(hass))["person"]["p:a"]["ich"] == "i:w"
    f.unlink()


def test_scan_fig_einstufung() -> None:
    """0.24: Scan-Zeiten je eigener Person und Plattform, Größe/Gewicht am Konto, Einstufung je eigener Person."""
    assert f3.check("f3/ich/i:w/scan/joyclub", {"beginn": 5, "ende": 9, "von": "Browser", "x": 1}) == {"beginn": 5, "ende": 9, "von": "Browser"}
    assert f3.check("f3/ich/i:w/scan/poppen", {"beginn": 5}) == {"beginn": 5}
    assert f3.check("f3/ich/i:w/scan/poppen", {"beginn": 5, "ende": 6, "stat": {"ignoriert": 3, "vermessen": 2, "inaktiv": True, "x": 1}}) == {
        "beginn": 5, "ende": 6, "stat": {"ignoriert": 3, "whitelist": 0, "vermessen": 2, "inaktiv": True}}
    for bad_stat in ({"ignoriert": -1}, {"whitelist": True}, {"vermessen": "2"}, []):
        with pytest.raises(f3.F3Error):
            f3.check("f3/ich/i:w/scan/poppen", {"beginn": 5, "stat": bad_stat})
    assert f3.check("f3/konto/joyclub:1/fig", {"at": 1, "p": [{"h": 170, "w": 95.25, "g": "w"}, {}], "kb": "Mollig"}) == \
        {"at": 1, "p": [{"h": 170.0, "w": 95.2, "g": "w"}, {}], "kb": "Mollig"}
    assert f3.check("f3/konto/poppen:1/fig", {"at": 1, "p": [{"h": 170, "w": 90, "wmax": 99}]}) == {"at": 1, "p": [{"h": 170.0, "w": 90.0, "wmax": 99.0}]}
    assert f3.check("f3/ich/i:w/moppel/joyclub:1", {"s": 3, "bmi": 46.04, "at": 2}) == {"s": 3, "bmi": 46.0, "at": 2}
    for unit, bad in (("f3/ich/i:w/scan/joyclub", {"ende": 1}), ("f3/ich/i:w/scan/JOY", {"beginn": 1}),
                      ("f3/konto/joyclub:1/fig", {"at": 1, "p": [{"h": 20}]}), ("f3/konto/joyclub:1/fig", {"p": []}),
                      ("f3/ich/i:w/moppel/joyclub:1", {"s": 4, "at": 1}), ("f3/ich/i:w/moppel/joyclub:1", {"s": True, "at": 1})):
        try:
            f3.check(unit, bad)
            raise AssertionError((unit, bad))
        except f3.F3Error:
            pass
    hub = SyncHub(None)
    r = _put(hub, "entryW",
             ("f3/ich/i:w", True, NOW - 5000), ("f3/ich/i:w/scan/joyclub", {"beginn": NOW - 4000, "ende": NOW - 3000}, NOW - 3000),
             ("f3/ich/i:w/moppel/joyclub:7", {"s": 2, "bmi": 41.0, "at": NOW - 3000}, NOW - 3000),
             ("f3/konto/joyclub:7", True, NOW - 5000), ("f3/konto/joyclub:7/fig", {"at": NOW - 3000, "p": [{"h": 165, "w": 112}]}, NOW - 3000))
    assert all(x["accepted"] for x in r), r
    v = f3_view(hub)
    assert v["ich"]["i:w"]["scan"]["joyclub"]["ende"] == NOW - 3000
    assert v["ich"]["i:w"]["moppel"]["joyclub:7"]["s"] == 2
    assert v["konto"]["joyclub:7"]["fig"]["p"][0]["w"] == 112.0
