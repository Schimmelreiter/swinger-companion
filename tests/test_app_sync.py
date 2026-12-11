"""0.17.0: Abgleich je Einheit nach docs/SYNC.md (sync_v1, media_upload_v1)."""

import copy
import hashlib
import json
import time
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant

from custom_components.swinger_companion import app_sync as sy
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN
from custom_components.swinger_companion.data import decrypt, encrypt

from .test_app_config import _setup
from .test_integration import _payload

pytestmark = pytest.mark.usefixtures("format2_open")  # 0.21: Format 2 der alten Fickliste (JOY+)


FIX = json.loads((Path(__file__).parent / "cfg_fixture.json").read_text())
API = "/api/swinger_companion/v1"


def _hub() -> sy.SyncHub:
    return sy.SyncHub(None)


def test_flatten_roundtrip_and_escape() -> None:
    g = copy.deepcopy(FIX["general"])
    g["a/b~c"] = {"x": [1, 2], "leer": {}}
    leaves = sy.flatten(g, "cfg/general")
    assert leaves["cfg/general/a~1b~0c/x"] == [1, 2] and leaves["cfg/general/a~1b~0c/leer"] == {}
    assert sy.unflatten(leaves, "cfg/general") == g
    assert sy.unflatten({}, "cfg/general") is None


def test_lww_per_unit() -> None:
    hub = _hub()
    seen = []
    hub.listeners.append(lambda pid, units, by: seen.append((pid, units, by)))
    now = sy.now_ms()
    r = hub.put("p", [{"unit": "ign/joyclub/1", "ts": now - 5000, "value": {"why": "Opa"}}], "joyplus x")
    assert r[0]["accepted"] and seen == [("p", ["ign/joyclub/1"], "joyplus x")]
    # älter oder gleich alt: HA behält seinen Stand und schickt ihn mit
    r = hub.put("p", [{"unit": "ign/joyclub/1", "ts": now - 6000, "value": {"why": "alt"}},
                      {"unit": "ign/joyclub/1", "ts": now - 5000, "value": {"why": "gleich"}}], "script")
    assert [x["accepted"] for x in r] == [False, False]
    assert r[0]["value"] == {"why": "Opa"} and r[0]["ts"] == now - 5000 and r[0]["by"] == "joyplus x"
    # jünger gewinnt; Löschen ist eine Änderung wie jede andere
    assert hub.put("p", [{"unit": "ign/joyclub/1", "ts": now - 1000, "deleted": True}], "script")[0]["accepted"]
    assert hub.get("p", "ign/joyclub/1")["del"] is True and hub.values("p", "ign") == {}
    # Zeitpunkt aus der Zukunft wird gekappt, Uhrabweichung umgerechnet
    r = hub.put("p", [{"unit": "white/joyclub/x", "ts": now + 60000, "value": {}}], "a", offset=-60000)
    assert r[0]["accepted"] and abs(r[0]["ts"] - now) < 2000
    r = hub.put("p", [{"unit": "white/joyclub/y", "ts": now + 999999, "value": {}}], "a")
    assert r[0]["ts"] <= sy.now_ms()
    # ungültig: nur diese Einheit abgelehnt
    r = hub.put("p", [{"unit": "foo/x", "ts": 1, "value": 1}, {"unit": "ign/joyclub/2", "ts": 5},
                      {"unit": "ign/joyclub/3", "ts": now, "value": "x" * 20000}, {"unit": "ign/joyclub/4", "ts": now, "value": 1}], "a")
    assert [x["accepted"] for x in r] == [False, False, False, True]
    assert all("error" in x for x in r[:3])


def test_since_paging() -> None:
    hub = _hub()
    now = sy.now_ms()
    hub.put("p", [{"unit": f"ign/joyclub/{i}", "ts": now, "value": {"i": i}} for i in range(5)], "a")
    hub.put("q", [{"unit": "cfg/joyclub_special", "ts": now, "value": True}], "a")
    items, seq, more = hub.since(0, limit=3)
    assert len(items) == 3 and more and seq == items[-1]["seq"]
    items2, seq2, more2 = hub.since(seq, limit=3)
    assert [i["unit"] for i in items2] == ["ign/joyclub/3", "ign/joyclub/4", "cfg/joyclub_special"] and not more2 and seq2 == hub.seq
    assert [i["unit"] for i in hub.since(0, {"q"})[0]] == ["cfg/joyclub_special"]
    assert [i["unit"] for i in hub.since(0, prefixes=("cfg/",))[0]] == ["cfg/joyclub_special"]
    assert hub.since(hub.seq)[0] == []


