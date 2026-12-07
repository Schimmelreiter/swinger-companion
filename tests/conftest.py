"""Fixtures."""

import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/ from this repository."""
    yield


@pytest.fixture
def format2_open(monkeypatch):
    """0.21: Skripte dürfen keine Fickliste Format 2 mehr schicken. Tests der alten Verarbeitung (für JOY+) öffnen sie."""
    import custom_components.swinger_companion as sc

    monkeypatch.setattr(sc, "FORMAT2_SCRIPT_LOCKED", False)
