"""Problem je JOYclub-Konto mit Abruf durch Home Assistant: Login-Cookie abgelaufen oder abgelehnt."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import SCConfigEntry
from .entity import KontoEntity
from .termine import quellen_fuer


async def async_setup_entry(hass: HomeAssistant, entry: SCConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    for k in (entry.runtime_data.konten or {}).values():
        if k.platform == "joyclub":
            async_add_entities([LoginProblem(entry, k)], config_subentry_id=k.entry_id)


class LoginProblem(KontoEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, entry, konto) -> None:
        super().__init__(entry, konto, "login_problem")

    @property
    def available(self) -> bool:
        return quellen_fuer(self.konto.mode)[1]

    @property
    def is_on(self) -> bool:
        return bool(self.konto.login_problem)

    @property
    def extra_state_attributes(self) -> dict:
        return {"fehler": self.konto.diag_pull.fehler or None}