def test_check_cfg() -> None:
    assert sy.check_cfg("cfg/general/awo/weight", [1, 2, 3], [0, 0, 0], True) == [1, 2, 3]
    with pytest.raises(sy.SyncError):
        sy.check_cfg("cfg/general/awo/weight", [1, 2], [0, 0, 0], True)
    # Namenslisten dürfen ihre Länge ändern (z. B. Profiltypen einer Gruppe)
    assert sy.check_cfg("cfg/joyclub/GROUPS/p/types", ["Paar", "Frauen-Paar"], ["Paar"], True) == ["Paar", "Frauen-Paar"]
    with pytest.raises(sy.SyncError):
        sy.check_cfg("cfg/general/x", "a", 3, True)
    with pytest.raises(sy.SyncError):
        sy.check_cfg("cfg/general/x", {"a": 1}, None, False)
    with pytest.raises(sy.SyncError):
        sy.check_cfg("cfg/joyclub_special", 1, None, False)
    with pytest.raises(sy.SyncError):
        sy.check_cfg("cfg/other/x", 1, None, False)


def _sync(changes, since=0, **kw):
    return {"format": "swinger-companion", "v": 1, "kind": "sync", "platform": "joyclub", "script": "0.8.39",
            "account": {"uid": "123", "nick": "TestNick"}, "changes": changes, "since": since, "now": int(time.time() * 1000), **kw}


async def test_settings_sync_script_app(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    cfg = hass.data[DOMAIN]["app_config"]
    assert (await client.post(url, json=encrypt(key, _payload()))).status == 200  # Konto TestNick der Person zuordnen

    # Erstabgleich des Skripts: alle Einstellungen mit ts 1 (alt) – HA kennt noch nichts, also gilt der Stand des Skripts
    leaves = {**sy.flatten(FIX["general"], "cfg/general"), **sy.flatten(FIX["joyclub"], "cfg/joyclub"), "cfg/joyclub_special": False}
    ch = [{"unit": u, "ts": 1, "value": v} for u, v in leaves.items()]
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync(ch)))).json())
    assert ans["ok"] and all(r["accepted"] for r in ans["results"]) and ans["items"] == [] and ans["fick_pending"] == 0
    assert cfg.persons[pid]["general"] == FIX["general"] and cfg.persons[pid]["joyclub"] == FIX["joyclub"]
    seq = ans["seq"]
    rev = cfg.persons[pid]["rev"]

    # JOY+ ändert eine Einstellung (offline vor 10 s): gilt, das Skript bekommt sie
    now = int(time.time() * 1000)
    r = await client.post(f"{API}/sync", headers=auth, json={"account": "TestNick", "now": now,
                                                             "changes": [{"unit": "cfg/general/awo/weight", "ts": now - 10000, "value": [50, 10, 40]}]})
    body = await r.json()
    assert r.status == 200 and body["results"][0]["accepted"] and body["person_id"] == pid
    assert cfg.persons[pid]["general"]["awo"]["weight"] == [50, 10, 40] and cfg.persons[pid]["rev"] > rev
    assert cfg.persons[pid]["by"]["general"] == "app"
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync([], since=seq)))).json())
    assert [(i["unit"], i["value"]) for i in ans["items"]] == [("cfg/general/awo/weight", [50, 10, 40])]
    assert ans["items"][0]["by"].startswith("joyplus")

    # Skript hat dieselbe Einstellung vorher geändert (älter): abgelehnt, HA schickt den gültigen Stand mit
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync(
        [{"unit": "cfg/general/awo/weight", "ts": now - 20000, "value": [1, 1, 1]}], since=ans["seq"])))).json())
    res = ans["results"][0]
    assert res["accepted"] is False and res["value"] == [50, 10, 40]
    # falscher Typ / falsche Länge
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "changes": [
        {"unit": "cfg/general/awo/weight", "ts": now, "value": [1, 2]}, {"unit": "cfg/general/awo", "ts": now, "value": {"a": 1}}]})
    assert [x["accepted"] for x in (await r.json())["results"]] == [False, False]

    # 0.18: Erstabgleich für eine Person mit ihrem Anzeigenamen; ohne Auswahl kein Name
    body = await (await client.get(f"{API}/sync", headers=auth, params={"since": 0, "prefix": "cfg/", "account": "TestNick"})).json()
    assert body["person_id"] == pid and body["person_label"] == entry.title
    assert {i["unit"] for i in body["items"]} >= {"cfg/general/awo/weight", "cfg/joyclub_special"}
    assert "person_label" not in await (await client.get(f"{API}/sync", headers=auth, params={"since": 0})).json()
    assert (await client.get(f"{API}/sync", headers=auth, params={"prefix": "x/"})).status == 400
    r = await client.post(f"{API}/sync", headers=auth, json={"account": "Fremd", "changes": []})
    assert r.status == 422
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert {"sync_v1", "media_upload_v1"} <= set(info["capabilities"]) and info["sync"]["namespaces"] == ["cfg", "fick", "ign", "white", "f3"]
    assert not {"config_v1", "config_src_v1", "config_raw_v1", "fickliste_write_v2", "fickliste_write_v3"} & set(info["capabilities"])
    for old in ("/config", f"/config/persons/{pid}", "/config/raw", f"/config/raw/{pid}"):
        assert (await client.get(API + old, headers=auth)).status == 404
    assert (await client.post(f"{API}/fickliste/upsert", headers=auth, json={"items": []})).status == 404
    # die alte Webhook-Art cfg gibt es nicht mehr
    assert (await client.post(url, json=encrypt(key, {"format": "swinger-companion", "v": 1, "kind": "cfg", "cfg": {}}))).status == 400


