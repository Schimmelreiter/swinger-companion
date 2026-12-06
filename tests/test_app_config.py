"""0.10.0: Einstellungen je Person für JOY+ (config_v1) und Prüfdatensätze (awo_check_v1)."""

import copy
import json
import time
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.swinger_companion import app_config as ac
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN
from custom_components.swinger_companion.data import decrypt, encrypt

from .test_integration import _entry, _payload

# Werkswerte, wie das Userscript sie liefert (SC.Regeln.load() und die JOYclub-Gruppen)
FIX = json.loads((Path(__file__).parent / "cfg_fixture.json").read_text())


def test_general_view_defaults() -> None:
    v = ac.general_view(FIX["general"])
    assert v["shared_limits"] is True
    assert v["m"]["s"] == [29, 48] and v["m"]["ignore_from"] == 50 and v["m"]["visual"] is True
    assert v["m"]["names"] == ["Jungspund", "Mann", "Opa"] and v["m"]["plural"] == ["Jungspunde", "Männer", "Opas"]
    assert v["p"]["s"] == {"f": [29, 48], "m": [29, 48]} and v["p"]["coupleMode"] == "any"
    assert v["p"]["sd"] == {"on": True, "gap": 18}
    assert v["m"]["src"]["Suche"] == [29, 48, 50] and v["p"]["src"]["Party"] == {"f": [29, 48, 50], "m": [29, 48, 50]}
    assert v["m"]["types"] == []  # ohne JOYclub-Satz keine Typen
    assert ac.general_view(FIX["general"], FIX["joyclub"])["m"]["types"][:2] == ["Mann", "Transmann"]
    assert v["awo"] == {"quota": {"m": [33, 66, 95], "f": [95, 95, 95], "p": [90, 90, 90]}, "weight": {"m": 67, "f": 0, "p": 33}}


def test_joyclub_view_uses_global_names_and_awo() -> None:
    v = ac.joyclub_view(FIX["joyclub"], FIX["general"])
    assert v["shared_limits"] is False
    assert v["m"]["s"] == [29, 49] and v["m"]["visual"] is False
    assert v["p"]["s"] == {"f": [39, 59], "m": [39, 59]} and v["p"]["coupleMode"] == "both"
    assert v["m"]["names"] == ["Jungspund", "Mann", "Opa"]  # immer global
    assert v["m"]["src"]["Suche"] == [29, 49, 100] and v["p"]["src"]["Likes"] == {"f": [39, 59, 60], "m": [39, 59, 60]}
    assert v["f"]["types"] == ["Frau"]
    assert v["awo"]["weight"] == {"m": 67, "f": 0, "p": 33}


def test_apply_general_only_changed_fields() -> None:
    g = FIX["general"]
    view = ac.general_view(g)
    assert ac.apply_general(g, view) == g  # unverändert zurück = keine Änderung
    new = copy.deepcopy(view)
    new["m"]["s"] = [31, 50]
    new["p"]["coupleMode"] = "both"
    new["f"]["names"] = ["Mädel", "Frau", "Oma"]
    new["awo"]["weight"] = {"m": 50, "f": 10, "p": 40}
    s = ac.apply_general(g, new)
    assert s["groups"]["m"]["src"]["global"] == [31, 50, 50]
    assert s["groups"]["p"]["coupleMode"] == "all"
    assert s["groups"]["w"]["labels"][:3] == ["Mädel", "junge Frauen", "Frau"]
    assert s["awo"]["weight"] == [50, 10, 40]
    # Frau und Mann verschieden → getrennt einstellen
    new2 = copy.deepcopy(view)
    new2["p"]["s"] = {"f": [30, 50], "m": [35, 55]}
    s2 = ac.apply_general(g, new2)
    assert s2["groups"]["p"]["separate"] is True
    assert s2["groups"]["p"]["srcW"]["global"] == [30, 50, 50] and s2["groups"]["p"]["srcM"]["global"] == [35, 55, 50]
    with pytest.raises(ac.ConfigError):
        ac.apply_general(g, {"m": {"s": ["x", 3]}})


def test_apply_joyclub_rows_and_global_parts() -> None:
    view = ac.joyclub_view(FIX["joyclub"], FIX["general"])
    new = copy.deepcopy(view)
    new["m"]["s"] = [30, 52]
    new["m"]["names"] = ["Bubi", "Mann", "Opa"]
    j, g = ac.apply_joyclub(FIX["joyclub"], FIX["general"], new)
    assert j["GROUPS"]["m"]["src"]["Party"] == [30, 52, 50]
    assert j["GROUPS"]["m"]["src"]["Likes"] == [29, 49, 50]  # ohne gemeinsame Grenzen nur die Zeile Partygäste
    assert g["groups"]["m"]["labels"][0] == "Bubi" and j["GROUPS"]["m"]["names"] == FIX["joyclub"]["GROUPS"]["m"]["names"]


