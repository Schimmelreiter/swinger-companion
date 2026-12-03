"""0.10.0: Einstellungen je Person für JOY+ (config_v1) und Prüfdatensätze (awo_check_v1)."""

import copy
import json
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.swinger_companion import app_config as ac
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN
from custom_components.swinger_companion.data import decrypt, encrypt

from .test_integration import _entry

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
    for _ in range(2):  # gleicher Stand: ersetzt, nicht doppelt
        assert decrypt(key, await (await client.post(url, json=encrypt(key, chk))).json()) == {"ok": True}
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