async def test_ignore_list_and_exceptions(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    now = int(time.time() * 1000)
    ch = [{"unit": "ign/joyclub/~1profile~15.a.html", "ts": now - 5000, "value": {"name": "A", "method": "Party"}},
          {"unit": "white/joyclub/b", "ts": now - 5000, "value": {"name": "B", "reasons": ["VIP"]}},
          {"unit": "fick/j:1/status", "ts": now, "value": "done"}]  # Fickliste geht beim Skript den bisherigen Weg
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync(ch)))).json())
    assert [r["unit"] for r in ans["results"]] == ["ign/joyclub/~1profile~15.a.html", "white/joyclub/b"]
    # JOY+ nimmt A von der Liste, legt eine Ausnahme an; ungültig ohne Objekt
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": entry.entry_id, "now": now, "changes": [
        {"unit": "ign/joyclub/~1profile~15.a.html", "ts": now - 1000, "deleted": True},
        {"unit": "white/joyclub/c", "ts": now - 1000, "value": {"name": "C"}},
        {"unit": "white/joyclub/d", "ts": now - 1000, "value": "C"}, {"unit": "ign/x", "ts": now, "value": {}}]})
    assert [x["accepted"] for x in (await r.json())["results"]] == [True, True, False, False]
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync([], since=ans["seq"])))).json())
    assert {(i["unit"], i.get("deleted", False)) for i in ans["items"]} == {("ign/joyclub/~1profile~15.a.html", True), ("white/joyclub/c", False)}


