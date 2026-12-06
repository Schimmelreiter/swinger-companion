"""0.9.0: Kopplung der App JOY+ (pair_v1) und /v1/info."""

from unittest.mock import patch

from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.swinger_companion import app_api
from custom_components.swinger_companion.const import DOMAIN

from .test_integration import _entry

PAIR = "/api/swinger_companion/app/pair"
INFO = "/api/swinger_companion/v1/info"
QR = "/api/swinger_companion/pair/qr"


async def _setup(hass: HomeAssistant):
    await async_setup_component(hass, "http", {})
    await _entry(hass)
    return hass.data[DOMAIN]["app_clients"]


def _code(uri: str) -> str:
    return uri.split("code=", 1)[1].split("&", 1)[0]


async def test_pair_redeem_info_and_revoke(hass: HomeAssistant, hass_client_no_auth) -> None:
    clients = await _setup(hass)
    calls = async_mock_service(hass, "notify", "mobile_app_test")
    res = await hass.services.async_call(DOMAIN, "pair_app", {"notify_target": "mobile_app_test", "label": "Handy"},
                                         blocking=True, return_response=True)
    assert res["notified"] is True and res["expires_in"] == 300
    assert res["uri"].startswith("joyplus://pair?v=1&code=")
    assert calls[0].data["data"] == {"clickAction": res["uri"], "tag": "joyplus_pair"}
    code = _code(res["uri"])
    assert len(code) == 26  # 128 Bit base32

    client = await hass_client_no_auth()
    qr = await client.get(QR, params={"code": code})
    assert qr.status == 200 and qr.content_type == "image/png"
    assert (await qr.read())[:4] == b"\x89PNG"

    body = {"code": code, "device_name": "S24 Ultra", "app_version": "0.3",
            "accounts": [{"slot": 1, "joy_user_id": 4711, "name": "TestNick"}]}
    r = await client.post(PAIR, json=body)
    assert r.status == 200
    ans = await r.json()
    assert ans["schema_version"] == 1 and "pair_v1" in ans["capabilities"]
    token, cid = ans["token"], ans["client_id"]
    stored = clients.clients[cid]
    assert stored["device_name"] == "S24 Ultra" and stored["label"] == "Handy"
    assert token not in str(stored)  # nur der Hash ist gespeichert

    # einmal einlösbar, danach weder Kopplung noch QR-Code
    assert (await client.post(PAIR, json=body)).status == 410
    assert (await client.get(QR, params={"code": code})).status == 404

    assert (await client.get(INFO)).status == 401
    assert (await client.get(INFO, headers={"Authorization": "Bearer falsch"})).status == 401
    r = await client.get(INFO, headers={"Authorization": f"Bearer {token}"})
    assert r.status == 200
    info = await r.json()
    assert "sync_v1" in info["capabilities"] and "config_v1" not in info["capabilities"] and info["version"] and info["rev"] == 0

    assert clients.revoke([cid]) == 1
    assert (await client.get(INFO, headers={"Authorization": f"Bearer {token}"})).status == 401


async def test_code_expires_and_bad_requests(hass: HomeAssistant, hass_client_no_auth) -> None:
    clients = await _setup(hass)
    res = await hass.services.async_call(DOMAIN, "pair_app", {}, blocking=True, return_response=True)
    assert res["notified"] is False  # ohne Ziel nur die Meldung mit QR-Code
    code = _code(res["uri"])
    client = await hass_client_no_auth()
    assert (await client.post(PAIR, data="kein json")).status == 400
    with patch.object(app_api.time, "monotonic", return_value=app_api.time.monotonic() + 301):
        assert not clients.code_valid(code)
        assert (await client.post(PAIR, json={"code": code})).status == 410
    assert (await client.get(QR, params={"code": "FALSCH"})).status == 404


async def test_unknown_notify_target_still_shows_qr(hass: HomeAssistant) -> None:
    await _setup(hass)
    res = await hass.services.async_call(DOMAIN, "pair_app", {"notify_target": "notify.gibtsnicht"},
                                         blocking=True, return_response=True)
    assert res["notified"] is False


async def test_options_flow_lists_and_revokes_apps(hass: HomeAssistant) -> None:
    clients = await _setup(hass)
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    code = clients.new_code("Tablet")
    _token, cid = clients.redeem(code, {"device_name": "Tab"})
    res = await hass.config_entries.options.async_init(entry.entry_id)
    assert "revoke_apps" in res["data_schema"].schema
    assert "Tab (Tablet)" in res["description_placeholders"]["apps"]
    await hass.config_entries.options.async_configure(res["flow_id"], {"renew": False, "revoke_apps": [cid]})
    assert cid not in clients.clients


async def test_options_flow_shows_pairing_qr(hass: HomeAssistant, hass_client_no_auth) -> None:
    clients = await _setup(hass)
    calls = async_mock_service(hass, "notify", "mobile_app_handy")
    entry = hass.config_entries.async_entries(DOMAIN)[0]
    res = await hass.config_entries.options.async_init(entry.entry_id)
    assert "pair_app" in res["data_schema"].schema
    res = await hass.config_entries.options.async_configure(res["flow_id"], {"renew": False, "pair_app": True})
    assert res["step_id"] == "pair"
    ph = res["description_placeholders"]
    assert ph["link"].startswith("joyplus://pair?v=1&code=") and ph["qr"].startswith(QR + "?code=")
    code = _code(ph["link"])
    assert clients.code_valid(code)
    client = await hass_client_no_auth()
    assert (await client.get(ph["qr"])).status == 200
    res = await hass.config_entries.options.async_configure(res["flow_id"], {"notify_target": "mobile_app_handy"})
    assert res["type"] == "create_entry"
    assert calls[0].data["data"]["clickAction"] == ph["link"]
