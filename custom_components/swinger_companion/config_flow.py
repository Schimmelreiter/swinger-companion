"""Config flow: one entry per person; its accounts are subentries (they also add themselves when a script sends)."""

from __future__ import annotations

import secrets
from typing import Any

import voluptuous as vol
from homeassistant.components import webhook
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    OptionsFlow,
    SubentryFlowResult,
)
from homeassistant.core import callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import selector
from homeassistant.helpers.network import NoURLAvailableError, get_url

import aiohttp
from homeassistant.helpers.aiohttp_client import async_create_clientsession

from .const import (
    ANSWER_ASK,
    ANSWER_NO,
    ANSWER_YES,
    CONF_ABBREVIATIONS,
    CONF_BOOKMARKED,
    CONF_CANCELLED,
    CONF_CLEAN_TITLE,
    CONF_CLUBMAIL_MINUTES,
    CONF_COOKIE_FILE,
    CONF_DEFAULT_HOURS,
    CONF_DESCRIPTION,
    CONF_FLARESOLVERR,
    CONF_INVITE,
    CONF_KEY,
    CONF_MODE,
    CONF_NICK,
    CONF_PERSON,
    CONF_PLATFORM,
    CONF_SCAN_HOURS,
    CONF_SIGN,
    CONF_SSOAUTOID,
    CONF_SYNC,
    CONF_TARGET,
    CONF_UID,
    CONF_WAITLIST,
    CONF_WEBHOOK_ID,
    DEFAULT_ABBREVIATIONS,
    DEFAULT_CLUBMAIL_MINUTES,
    DEFAULT_DEFAULT_HOURS,
    DEFAULT_SCAN_HOURS,
    DESCRIPTION_FULL,
    DESCRIPTION_SHORT,
    DOMAIN,
    MODE_BOTH,
    MODE_PULL,
    MODE_PUSH,
    PLATFORM_NAMES,
    SUBENTRY_ACCOUNT,
)
from .data import new_key
from .joy.api import JoyclubAuthError, JoyclubClient, JoyclubError
from .joy.cookies import CookieFileError, async_resolve

_COOKIES = selector.TextSelector(selector.TextSelectorConfig(multiline=True))
_EMAILS = selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.EMAIL, multiple=True))
_URL = selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.URL))
_MULTI = selector.TextSelector(selector.TextSelectorConfig(multiline=True))
COOKIES_FIELD = "cookies"  # Eingabe: Cookie-Export, Wert von SSOAUTOID oder Pfad zu einer Cookie-Datei


def _auswahl(options: list[str], key: str) -> selector.SelectSelector:
    return selector.SelectSelector(selector.SelectSelectorConfig(options=options, translation_key=key, mode=selector.SelectSelectorMode.DROPDOWN))


def _stunden(lo: int, hi: int) -> selector.NumberSelector:
    return selector.NumberSelector(selector.NumberSelectorConfig(min=lo, max=hi, step=1, mode=selector.NumberSelectorMode.BOX))


async def _login_pruefen(hass, sso: str, flaresolverr: str | None) -> str:
    """Einmal anmelden; gibt die Mitgliedsnummer zurück. Wirft JoyclubAuthError/JoyclubError."""
    client = JoyclubClient(async_create_clientsession(hass, cookie_jar=aiohttp.CookieJar()), sso.strip(), flaresolverr or None)
    await client.login()
    return client.user_id or ""


def script_address(hass, entry: ConfigEntry) -> str:
    """What goes into the userscript: webhook address, key after '#' (the fragment never leaves the browser)."""
    try:
        base = get_url(hass, prefer_external=True, allow_cloud=True)
    except NoURLAvailableError:
        base = "https://<home-assistant>"
    return f"{base}{webhook.async_generate_path(entry.data[CONF_WEBHOOK_ID])}#{entry.data[CONF_KEY]}"


class SwingerCompanionConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            name = str(user_input[CONF_PERSON]).strip()
            if not name:
                errors[CONF_PERSON] = "empty"
            else:
                await self.async_set_unique_id(name.lower())
                self._abort_if_unique_id_configured()
                return self.async_create_entry(title=name, data={
                    CONF_PERSON: name, CONF_WEBHOOK_ID: webhook.async_generate_id(),
                    CONF_KEY: new_key(), CONF_SIGN: secrets.token_hex(16)})
        return self.async_show_form(step_id="user", data_schema=vol.Schema({vol.Required(CONF_PERSON): str}), errors=errors)

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return AddressFlow()

    @classmethod
    @callback
    def async_get_supported_subentry_types(cls, config_entry: ConfigEntry) -> dict[str, type[ConfigSubentryFlow]]:
        return {SUBENTRY_ACCOUNT: AccountFlow}