async def test_fickliste_fields_lww_delete_and_media(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    hub = hass.data[DOMAIN]["app_sync"]
    now = int(time.time() * 1000)
    p = _payload(now=now)
    p["persons"][0].update(statusAt=now - 60000, notes="alt", notesAt=now - 60000)
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    # Felder mit der Zeit des Skripts im Abgleich
    assert hub.get(pid, "fick/j:1/status")["ts"] == now - 60000 and hub.get(pid, "fick/j:1/note")["v"] == "alt"
    assert hub.get(pid, "fick/p:7/status")["ts"] == 1  # ohne Zeitpunkt: alt
    items = (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]
    assert next(i for i in items if i["id"] == "j:1")["field_ts"]["status"] == now - 60000

    # JOY+ ändert Status (jünger) und Anmerkung (älter als die des Skripts) → nur der Status gilt und geht ans Skript
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:1/status", "ts": now - 30000, "value": "done"},
        {"unit": "fick/j:1/note", "ts": now - 90000, "value": "älter"},
        {"unit": "fick/j:1/status", "ts": now - 20000, "value": "kaputt"},
        {"unit": "fick/j:99/status", "ts": now, "value": "want"},
        {"unit": "fick/j:1/meet/m1", "ts": now - 10000, "value": {"date": "2026-12-05", "club": "Club Y"}}]})
    res = (await r.json())["results"]
    assert [x["accepted"] for x in res] == [True, False, False, False, True]
    c = entry.runtime_data.data.changes["j:1"]
    assert c["status"] == "done" and c["statusAt"] == now - 30000 and "notes" not in c
    assert c["meets"][0]["id"] == "m1" and c["meets"][0]["club"] == "Club Y"
    # das Skript schickt danach seinen älteren Stand: ändert nichts
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    assert hub.get(pid, "fick/j:1/status")["v"] == "done"
    # ein Skript-Stand, der jünger ist, gewinnt
    p2 = copy.deepcopy(p)
    p2["persons"][0].update(status="no", statusAt=now - 5000)
    assert (await client.post(url, json=encrypt(key, p2))).status == 200
    assert hub.get(pid, "fick/j:1/status")["v"] == "no"

    # Löschen aus JOY+: geht als deleteAt ans Skript; einzelne Felder lassen sich nicht löschen
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:3", "ts": now - 1000, "deleted": True}, {"unit": "fick/j:3/note", "ts": now, "deleted": True}]})
    assert [x["accepted"] for x in (await r.json())["results"]] == [True, False]
    assert entry.runtime_data.data.changes["j:3"]["deleteAt"] == now - 1000
    # solange das Skript ihn noch meldet (Änderung offen), bleibt die Löschmarke
    assert (await client.post(url, json=encrypt(key, p2))).status == 200
    assert hub.get(pid, "fick/j:3")["del"] is True
    # das Skript hat ihn in den Papierkorb gelegt (Quittung, nicht mehr in der Liste)
    p3 = copy.deepcopy(p2)
    p3["persons"] = [x for x in p3["persons"] if x["id"] != "j:3"]
    p3["ack"] = [{"id": "j:3", "rev": entry.runtime_data.data.changes["j:3"]["rev"]}]
    assert (await client.post(url, json=encrypt(key, p3))).status == 200
    assert "j:3" not in entry.runtime_data.data.changes and hub.get(pid, "fick/j:3")["del"] is True
    # ein Eintrag, den das Skript nicht mehr meldet, wird gelöscht gemeldet
    p4 = copy.deepcopy(p3)
    p4["persons"] = [x for x in p4["persons"] if x["id"] != "p:7"]
    assert (await client.post(url, json=encrypt(key, p4))).status == 200
    assert hub.get(pid, "fick/p:7")["del"] is True

    # Medien aus JOY+: ankündigen, hochladen, danach „same“
    raw = b"\x89PNG\r\n\x1a\n" + b"0" * 100
    sha = hashlib.sha256(raw).hexdigest()
    r = await client.post(f"{API}/sync/announce", headers=auth, json={"person_id": pid, "items": [
        {"unit": f"fick/j:1/media/{sha}", "ts": now, "bytes": len(raw), "sha256": sha, "mime": "image/png"},
        {"unit": "fick/j:1/media/abc", "ts": now, "bytes": 1, "sha256": "abc", "mime": "image/png"},
        {"unit": f"fick/j:1/media/{sha}", "ts": now, "bytes": len(raw), "sha256": sha, "mime": "text/html"}]})
    ann = (await r.json())["items"]
    assert ann[0]["have"] == "older" and ann[0]["send"] and "error" in ann[1] and "error" in ann[2]
    r = await client.put(ann[0]["upload"], headers=auth, data=b"falsch")
    assert r.status == 422
    r = await client.put(ann[0]["upload"], headers=auth, data=raw)
    body = await r.json()
    assert r.status == 200 and body["have"] == "stored" and entry.runtime_data.data.pics["j:1"][body["key"]]["sha"] == sha
    r = await client.post(f"{API}/sync/announce", headers=auth, json={"person_id": pid, "items": [
        {"unit": f"fick/j:1/media/{sha}", "ts": now, "bytes": len(raw), "sha256": sha, "mime": "image/png"}]})
    assert (await r.json())["items"][0]["have"] == "same"
    r = await client.get(f"{API}/media/{sha}", headers=auth)
    assert r.status == 200 and await r.read() == raw


