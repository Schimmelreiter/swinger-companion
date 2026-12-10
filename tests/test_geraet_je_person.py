"""0.25: ein gemeinsames Gerät je Person; Name ohne eigenen Namen, „(Er)“/„(Sie)“ bei Paar-Konten."""

from custom_components.swinger_companion.entity import PERSON_PRE, fick_device, person_ident
from custom_components.swinger_companion.f3fick import _geraetename


def test_geraetename_einzel_und_paar():
    einzel = [{"id": "joyclub:1", "personen": ["p:a"]}]
    paar = [{"id": "joyclub:2", "personen": ["p:a", "p:b"]}]
    assert _geraetename("lisa", {"typ": "frau"}, einzel) == "lisa"
    assert _geraetename("paar", {"typ": "mann"}, paar) == "paar (Er)"
    assert _geraetename("paar", {"typ": "frau"}, paar) == "paar (Sie)"
    assert _geraetename("paar", {"typ": ""}, paar) == "paar"


def test_gemeinsames_geraet_fuer_alle_eigenen_personen():
    class E:
        def __init__(self, i):
            self.entry_id = i

    p = {"id": "p:a", "name": "Kim (lisa)", "geraet": "lisa", "profiles": []}
    a, b = fick_device(E("e1"), p), fick_device(E("e2"), p)
    get = lambda info, k: info.get(k) if isinstance(info, dict) else getattr(info, k)  # noqa: E731
    assert get(a, "identifiers") == get(b, "identifiers") == {person_ident("p:a")}
    assert person_ident("p:a")[1] == PERSON_PRE + "p:a"
    assert get(a, "name") == "lisa"   # nicht der eigene Name einer eigenen Person