def _app_label(client: dict[str, Any]) -> str:
    seen = str(client.get("last_seen") or "")[:16].replace("T", " ")
    name = client.get("device_name") or "JOY+"
    if client.get("label"):
        name = f"{name} ({client['label']})"
    return f"{name} – zuletzt {seen} UTC" if seen else name


class AddressFlow(OptionsFlow):
    """Shows the address for the userscripts; can also issue a new one (old scripts then stop sending)."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        clients = self.hass.data.get(DOMAIN, {}).get("app_clients")
        if user_input is not None:
            if user_input.get("renew"):
                self.hass.config_entries.async_update_entry(self.config_entry, data={
                    **self.config_entry.data, CONF_WEBHOOK_ID: webhook.async_generate_id(), CONF_KEY: new_key()})
            if clients is not None and user_input.get("revoke_apps"):
                clients.revoke(list(user_input["revoke_apps"]))
            if clients is not None and user_input.get("pair_app"):
                return await self.async_step_pair()
            return self.async_create_entry(data={})
        schema: dict[Any, Any] = {vol.Optional("renew", default=False): bool}
        if clients is not None:
            # 0.11.1: JOY+ koppeln – QR-Code im nächsten Schritt
            schema[vol.Optional("pair_app", default=False)] = bool
        apps = {cid: _app_label(c) for cid, c in (clients.clients if clients is not None else {}).items()}
        if apps:
            # 0.9: gekoppelte JOY+-Geräte, einzeln widerrufbar
            schema[vol.Optional("revoke_apps", default=[])] = cv.multi_select(apps)
        return self.async_show_form(
            step_id="init", data_schema=vol.Schema(schema),
            description_placeholders={"address": script_address(self.hass, self.config_entry),
                                      "apps": ", ".join(apps.values()) or "–"})


    async def async_step_pair(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """0.11.1: QR-Code zum Koppeln von JOY+ (5 Minuten gültig); auf Wunsch als Benachrichtigung ans Handy."""
        from .app_api import CODE_TTL, async_notify_pair, new_pairing, notify_targets

        if user_input is not None and getattr(self, "_pair_uri", None):
            if target := user_input.get("notify_target"):
                await async_notify_pair(self.hass, target, self._pair_uri)
            return self.async_create_entry(data={})
        _code, self._pair_uri, qr = new_pairing(self.hass, self.config_entry.title)
        targets = notify_targets(self.hass)
        schema: dict[Any, Any] = {}
        if targets:
            schema[vol.Optional("notify_target")] = selector.SelectSelector(selector.SelectSelectorConfig(
                options=targets, mode=selector.SelectSelectorMode.DROPDOWN))
        return self.async_show_form(step_id="pair", data_schema=vol.Schema(schema), description_placeholders={
            "qr": qr, "link": self._pair_uri, "minutes": str(CODE_TTL // 60)})


class AccountFlow(ConfigSubentryFlow):
    """Add an account by hand (normally it appears by itself when its script sends for the first time)."""

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        if user_input is not None:
            pf, nick, uid = user_input[CONF_PLATFORM], str(user_input[CONF_NICK]).strip(), str(user_input.get(CONF_UID) or "").strip()
            key = f"{pf}:{uid or nick.lower()}"
            entry = self._get_entry()
            if any(s.unique_id == key for s in entry.subentries.values()):
                return self.async_abort(reason="already_configured")
            return self.async_create_entry(title=f"{nick or uid}@{PLATFORM_NAMES[pf]}", unique_id=key,
                                           data={CONF_PLATFORM: pf, CONF_NICK: nick, CONF_UID: uid})
        return self.async_show_form(step_id="user", data_schema=vol.Schema({
            vol.Required(CONF_PLATFORM, default="joyclub"): selector.SelectSelector(selector.SelectSelectorConfig(
                options=list(PLATFORM_NAMES), translation_key="platform", mode=selector.SelectSelectorMode.DROPDOWN)),
            vol.Required(CONF_NICK): str,
            vol.Optional(CONF_UID, default=""): str,
        }))

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """0.7: Einstellungen eines Kontos – JOYclub: Push/Pull, Login-Cookie; JOYclub und poppen.de: Zielkalender."""
        entry, sub = self._get_entry(), self._get_reconfigure_subentry()
        pf = sub.data.get(CONF_PLATFORM)
        if pf not in ("joyclub", "poppen"):
            return self.async_abort(reason="nothing_to_configure")
        errors: dict[str, str] = {}
        data = dict(sub.data)
        if user_input is not None:
            ui = dict(user_input)
            cookies = str(ui.pop(COOKIES_FIELD, "") or "").strip()
            if pf == "joyclub" and cookies:
                try:
                    sso, path = await async_resolve(self.hass, cookies)
                except CookieFileError:
                    errors[COOKIES_FIELD] = "cookie_file"
                else:
                    if not sso:
                        errors[COOKIES_FIELD] = "no_cookie"
                    else:
                        try:
                            uid = await _login_pruefen(self.hass, sso, ui.get(CONF_FLARESOLVERR))
                        except JoyclubAuthError:
                            errors["base"] = "invalid_auth"
                        except JoyclubError:
                            errors["base"] = "cannot_connect"
                        else:
                            if sub.data.get(CONF_UID) and uid and str(uid) != str(sub.data[CONF_UID]):
                                errors["base"] = "wrong_account"
                            data[CONF_SSOAUTOID], data[CONF_COOKIE_FILE] = sso, path or ""
            if pf == "joyclub" and ui.get(CONF_MODE) in (MODE_PULL, MODE_BOTH) and not (data.get(CONF_SSOAUTOID) or data.get(CONF_COOKIE_FILE)) \
                    and not errors:
                errors[COOKIES_FIELD] = "cookie_needed"
            if ui.get(CONF_SYNC) and not ui.get(CONF_TARGET):
                errors[CONF_TARGET] = "target_needed"
            if not errors:
                for k in (CONF_DEFAULT_HOURS, CONF_SCAN_HOURS, CONF_CLUBMAIL_MINUTES):
                    if k in ui:
                        ui[k] = int(ui[k])
                data.update(ui)
                return self.async_update_and_abort(entry, sub, data=data)
        felder: dict[Any, Any] = {}
        if pf == "joyclub":
            felder |= {
                vol.Required(CONF_MODE, default=data.get(CONF_MODE, MODE_PUSH)): _auswahl([MODE_PUSH, MODE_PULL, MODE_BOTH], "mode"),
                vol.Optional(COOKIES_FIELD): _COOKIES,
                vol.Optional(CONF_FLARESOLVERR, default=data.get(CONF_FLARESOLVERR, "")): _URL,
                vol.Required(CONF_SCAN_HOURS, default=data.get(CONF_SCAN_HOURS, DEFAULT_SCAN_HOURS)): _stunden(1, 48),
                vol.Required(CONF_CLUBMAIL_MINUTES, default=data.get(CONF_CLUBMAIL_MINUTES, DEFAULT_CLUBMAIL_MINUTES)): _stunden(5, 240),
            }
        felder |= {
            vol.Required(CONF_SYNC, default=data.get(CONF_SYNC, False)): bool,
            vol.Optional(CONF_TARGET, description={"suggested_value": data.get(CONF_TARGET)}): selector.EntitySelector(
                selector.EntitySelectorConfig(domain="calendar")),
            vol.Required(CONF_WAITLIST, default=data.get(CONF_WAITLIST, False)): bool,
            vol.Required(CONF_BOOKMARKED, default=data.get(CONF_BOOKMARKED, ANSWER_NO)): _auswahl([ANSWER_YES, ANSWER_NO, ANSWER_ASK], "answer"),
            vol.Required(CONF_CANCELLED, default=data.get(CONF_CANCELLED, ANSWER_ASK)): _auswahl([ANSWER_YES, ANSWER_NO, ANSWER_ASK], "answer"),
            vol.Optional(CONF_INVITE, description={"suggested_value": data.get(CONF_INVITE) or []}): _EMAILS,
            vol.Required(CONF_DESCRIPTION, default=data.get(CONF_DESCRIPTION, DESCRIPTION_SHORT)): _auswahl([DESCRIPTION_SHORT, DESCRIPTION_FULL], "description"),
            vol.Required(CONF_CLEAN_TITLE, default=data.get(CONF_CLEAN_TITLE, True)): bool,
            vol.Optional(CONF_ABBREVIATIONS, default=data.get(CONF_ABBREVIATIONS, DEFAULT_ABBREVIATIONS)): _MULTI,
            vol.Required(CONF_DEFAULT_HOURS, default=data.get(CONF_DEFAULT_HOURS, DEFAULT_DEFAULT_HOURS)): _stunden(1, 24),
        }
        return self.async_show_form(step_id="reconfigure", data_schema=vol.Schema(felder), errors=errors,
                                    description_placeholders={"konto": sub.title,
                                                              "cookie": "eingetragen" if data.get(CONF_SSOAUTOID) else "fehlt"})
