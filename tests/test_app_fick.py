"""0.11.0: Fickliste und Medien für JOY+ (fickliste_v1, media_v1, media_thumbs)."""

import hashlib
from io import BytesIO

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from PIL import Image

from custom_components.swinger_companion import pic_dir
from custom_components.swinger_companion.const import CONF_KEY, CONF_WEBHOOK_ID, DOMAIN
from custom_components.swinger_companion.data import decrypt, encrypt

from .test_integration import _entry, _payload

API = "/api/swinger_companion/v1"


@pytest.fixture(autouse=True)
def _no_device_info(monkeypatch):
    monkeypatch.setattr("custom_components.swinger_companion.async_person_device", lambda hass, entry: "dev")


def _jpeg() -> bytes:
    out = BytesIO()
    Image.new("RGB", (800, 600), (200, 30, 30)).save(out, "JPEG")
    return out.getvalue()


async def test_fickliste_media_upsert(hass: HomeAssistant, hass_client_no_auth) -> None:
    await async_setup_component(hass, "http", {})
    entry = await _entry(hass)
    clients = hass.data[DOMAIN]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    auth = {"Authorization": f"Bearer {token}"}
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    persons = _payload()["persons"]
    persons[0].update({"pics": [{"k": "joyclub-1", "pf": "joyclub", "at": 1}],
                       "meets": [{"id": "m1", "date": "2026-11-01", "time": "21:00", "club": "Club Y"}], "notes": "Alt"})
    assert (await client.post(url, json=encrypt(key, _payload(persons=persons)))).status == 200
    await hass.async_block_till_done()

    # ein gespeichertes Bild (wie vom Skript geschickt)
    raw = _jpeg()
    d = entry.runtime_data.data
    rel = d.add_pic("j:1", "joyclub-1", "image/jpeg", len(raw), __import__("datetime").datetime.now())
    path = pic_dir(hass, entry) / rel
    await hass.async_add_executor_job(lambda: (path.parent.mkdir(parents=True, exist_ok=True), path.write_bytes(raw)))
    sha = hashlib.sha256(raw).hexdigest()

    assert (await client.get(f"{API}/fickliste")).status == 401
    r = await client.get(f"{API}/fickliste", headers=auth, params={"account": "123"})
    first = await r.json()
    assert [i["id"] for i in first["items"]] == ["j:1", "p:7", "j:3"]
    lisa = first["items"][0]
    assert lisa["person_id"] == entry.entry_id and lisa["status"] == "want" and lisa["note"] == "Alt"
    assert lisa["meets"][0]["club"] == "Club Y" and lisa["source"] == "joyclub"
    assert lisa["media"] == []  # Prüfsumme wird erst im Hintergrund gerechnet
    await hass.async_block_till_done()
    r = await client.get(f"{API}/fickliste", headers=auth, params={"since": first["rev"]})
    second = await r.json()
    assert [i["id"] for i in second["items"]] == ["j:1"]  # nur der geänderte Eintrag
    assert second["items"][0]["avatar"] == sha and second["items"][0]["media"][0]["origin"] == "joyclub"
    etag = r.headers["ETag"]
    assert (await client.get(f"{API}/fickliste", headers={**auth, "If-None-Match": etag})).status == 304
    assert (await (await client.get(f"{API}/fickliste", headers=auth, params={"account": "niemand"})).json())["items"] == []

    # Medien
    r = await client.get(f"{API}/media/{sha}", headers=auth)
    assert r.status == 200 and await r.read() == raw
    r = await client.get(f"{API}/media/{sha}", headers=auth, params={"w": "300"})
    small = await r.read()
    assert r.status == 200 and r.content_type == "image/jpeg"
    assert max(Image.open(BytesIO(small)).size) == 320
    assert (await client.get(f"{API}/media/{'0' * 64}", headers=auth)).status == 404
    assert (await client.get(f"{API}/media/kaputt", headers=auth)).status == 400

    # Schreiben: Status, Anmerkung, Treffen, App-Feld
    rev = second["rev"]
    body = {"items": [{"id": "j:1", "base_rev": rev, "status": "done", "note": "Neu",
                       "meets": [{"id": "m1", "date": "2026-11-01"}, {"date": "2026-12-05", "time": "20:00", "club": "Club Z"}]}]}
    r = await client.post(f"{API}/fickliste/upsert", headers=auth, json=body)
    assert r.status == 200
    ans = await r.json()
    it = ans["items"][0]
    assert it["status"] == "done" and it["note"] == "Neu" and it["pending"] is True and "rating" not in it
    assert [m["club"] for m in it["meets"]] == ["Club Y", "Club Z"] and it["rev"] > rev
    pend = d.pending()[0]
    assert pend["status"] == "done" and pend["notes"] == "Neu" and pend["meets"][0]["club"] == "Club Z"
    ans = await (await client.get(f"{API}/fickliste", headers=auth, params={"since": rev})).json()
    # Konflikt: Status seit base_rev geändert → 409 für den Status, der eigene Name wird trotzdem übernommen
    r = await client.post(f"{API}/fickliste/upsert", headers=auth,
                          json={"items": [{"id": "j:1", "base_rev": rev, "status": "no", "alias": "Lisa B."}]})
    assert r.status == 409
    c = (await r.json())["items"][0]
    assert c["conflicts"] == ["status"] and c["status"] == "done" and c["alias"] == "Lisa B."
    # auf dem aktuellen Stand geht es
    r = await client.post(f"{API}/fickliste/upsert", headers=auth, json={"items": [{"id": "j:1", "base_rev": c["rev"], "status": "no"}]})
    assert r.status == 200 and (await r.json())["items"][0]["status"] == "no"
    r = await client.post(f"{API}/fickliste/upsert", headers=auth, json={"items": [{"id": "j:1", "status": "vielleicht"}]})
    assert r.status == 422
    r = await client.post(f"{API}/fickliste/upsert", headers=auth, json={"items": [{"id": "gibtsnicht", "status": "no"}]})
    assert (await r.json())["unknown"] == ["gibtsnicht"]
    assert (await client.post(f"{API}/fickliste/delete", headers=auth, json={})).status == 501

    # Eintrag verschwindet aus der Liste des Skripts → Löschmarke
    rev = ans["rev"]
    ans2 = decrypt(key, await (await client.post(url, json=encrypt(key, _payload(persons=persons[:2])))).json())
    assert ans2["ok"]
    r = await client.get(f"{API}/fickliste", headers=auth, params={"since": rev})
    items = (await r.json())["items"]
    assert {"id": "j:3", "person_id": entry.entry_id, "deleted": True, "rev": items[-1]["rev"]} in items
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert {"fickliste_v1", "media_v1", "media_thumbs"} <= set(info["capabilities"])