@pytest.fixture(autouse=True)
def _no_device_info(monkeypatch):
    # die Test-Umgebung hier kennt DeviceInfo nur als dict; das Geräte-Anlegen ist für diese Tests egal
    monkeypatch.setattr("custom_components.swinger_companion.async_person_device", lambda hass, entry: "dev")


async def _setup(hass: HomeAssistant):
    await async_setup_component(hass, "http", {})
    entry = await _entry(hass)
    clients = hass.data[DOMAIN]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    return entry, {"Authorization": f"Bearer {token}"}


def _cfg_payload(cfg, base_rev=0):
    return {"format": "swinger-companion", "v": 1, "kind": "cfg", "platform": "joyclub", "script": "0.8.34",
            "account": {"uid": "123", "nick": "TestNick"}, "cfg": cfg, "base_rev": base_rev}


async def test_config_roundtrip_script_app_script(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id

    r = await client.get("/api/swinger_companion/v1/config", headers=auth)
    first = await r.json()
    assert first["persons"][pid]["available"] is False and first["persons"][pid]["label"] == "Alex"
    assert (await client.get("/api/swinger_companion/v1/config")).status == 401

    cfg = {"general": FIX["general"], "joyclub_special": True, "joyclub": FIX["joyclub"]}
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg)))).json())
    assert ans["ok"] and ans["apply"] == {} and ans["rev"] > 0
    rev = ans["rev"]
    # gleiche Werte noch einmal: kein neuer Stand
    ans2 = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg, rev)))).json())
    assert ans2["rev"] == rev

    r = await client.get("/api/swinger_companion/v1/config", headers=auth)
    etag = r.headers["ETag"]
    body = await r.json()
    p = body["persons"][pid]
    assert p["available"] and p["joyclub_special"] is True and p["script_version"] == "0.8.34"
    assert p["effective"]["joyclub"]["p"]["s"] == {"f": [39, 59], "m": [39, 59]}
    assert (await client.get("/api/swinger_companion/v1/config", headers={**auth, "If-None-Match": etag})).status == 304

    purl = f"/api/swinger_companion/v1/config/persons/{pid}"
    # veralteter Stand → 409 mit dem aktuellen
    r = await client.put(purl, headers=auth, json={"base_rev": rev - 1, "joyclub": {"m": {"s": [30, 50]}}})
    assert r.status == 409 and (await r.json())["rev"] == body["rev"]
    r = await client.put(purl, headers=auth, json={"base_rev": rev, "joyclub": {"m": {"s": ["a", 1]}}})
    assert r.status == 422
    jv = copy.deepcopy(p["joyclub"])
    jv["m"]["s"] = [30, 50]
    jv["m"]["app_only"] = "bleibt"
    r = await client.put(purl, headers=auth, json={"base_rev": rev, "joyclub": jv})
    assert r.status == 200
    after = await r.json()
    assert after["joyclub"]["m"]["s"] == [30, 50] and after["joyclub"]["m"]["app_only"] == "bleibt"
    assert after["rev"] > rev

    # das Skript (noch auf dem alten Stand) bekommt die App-Änderung zurück und behält sie
    ans3 = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg, rev)))).json())
    assert ans3["apply"]["joyclub"]["GROUPS"]["m"]["src"]["Party"] == [30, 50, 50]
    assert "general" not in ans3["apply"]
    # nachdem es sie übernommen hat, gilt wieder, was es schickt
    cfg2 = copy.deepcopy(cfg)
    cfg2["joyclub"] = ans3["apply"]["joyclub"]
    ans4 = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg2, ans3["rev"])))).json())
    assert ans4["apply"] == {}
    cfg2["joyclub_special"] = False
    ans5 = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg2, ans4["rev"])))).json())
    assert ans5["rev"] > ans4["rev"]
    r = await client.get(purl, headers=auth)
    pp = await r.json()
    assert pp["joyclub_special"] is False and pp["effective"]["joyclub"] == pp["effective"]["general"]
    assert (await client.get("/api/swinger_companion/v1/config/persons/gibtsnicht", headers=auth)).status == 404