def test_gedaechtnis_clock(tmp_path) -> None:
    from custom_components.swinger_companion.gedaechtnis import Gedaechtnis

    g = Gedaechtnis(tmp_path / "g.db")
    a = g.abgleichen(0, [{"s": "fick", "id": "1", "t": 1000, "data": {"x": 1}}], "a", versatz=500)
    assert a["clock_offset_ms"] == 500 and a["gesamt"] == 1 and a["bytes"] > 0
    b = g.abgleichen(0, [], "b")
    assert b["items"][0]["t"] == 1500
    assert "gesamt" not in g.abgleichen(1, [], "b")
    g.schliessen()


async def test_meet_delete(hass: HomeAssistant, hass_client_no_auth) -> None:
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    hub = hass.data[DOMAIN]["app_sync"]
    now = int(time.time() * 1000)
    p = _payload(now=now)
    p["persons"][1]["meets"] = [{"id": "m1", "date": "2026-10-03", "club": "Club X", "at": now - 60000},
                                {"id": "m2", "date": "2026-11-03", "club": "Club Z", "at": now - 60000}]
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    assert hub.get(pid, "fick/p:7/meet/m1")["v"]["club"] == "Club X"
    # JOY+ löscht m1: geht als meetsDel ans Skript; ein Feld kann man nicht löschen
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/p:7/meet/m1", "ts": now - 1000, "deleted": True},
        {"unit": "fick/p:7/status", "ts": now - 1000, "deleted": True}]})
    assert [x["accepted"] for x in (await r.json())["results"]] == [True, False]
    c = entry.runtime_data.data.changes["p:7"]
    assert c["meetsDel"] == [{"id": "m1", "at": now - 1000}] and "deleteAt" not in c
    # Skript meldet m1 noch (älter): Löschmarke bleibt
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    assert hub.get(pid, "fick/p:7/meet/m1")["del"] is True
    # Skript hat m2 selbst gelöscht: Löschmarke
    p2 = copy.deepcopy(p)
    p2["persons"][1]["meets"] = [p["persons"][1]["meets"][0]]
    assert (await client.post(url, json=encrypt(key, p2))).status == 200
    assert hub.get(pid, "fick/p:7/meet/m2")["del"] is True
    # dasselbe Treffen wieder angelegt (jünger) → lebt, ersetzt die offene Löschung
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/p:7/meet/m1", "ts": now - 500, "value": {"date": "2026-10-03", "club": "Club X"}}]})
    assert (await r.json())["results"][0]["accepted"]
    assert "meetsDel" not in entry.runtime_data.data.changes.get("p:7", {})