async def test_create_from_app(hass: HomeAssistant, hass_client_no_auth) -> None:
    await async_setup_component(hass, "http", {})
    entry = await _entry(hass)
    clients = hass.data[DOMAIN]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    auth = {"Authorization": f"Bearer {token}"}
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    assert (await client.post(url, json=encrypt(key, _payload()))).status == 200
    await hass.async_block_till_done()
    up = f"{API}/fickliste/upsert"
    new = {"id": "j:4242", "create": {"source": "joyclub", "ext_id": "4242", "name": "NeuesPaar",
                                      "url": "https://www.joyclub.de/profile/4242.neuespaar.html"},
           "status": "want", "alias": "Die Neuen", "note": "aus JOY+"}
    # unvollständiges oder fremdes create → 422; unbekanntes Konto → Person unklar
    bad = dict(new, create=dict(new["create"], source="xhamster"))
    assert (await client.post(up, headers=auth, params={"account": "123"}, json={"items": [bad]})).status == 422
    assert (await client.post(up, headers=auth, params={"account": "123"},
                              json={"items": [dict(new, create={"source": "joyclub", "ext_id": "4242"})]})).status == 422
    assert (await client.post(up, headers=auth, params={"account": "niemand"}, json={"items": [new]})).status == 422
    r = await client.post(up, headers=auth, params={"account": "123"}, json={"items": [new]})
    assert r.status == 200
    it = (await r.json())["items"][0]
    assert it["id"] == "j:4242" and it["name"] == "NeuesPaar" and it["status"] == "want" and it["alias"] == "Die Neuen"
    assert it["pending"] is True and it["source"] == "joyclub" and it["ext_id"] == "4242"
    # idempotent: noch einmal anlegen (zweites Handy) ändert nur, was anders ist
    r = await client.post(up, headers=auth, params={"account": "123"}, json={"items": [dict(new, status=None)]})
    assert (await r.json())["items"][0]["status"] is None
    # im Lesen sichtbar, im HA-Sensor noch nicht
    items = (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]
    assert "j:4242" in [i["id"] for i in items]
    # das Skript bekommt den Auftrag samt create; nach Meldung + Quittung ist es ein normaler Eintrag
    persons = _payload()["persons"]
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _payload(persons=persons)))).json())
    ch = next(c for c in ans["changes"] if c["id"] == "j:4242")
    assert ch["create"]["ext_id"] == "4242" and ch["status"] is None and ch["notes"] == "aus JOY+"
    persons.append({"id": "j:4242", "status": None, "main": {"pf": "joyclub", "uid": "4242", "nick": "NeuesPaar"}, "notes": "aus JOY+"})
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _payload(persons=persons, ack=[{"id": "j:4242", "rev": ch["rev"]}])))).json())
    assert not [c for c in ans["changes"] if c["id"] == "j:4242"]
    items = (await (await client.get(f"{API}/fickliste", headers=auth)).json())["items"]
    assert [i["pending"] for i in items if i["id"] == "j:4242"] == [False]
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert "fickliste_write_v2" in info["capabilities"]