async def test_awo_checks(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    chk = {"format": "swinger-companion", "v": 1, "kind": "awocheck", "platform": "joyclub", "script": "0.8.34",
           "account": {"uid": "123", "nick": "TestNick"}, "event_id": "1814921", "guest_hash": "h1",
           "guests": [{"id": "1", "type": "Mann", "ages": [45], "num": "1"}],
           "tabs": {"m": [0, 1, 0]}, "awo": {"value": 0.0}, "cfg": {"x": 1}, "computed_at": 1}
    for _ in range(2):  # gleicher Stand: nicht doppelt
        assert decrypt(key, await (await client.post(url, json=encrypt(key, chk))).json())["ok"] is True
    chk2 = dict(chk, guest_hash="h2")
    await client.post(url, json=encrypt(key, chk2))
    bad = dict(chk, event_id="x")
    assert decrypt(key, await (await client.post(url, json=encrypt(key, bad))).json()) == {"ok": False}
    r = await client.get("/api/swinger_companion/v1/awo_checks", headers=auth, params={"event": "1814921"})
    items = (await r.json())["items"]
    assert [i["guest_hash"] for i in items] == ["h1", "h2"] and items[0]["person_id"] == entry.entry_id
    assert items[0]["account"] == "TestNick"
    assert (await client.get("/api/swinger_companion/v1/awo_checks")).status == 401
    r = await client.get("/api/swinger_companion/v1/info", headers=auth)
    assert {"pair_v1", "config_v1", "awo_check_v1"} <= set((await r.json())["capabilities"])


# ---------- 0.16: awo_write_v1 ----------

def _app_chk(**kw):
    c = {"event_id": "1949996", "guest_hash": "h1", "guests": [{"id": "1", "type": "Mann", "ages": [45]}],
         "tabs": {"m": [0, 1, 0]}, "awo": {"value": 0.141, "wsum": 1}, "cfg": {"x": 1}, "computed_at": 2,
         "script": "joyplus 0.9.23", "account": {"nick": "TestNick", "joy_id": 123}}
    c.update(kw)
    return c


async def test_awo_write_from_app(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    api = "/api/swinger_companion/v1/awo_checks"
    now = int(time.time() * 1000)
    # Konto „TestNick“ (JOYclub-ID 123) der Person zuordnen
    assert (await client.post(url, json=encrypt(key, _payload()))).status == 200

    assert (await client.post(api, json=_app_chk(computed_at=now - 9000))).status == 401
    r = await client.post(api, headers=auth, json=_app_chk(computed_at=now - 9000))
    body = await r.json()
    assert r.status == 200 and body["ok"] and body["accepted"] and body["person_id"] == entry.entry_id
    assert "guests" not in body["current"] and body["current"]["source"] == "joyplus"
    # Konto über die ID, über den Namen (andere Schreibweise) oder unbekannt
    assert (await client.post(api, headers=auth, json=_app_chk(account={"joy_id": "123"}, guest_hash="h2", computed_at=now - 8000))).status == 200
    assert (await client.post(api, headers=auth, json=_app_chk(account={"nick": "testnick"}, guest_hash="h3", computed_at=now - 7000))).status == 200
    r = await client.post(api, headers=auth, json=_app_chk(account={"nick": "Fremd", "joy_id": 9}))
    assert r.status == 422 and (await r.json())["error"] == "unknown_account"
    assert (await client.post(api, headers=auth, json=_app_chk(event_id="x"))).status == 422
    assert (await client.post(api, headers=auth, json=_app_chk(guests=[{}] * 3001))).status == 422
    assert (await client.post(api, headers=auth, data="kein json")).status == 400

    # Letzte Berechnung gewinnt, gleich aus welcher Quelle: Userscript rechnet h1 neu
    chk = {"format": "swinger-companion", "v": 1, "kind": "awocheck", "platform": "joyclub", "script": "0.8.38",
           **{k: v for k, v in _app_chk().items() if k not in ("script", "account", "computed_at")},
           "computed_at": now - 1000, "account": {"uid": "123", "nick": "TestNick"}}
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, chk))).json())
    assert ans["ok"] and ans["accepted"] and ans["current"]["source"] == "script"
    items = (await (await client.get(api, headers=auth, params={"event": "1949996"})).json())["items"]
    assert [(i["source"], i["guest_hash"]) for i in items] == [("joyplus", "h2"), ("joyplus", "h3"), ("script", "h1")]
    # ein älter berechneter Stand wird gespeichert, ist aber nicht gültig: HA liefert den neueren mit
    r = await client.post(api, headers=auth, json=_app_chk(guest_hash="h4", computed_at=now - 5000))
    body = await r.json()
    assert body["accepted"] is False and body["current"]["guest_hash"] == "h1" and body["current"]["source"] == "script"
    # derselbe Stand älter berechnet: ändert nichts
    r = await client.post(api, headers=auth, json=_app_chk(guest_hash="h1", computed_at=now - 3000))
    assert (await r.json())["accepted"] is False
    items = (await (await client.get(api, headers=auth, params={"event": "1949996", "source": "script"})).json())["items"]
    assert [i["guest_hash"] for i in items] == ["h1"]
    # Uhr des Geräts geht 60 s vor: wird umgerechnet, nichts aus der Zukunft
    r = await client.post(api, headers=auth, json=_app_chk(guest_hash="h5", computed_at=now + 60000, now=now + 60000))
    body = await r.json()
    assert body["accepted"] and abs(body["clock_offset_ms"] + 60000) < 3000 and body["current"]["computed_at"] <= int(time.time() * 1000)

    # Userscript holt die gültigen Werte (awoget), ohne Gäste
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, dict(chk, kind="awoget", event_ids=["1949996", "x", 7])))).json())
    assert ans["ok"] and [(i["event_id"], i["guest_hash"]) for i in ans["items"]] == [("1949996", "h5")]
    assert "guests" not in ans["items"][0]

    # Sammelabfrage: je Event und Person der gültige, ohne Gäste
    await client.post(api, headers=auth, json=_app_chk(event_id="1814921", awo={"value": 0.2}, computed_at=now - 100))
    r = await client.get(api, headers=auth, params={"events": "1949996,1814921,5", "latest": "1"})
    latest = (await r.json())["items"]
    assert [(i["event_id"], i["guest_hash"]) for i in latest] == [("1814921", "h1"), ("1949996", "h5")]
    assert all("guests" not in i for i in latest) and latest[0]["awo"] == {"value": 0.2}
    r = await client.get(api, headers=auth, params={"events": "1949996", "latest": "1", "source": "script"})
    assert [i["guest_hash"] for i in (await r.json())["items"]] == ["h1"]
    r = await client.get(api, headers=auth, params={"events": "1949996", "latest": "1", "account": "Fremd"})
    assert (await r.json())["items"] == []
    assert (await client.get(api, headers=auth, params={"events": "a,b"})).status == 400
    assert (await client.get(api, headers=auth, params={"events": ",".join(str(i) for i in range(101))})).status == 400
    assert (await client.get(api, headers=auth, params={"event": "1949996", "source": "x"})).status == 400
    r = await client.get("/api/swinger_companion/v1/info", headers=auth)
    assert "awo_write_v1" in (await r.json())["capabilities"]