async def test_delete_visible_older_loses_media_delete(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.18.4: Befunde A, B, C und G der JOY+-Gegenprobe."""
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    hub = hass.data[DOMAIN]["app_sync"]
    now = int(time.time() * 1000)
    p = _payload(now=now)
    p["persons"][0].update(statusAt=now - 60000)
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    rev0 = next(i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"] if i["id"] == "j:1")["rev"]

    # A: gelöscht → in der Liste sofort als Löschmarke mit neuem rev
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:1", "ts": now - 1000, "deleted": True}]})
    assert (await r.json())["results"][0]["accepted"]
    it = next(i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"] if i["id"] == "j:1")
    assert it["deleted"] is True and it["rev"] > rev0

    # B: ein älterer Stand (JOY+ oder Skript) belebt ihn nicht
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "by": "script 0.9.8", "changes": [
        {"unit": "fick/j:1/status", "ts": now - 5000, "value": "want"}]})
    res = (await r.json())["results"][0]
    assert not res["accepted"] and res["error"] == "Eintrag gelöscht" and res["deleted"] is True
    p2 = copy.deepcopy(p)
    p2["persons"][0].update(status="want", statusAt=now - 4000)
    assert (await client.post(url, json=encrypt(key, p2))).status == 200
    assert hub.get(pid, "fick/j:1/status")["ts"] == now - 60000
    it = next(i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"] if i["id"] == "j:1")
    assert it["deleted"] is True
    # eine jüngere Änderung belebt ihn wieder
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:1/status", "ts": now - 500, "value": "done"}]})
    assert (await r.json())["results"][0]["accepted"]
    it = next(i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"] if i["id"] == "j:1")
    assert it["deleted"] is False and it["status"] == "done"

    # A: eine nur in JOY+ angelegte Person ist nach dem Löschen sofort weg
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:0/create", "ts": now - 3000, "value": {"source": "joyclub", "ext_id": "0", "name": "Testperson",
                                                                  "url": "https://www.joyclub.de/profile/0.test.html"}}]})
    assert (await r.json())["results"][0]["accepted"]
    assert "j:0" in entry.runtime_data.data.changes
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": "fick/j:0", "ts": now - 2000, "deleted": True}]})
    assert (await r.json())["results"][0]["accepted"]
    assert "j:0" not in entry.runtime_data.data.changes
    it = [i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"] if i["id"] == "j:0"]
    assert all(i["deleted"] for i in it)

    # C: Medium aus JOY+ entfernen; G: User-Agent frischt Version und Modell auf
    ua = {**auth, "User-Agent": "JOYplus/0.9.29 (samsung SM-N960F)"}
    info = await (await client.get(f"{API}/info", headers=ua)).json()
    assert "media_delete_v1" in info["capabilities"]
    raw = b"\x89PNG\r\n\x1a\n" + b"1" * 50
    sha = hashlib.sha256(raw).hexdigest()
    r = await client.post(f"{API}/sync/announce", headers=ua, json={"person_id": pid, "items": [
        {"unit": f"fick/j:1/media/{sha}", "ts": now, "bytes": len(raw), "sha256": sha, "mime": "image/png"}]})
    up = (await r.json())["items"][0]["upload"]
    assert (await client.put(up, headers=ua, data=raw)).status == 200
    k = next(k for k, v in entry.runtime_data.data.pics["j:1"].items() if v.get("sha") == sha)
    f = Path(hass.config.path()) / entry.runtime_data.data.pics["j:1"][k]["file"]
    # ein Bild des Skripts (ohne by=joyplus) lässt sich nicht entfernen
    entry.runtime_data.data.pics["j:1"]["s1"] = {"file": "x", "type": "image/png", "sha": "b" * 64}
    r = await client.post(f"{API}/sync", headers=ua, json={"person_id": pid, "now": now, "changes": [
        {"unit": f"fick/j:1/media/{sha}", "ts": now, "deleted": True},
        {"unit": f"fick/j:1/media/{'b' * 64}", "ts": now, "deleted": True},
        {"unit": f"fick/j:1/media/{'c' * 64}", "ts": now, "deleted": True}]})
    res = (await r.json())["results"]
    assert [x["accepted"] for x in res] == [True, False, False]
    assert res[1]["error"] == "Bild aus dem Skript: dort entfernen" and res[2]["error"] == "Medium unbekannt"
    await hass.async_block_till_done()
    assert k not in entry.runtime_data.data.pics["j:1"] and "s1" in entry.runtime_data.data.pics["j:1"]
    assert (await client.get(f"{API}/media/{sha}", headers=ua)).status == 404
    del f
    c = next(iter(hass.data[DOMAIN]["app_clients"].clients.values()))
    assert c["app_version"] == "0.9.29" and c["device_name"] == "samsung SM-N960F"
    assert hub.get(pid, f"fick/j:1/media/{sha}")["by"] == "joyplus 0.9.29 samsung SM-N960F"


async def test_bezug_both_sides(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.19 (Format 2): Bezug zwischen zwei Einträgen – aus dem Skript und aus JOY+, immer beidseitig."""
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    pid = entry.entry_id
    hub = hass.data[DOMAIN]["app_sync"]
    now = int(time.time() * 1000)
    p = _payload(now=now)
    ids = [x["id"] for x in p["persons"]]
    a, b = ids[0], ids[1]
    p["persons"][0]["bezug"] = [{"id": b, "art": "partner", "text": "ihr Freund", "at": now - 60000}, {"id": a, "art": "paar"},
                                {"id": "zz", "art": "quatsch"}]
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    assert hub.get(pid, f"fick/{a}/bezug/{b}")["v"] == {"art": "partner", "text": "ihr Freund"}
    items = {i["id"]: i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]}
    bz = {x["id"]: x for x in items[a]["bezug"]}
    assert bz[b]["art"] == "partner" and bz[b]["name"] and bz["zz"]["art"] == "sonst" and a not in bz

    # JOY+ stellt die Art um: beide Seiten, mit derselben Zeit
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": f"fick/{a}/bezug/{b}", "ts": now - 1000, "value": {"art": "stamm"}},
        {"unit": f"fick/{a}/bezug/{a}", "ts": now, "value": {"art": "paar"}},
        {"unit": f"fick/{a}/bezug/nix", "ts": now, "value": {"art": "paar"}},
        {"unit": f"fick/{a}/bezug/{b}", "ts": now - 900, "value": {"art": "kumpel"}}]})
    assert [x["accepted"] for x in (await r.json())["results"]] == [True, False, False, False]
    d = entry.runtime_data.data
    assert d.changes[a]["bezug"][-1] == {"id": b, "at": now - 1000, "art": "stamm", "text": ""}
    assert d.changes[b]["bezug"][-1]["id"] == a
    assert hub.get(pid, f"fick/{b}/bezug/{a}")["v"]["art"] == "stamm"
    items = {i["id"]: i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]}
    assert {x["id"]: x["art"] for x in items[b]["bezug"]}[a] == "stamm"
    # Lösen
    r = await client.post(f"{API}/sync", headers=auth, json={"person_id": pid, "now": now, "changes": [
        {"unit": f"fick/{b}/bezug/{a}", "ts": now - 500, "deleted": True}]})
    assert (await r.json())["results"][0]["accepted"]
    items = {i["id"]: i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]}
    assert b not in {x["id"] for x in items[a]["bezug"]} and a not in {x["id"] for x in items[b]["bezug"]}
    assert hub.get(pid, f"fick/{a}/bezug/{b}")["del"] is True


