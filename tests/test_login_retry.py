"""A rejected JOYclub login is retried; the repair appears only when it lasts."""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed

from custom_components.swinger_companion import konto as konto_mod
from custom_components.swinger_companion.const import DOMAIN
from custom_components.swinger_companion.joy.api import JoyclubAuthError
from custom_components.swinger_companion.konto import ISSUE_COOKIE, Diagnose, Konto


def _konto(hass: HomeAssistant) -> Konto:
    k = Konto.__new__(Konto)
    k.hass = hass
    k.entry = SimpleNamespace(async_create_background_task=lambda h, coro, name: h.async_create_task(coro))
    k.entry_id = "sub1"
    k.title = "Test@JOYclub"
    k.platform = "joyclub"
    k.options = {"ssoautoid": "x", "mode": "pull"}
    k.diag_pull = Diagnose.from_dict(None)
    k.client = k.events = k.clubmail = None
    k.login_problem = False
    k._login_fehlschlaege = 0
    k._login_retry = None
    k._on_change = []
    k.geaendert = lambda: None
    return k


def _issue(hass):
    return ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_COOKIE.format("sub1"))


async def test_rejected_login_is_retried_and_reported_late(hass: HomeAssistant) -> None:
    k = _konto(hass)
    login = AsyncMock(side_effect=JoyclubAuthError("Login did not result in a session"))
    with (
        patch.object(konto_mod, "quellen_fuer", return_value=(False, True)),
        patch.object(konto_mod, "JoyclubClient", return_value=SimpleNamespace(login=login)),
        patch.object(konto_mod, "async_create_clientsession"),
    ):
        await k.async_pull_start()
        assert login.await_count == 1 and k.login_problem and _issue(hass) is None
        start = dt_util.utcnow()
        for minutes in (1, 6, 16, 31):  # retries after 1, 5, 10, 15 minutes
            async_fire_time_changed(hass, start + timedelta(minutes=minutes, seconds=1))
            await hass.async_block_till_done()
        assert login.await_count == 5
        assert _issue(hass) is not None
        await k.async_pull_stop()


async def test_success_removes_a_repair_of_an_earlier_instance(hass: HomeAssistant) -> None:
    ir.async_create_issue(hass, DOMAIN, ISSUE_COOKIE.format("sub1"), is_fixable=False,
                          severity=ir.IssueSeverity.WARNING, translation_key="cookie_abgelaufen")
    k = _konto(hass)  # a new instance after a reload: no problem flag
    k.pull_ok(clubmail={"unread_conversation_count": 0})
    assert _issue(hass) is None


async def test_missing_cookie_is_reported_at_once(hass: HomeAssistant) -> None:
    k = _konto(hass)
    k.options = {"mode": "pull"}
    with patch.object(konto_mod, "quellen_fuer", return_value=(False, True)):
        await k.async_pull_start()
    assert _issue(hass) is not None