def test_awo_legacy_items_count_as_script() -> None:
    assert ac.AwoChecks.source_of({"script": "0.8.35"}) == "script"
    assert ac.AwoChecks.source_of({"script": "joyplus 0.9.23"}) == "joyplus"
    assert ac.AwoChecks.source_of({"source": "joyplus", "script": "0.8.35"}) == "joyplus"


# ---------- 0.14: config_src_v1 ----------

def _gv(g):
    return ac.general_view(g, FIX["joyclub"])


def test_general_shared_off_writes_changed_rows_only() -> None:
    g = FIX["general"]
    new = copy.deepcopy(_gv(g))
    new["shared_limits"] = False
    s = ac.apply_general(g, new)  # nur umgeschaltet, Zeilen unverändert: die alten Zeilen je Quelle bleiben
    assert s["expert"]["sharedLimits"] is False
    assert s["groups"]["m"]["src"] == g["groups"]["m"]["src"]
    new["m"]["src"]["Besucher"] = [25, 40, 45]
    s = ac.apply_general(g, new)
    assert s["groups"]["m"]["src"]["besucher"] == [25, 40, 45]
    assert s["groups"]["m"]["src"]["interaktionen"] == g["groups"]["m"]["src"]["interaktionen"]
    assert s["groups"]["m"]["src"]["global"] == g["groups"]["m"]["src"]["global"]


def test_general_shared_on_takes_first_row() -> None:
    g = copy.deepcopy(FIX["general"])
    g["expert"]["sharedLimits"] = False
    new = copy.deepcopy(_gv(g))
    new["shared_limits"] = True
    for q in ac.SOURCES:
        new["f"]["src"][q] = [33, 44, 55]
    s = ac.apply_general(g, new)
    assert s["expert"]["sharedLimits"] is True
    assert s["groups"]["w"]["src"]["global"] == [33, 44, 55]
    assert s["groups"]["w"]["src"]["suche"] == g["groups"]["w"]["src"]["suche"]
    assert ac.general_view(s)["f"]["s"] == [33, 44] and ac.general_view(s)["f"]["ignore_from"] == 55