async def test_nur_bezug(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.19.1: ein Eintrag ohne Status und Treffen, nur Ziel eines Bezugs: ``nur_bezug`` für JOY+, kein eigenes Gerät."""
    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    now = int(time.time() * 1000)
    p = _payload(now=now)
    a = p["persons"][0]["id"]
    p["persons"].append({"id": "x:paar1", "ext": {"name": "Paarkonto"}, "status": None, "meets": [],
                         "bezug": [{"id": a, "art": "paar", "at": now}]})
    p["persons"][0]["bezug"] = [{"id": "x:paar1", "art": "paar", "at": now}]
    assert (await client.post(url, json=encrypt(key, p))).status == 200
    await hass.async_block_till_done()
    items = {i["id"]: i for i in (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]}
    assert items["x:paar1"]["nur_bezug"] is True
    assert items[a]["nur_bezug"] is False
    d = entry.runtime_data.data
    assert d.nur_bezug(d.person("x:paar1")) and not d.nur_bezug(d.person(a))
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert "nur_bezug_v1" in info["capabilities"]


async def test_script_sync_only_f3(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.21: das Skript (0.13) gleicht nur Format 3 ab (prefixes) – Einstellungen kommen nicht mit."""
    entry, _auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    now = int(time.time() * 1000)
    ch = [{"unit": "cfg/joyclub_special", "ts": now, "value": True}, {"unit": "f3/person/p:a", "ts": now, "value": True},
          {"unit": "f3/person/p:a/typ", "ts": now, "value": "frau"}]
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync(ch)))).json())
    assert all(r["accepted"] for r in ans["results"])
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync([], prefixes=["f3/"])))).json())
    assert sorted(i["unit"] for i in ans["items"]) == ["f3/person/p:a", "f3/person/p:a/typ"]
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync([])))).json())
    assert "cfg/joyclub_special" in {i["unit"] for i in ans["items"]}