async def test_create_poppen_from_app(hass: HomeAssistant, hass_client_no_auth) -> None:
    """0.15 (fickliste_write_v3): poppen-Einträge aus POP+ anlegen (p:<uid>)."""
    await async_setup_component(hass, "http", {})
    entry = await _entry(hass)
    clients = hass.data[DOMAIN]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    auth = {"Authorization": f"Bearer {token}"}
    client = await hass_client_no_auth()
    url, key = f"/api/webhook/{entry.data[CONF_WEBHOOK_ID]}", entry.data[CONF_KEY]
    assert (await client.post(url, json=encrypt(key, _payload()))).status == 200
    await hass.async_block_till_done()
    up = f"{API}/fickliste/upsert"
    new = {"id": "p:8194027", "create": {"source": "poppen", "ext_id": "8194027", "name": "Neue Leute"}, "status": "want"}
    for bad in (dict(new, id="j:8194027"), dict(new, create=dict(new["create"], ext_id="abc")),
                dict(new, create=dict(new["create"], url="https://www.joyclub.de/x"))):
        assert (await client.post(up, headers=auth, params={"account": "123"}, json={"items": [bad]})).status == 422
    r = await client.post(up, headers=auth, params={"account": "123"}, json={"items": [new]})
    assert r.status == 200
    it = (await r.json())["items"][0]
    assert it["id"] == "p:8194027" and it["source"] == "poppen" and it["ext_id"] == "8194027" and it["pending"] is True
    ans = decrypt(key, await (await client.post(url, json=encrypt(key, _payload()))).json())
    ch = next(c for c in ans["changes"] if c["id"] == "p:8194027")
    assert ch["create"] == {"source": "poppen", "ext_id": "8194027", "name": "Neue Leute",
                            "url": "https://www.poppen.de/p/neue%20leute"}
    info = await (await client.get(f"{API}/info", headers=auth)).json()
    assert {"fickliste_write_v2", "fickliste_write_v3"} <= set(info["capabilities"])