def test_general_src_wins_over_s_and_validates() -> None:
    g = copy.deepcopy(FIX["general"])
    g["expert"]["sharedLimits"] = False
    new = copy.deepcopy(_gv(g))
    new["m"]["s"] = [20, 21]
    new["m"]["src"]["Party"] = [30, 40, 50]
    s = ac.apply_general(g, new)
    assert s["groups"]["m"]["src"]["party"] == [30, 40, 50]
    new["m"]["src"]["Suche"] = [30, "x", 50]
    with pytest.raises(ac.ConfigError, match=r"m\.src\.Suche"):
        ac.apply_general(g, new)


def test_general_couples_separate_and_rows() -> None:
    g = copy.deepcopy(FIX["general"])
    g["expert"]["sharedLimits"] = False
    new = copy.deepcopy(_gv(g))
    new["p"]["src"]["Gruppen"] = {"f": [30, 40, 50], "m": [35, 45, 55]}
    s = ac.apply_general(g, new)  # verschieden: automatisch getrennt
    assert s["groups"]["p"]["separate"] is True
    assert s["groups"]["p"]["srcW"]["gruppen"] == [30, 40, 50] and s["groups"]["p"]["srcM"]["gruppen"] == [35, 45, 55]
    # zurück auf zusammen: separate ist jetzt schreibbar
    new2 = copy.deepcopy(_gv(s))
    new2["p"]["separate"] = False
    s2 = ac.apply_general(s, new2)
    assert s2["groups"]["p"]["separate"] is False and s2["groups"]["p"]["srcW"] == s["groups"]["p"]["srcW"]
    # aus und trotzdem verschieden: 422
    new2["p"]["src"]["Likes"] = {"f": [30, 40, 50], "m": [31, 40, 50]}
    with pytest.raises(ac.ConfigError, match="separate"):
        ac.apply_general(s, new2)
    # zusammen, gleiche Werte: in src
    new2["p"]["src"]["Likes"] = {"f": [30, 40, 50], "m": [30, 40, 50]}
    s3 = ac.apply_general(s, new2)
    assert s3["groups"]["p"]["src"]["interaktionen"] == [30, 40, 50]


def test_joyclub_shared_and_rows() -> None:
    joy, g = FIX["joyclub"], FIX["general"]
    new = copy.deepcopy(ac.joyclub_view(joy, g))
    new["m"]["src"]["Suche"] = [26, 41, 47]
    j, _ = ac.apply_joyclub(joy, g, new)
    assert j["GROUPS"]["m"]["src"]["Suche"] == [26, 41, 47]
    assert j["GROUPS"]["m"]["src"]["Likes"] == joy["GROUPS"]["m"]["src"]["Likes"]
    new = copy.deepcopy(ac.joyclub_view(joy, g))
    new["shared_limits"] = True
    for q in ac.SOURCES:
        new["p"]["src"][q] = {"f": [30, 40, 50], "m": [32, 42, 52]}
    j, _ = ac.apply_joyclub(joy, g, new)
    assert j["SHARED"] is True
    assert all(j["GROUPS"]["p"]["src"][q] == {"f": [30, 40, 50], "m": [32, 42, 52]} for q in ac.SOURCES)
    assert all(j["GROUPS"]["m"]["src"][q] == joy["GROUPS"]["m"]["src"]["Likes"] for q in ac.SOURCES)


def test_toggle_shared_keeps_rows_when_unchanged() -> None:
    """Ausschalten mit unverändertem s/src lässt die Zeilen je Quelle stehen; Einschalten übernimmt die erste Zeile."""
    g = copy.deepcopy(FIX["general"])
    g["groups"]["m"]["src"]["global"] = [40, 60, 70]
    g["groups"]["m"]["src"]["party"] = [22, 33, 44]
    g["expert"]["sharedLimits"] = True
    new = copy.deepcopy(_gv(g))
    new["shared_limits"] = False
    s = ac.apply_general(g, new)
    assert s["groups"]["m"]["src"] == g["groups"]["m"]["src"]
    g["expert"]["sharedLimits"] = False
    new = copy.deepcopy(_gv(g))
    new["shared_limits"] = True
    s = ac.apply_general(g, new)
    assert s["groups"]["m"]["src"] == {**g["groups"]["m"]["src"], "global": g["groups"]["m"]["src"]["interaktionen"]}
    joy = copy.deepcopy(FIX["joyclub"])
    joy["GROUPS"]["m"]["src"]["Party"] = [22, 33, 44]
    new = copy.deepcopy(ac.joyclub_view(joy, FIX["general"]))
    del new["m"]["src"]  # ältere App ohne src
    new["shared_limits"] = True
    j, _ = ac.apply_joyclub(joy, FIX["general"], new)
    assert all(j["GROUPS"]["m"]["src"][q] == joy["GROUPS"]["m"]["src"]["Likes"] for q in ac.SOURCES)


