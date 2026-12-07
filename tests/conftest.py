"""Fixtures."""

import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/ from this repository."""
    yield


@pytest.fixture(autouse=True)
def _device_info_attrs(monkeypatch):
    """Ältere HA-Testpakete liefern DeviceInfo als dict; die Integration liest es (wie ab HA 2026.12) über Attribute."""
    from types import SimpleNamespace

    from custom_components.swinger_companion import entity

    orig = entity.person_device

    def wrap(entry):
        info = orig(entry)
        return SimpleNamespace(**info) if isinstance(info, dict) else info

    monkeypatch.setattr(entity, "person_device", wrap)
    yield


@pytest.fixture
def format2_open(monkeypatch):
    """0.21: Skripte dürfen keine Fickliste Format 2 mehr schicken. Tests der alten Verarbeitung (für JOY+) öffnen sie."""
    import custom_components.swinger_companion as sc

    monkeypatch.setattr(sc, "FORMAT2_SCRIPT_LOCKED", False)