async def test_script_format2_rejected(hass: HomeAssistant, hass_client_no_auth, monkeypatch) -> None:
    """0.21: alte Skripte schicken Format 2 – abgewiesen (410), Format 3 und Einstellungen gehen weiter."""
    import custom_components.swinger_companion as sc

    monkeypatch.setattr(sc, "FORMAT2_SCRIPT_LOCKED", True)
    entry, _auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    r = await client.post(url, json=encrypt(key, _payload()))
    assert r.status == 410 and decrypt(key, await r.json())["error"] == "format2"
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _sync([{"unit": "f3/person/p:b", "ts": 5, "value": True}])))).json())
    assert ans["results"][0]["accepted"]


async def test_f3_media_upload_and_get(hass: HomeAssistant, hass_client_no_auth, tmp_path) -> None:
    """0.21: Dateien von Format 3 in Stücken hoch (SHA-256 geprüft), Fingerabdrücke zurück, Vorschaubild und Datei abholen."""
    import base64
    import hashlib
    from io import BytesIO

    from PIL import Image

    entry, auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    buf = BytesIO()
    Image.new("RGB", (40, 30), (200, 10, 10)).save(buf, "PNG")
    raw = buf.getvalue()
    sha = hashlib.sha256(raw).hexdigest()

    async def call(**kw):
        return decrypt(key, await (await client.post(url, json=encrypt(key, {"format": "swinger-companion", "v": 1, **kw}))).json())

    first = await call(kind="f3have", shas=[sha])
    assert first.get("have") == [], first
    half = len(raw) // 2
    r = await call(kind="f3put", sha=sha, mime="image/png", size=len(raw), off=0, data=base64.b64encode(raw[:half]).decode())
    assert r == {"ok": True, "next": half}
    r = await call(kind="f3put", sha=sha, mime="image/png", size=len(raw), off=0, data=base64.b64encode(raw[:half]).decode())
    assert r["next"] == half, "doppelt geschicktes Stück: dort weitermachen"
    r = await call(kind="f3put", sha=sha, mime="image/png", size=len(raw), off=half, data=base64.b64encode(raw[half:]).decode())
    assert r["ok"] and r["done"] and r["px"] == 1200 and len(r["dhash"]) == 16
    assert (await call(kind="f3have", shas=[sha, "0" * 64]))["have"] == [sha]
    r = await call(kind="f3get", sha=sha)
    assert base64.b64decode(r["data"]) == raw and r["mime"] == "image/png"
    r = await call(kind="f3get", sha=sha, w=160)
    assert r["mime"] == "image/jpeg" and base64.b64decode(r["data"])[:2] == b"\xff\xd8"
    # falscher Inhalt
    bad = await call(kind="f3put", sha="1" * 64, mime="image/png", size=3, off=0, data=base64.b64encode(b"abc").decode())
    assert bad["ok"] is False and "SHA-256" in bad["error"]
    # JOY+ findet die Datei über /v1/media
    assert (await client.get(f"{API}/media/{sha}", headers=auth)).status == 200


async def test_konto_kind_registers_account(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.21: kind "konto" macht ein Konto bekannt (Gerät), ohne Termine oder Nachrichten."""
    entry, _auth = await _setup(hass)
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    body = {"format": "swinger-companion", "v": 1, "kind": "konto", "platform": "eronity", "account": {"nick": "Hase"}}
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, body))).json())
    assert ans == {"ok": False, "retry": True}
    await hass.async_block_till_done()
    assert any(s.title == "Hase@eroNity" for s in hass.config_entries.async_get_entry(entry.entry_id).subentries.values())
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, body))).json())
    assert ans == {"ok": True}