def test_general_separate_on_copies_src() -> None:
    g = copy.deepcopy(FIX["general"])
    g["groups"]["p"]["srcW"]["party"] = [20, 21, 22]
    new = copy.deepcopy(_gv(g))
    new["p"]["separate"] = True
    s = ac.apply_general(g, new)
    p = s["groups"]["p"]
    assert p["separate"] is True and p["srcW"] == p["srcM"] == g["groups"]["p"]["src"]
    assert ac.general_view(s)["p"]["src"] == _gv(g)["p"]["src"]  # JOY+ sieht dieselben Werte wie vorher


async def test_config_raw_for_popplus(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.15 (config_raw_v1): Regeln im Format des Skripts für POP+ lesen und schreiben."""
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    raw_url = "/api/swinger_companion/v1/config/raw"

    assert (await client.get(raw_url, params={"account": "123"})).status == 401
    assert (await client.get(raw_url, headers=auth)).status == 400
    assert (await client.get(raw_url, headers=auth, params={"account": "niemand"})).status == 404
    # noch nichts vom Skript: general leer (das Konto kennt HA erst nach der ersten Meldung)
    first = await (await client.get(raw_url, headers=auth, params={"person_id": pid})).json()
    assert first == {"person_id": pid, "rev": 0, "general": None}

    cfg = {"general": FIX["general"], "joyclub_special": True, "joyclub": FIX["joyclub"]}
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg)))).json())
    rev = ans["rev"]
    # Konto (JOYclub-ID) ist bekannt, sobald das Skript seine Daten gemeldet hat
    assert (await client.post(url, json=encrypt(key, _payload()))).status == 200
    await hass.async_block_till_done()
    r = await client.get(raw_url, headers=auth, params={"account": "123"})
    assert r.status == 200
    body = await r.json()
    assert body["general"] == FIX["general"] and body["rev"] == rev
    assert (await client.get(raw_url, headers={**auth, "If-None-Match": r.headers["ETag"]},
                             params={"person_id": pid})).status == 304

    put = f"{raw_url}/{pid}"
    assert (await client.put(put, headers=auth, json={"base_rev": rev, "general": "x"})).status == 400
    assert (await client.put(f"{raw_url}/unbekannt", headers=auth, json={"base_rev": rev, "general": {}})).status == 404
    g = copy.deepcopy(FIX["general"])
    g["groups"]["m"]["src"]["global"] = [31, 50, 50]
    # veralteter Stand → 409 mit dem aktuellen
    r = await client.put(put, headers=auth, json={"base_rev": 0, "general": g})
    assert r.status == 409 and (await r.json())["general"] == FIX["general"]
    r = await client.put(put, headers=auth, json={"base_rev": rev, "general": g})
    assert r.status == 200
    after = await r.json()
    assert after["general"] == g and after["rev"] > rev
    # die App sieht die Änderung
    p = (await (await client.get("/api/swinger_companion/v1/config", headers=auth)).json())["persons"][pid]
    assert p["general"]["m"]["s"] == [31, 50]
    # das Browser-Skript mit altem Stand überschreibt sie nicht, sondern bekommt sie zum Übernehmen
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _cfg_payload(cfg, rev)))).json())
    assert ans["apply"]["general"] == g
    assert hass.data[DOMAIN]["app_config"].persons[pid]["general"] == g
    assert hass.data[DOMAIN]["app_config"].persons[pid]["script_version"] == "0.8.34"
    # gleiche Regeln noch einmal: kein neuer Stand
    r = await client.put(put, headers=auth, json={"base_rev": after["rev"], "general": g})
    assert (await r.json())["rev"] == after["rev"]
    info = await (await client.get("/api/swinger_companion/v1/info", headers=auth)).json()
    assert "config_raw_v1" in info["capabilities"]
