import pytest
"""Prüfdatensätze des AWO-Faktors (awo_check_v1, awo_write_v1)."""

import json
import time
from pathlib import Path

from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.swinger_companion import app_config as ac
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN
from custom_components.swinger_companion.data import decrypt, encrypt

from .test_integration import _entry, _payload

pytestmark = pytest.mark.usefixtures("format2_open")  # 0.21: Format 2 der alten Fickliste (JOY+)


# Werkswerte, wie das Userscript sie liefert (SC.Regeln.load() und die JOYclub-Gruppen)
FIX = json.loads((Path(__file__).parent / "cfg_fixture.json").read_text())


async def _setup(hass: HomeAssistant):
    await async_setup_component(hass, "http", {})
    entry = await _entry(hass)
    clients = hass.data[DOMAIN]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    return entry, {"Authorization": f"Bearer {token}"}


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
    assert {"pair_v1", "awo_check_v1", "awo_write_v1"} <= set((await r.json())["capabilities"])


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
