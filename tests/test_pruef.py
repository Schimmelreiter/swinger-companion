"""Prüfläufe: Paare zweier Konten (0.18.1)."""

from custom_components.swinger_companion.pruef import PruefStore


def test_paar_rollen_und_felder():
    s = PruefStore(None)
    a = s.handle({"op": "start", "platform": "poppen", "ich": {"uid": "1", "nick": "A"}, "partner": {"uid": "2", "nick": "B"}})
    assert a["rolle"] == "A"
    pid = a["paar"]["id"]
    # das Gegenkonto übernimmt dasselbe Paar als B
    b = s.handle({"op": "start", "platform": "poppen", "ich": {"uid": "2"}, "partner": {"uid": "1"}})
    assert b["rolle"] == "B" and b["paar"]["id"] == pid
    # ein drittes Mal: neues Paar (B ist schon da)
    c = s.handle({"op": "start", "platform": "poppen", "ich": {"uid": "2"}, "partner": {"uid": "1"}})
    assert c["rolle"] == "A" and c["paar"]["id"] != pid
    assert s.handle({"op": "set", "id": pid, "feld": "A_getan", "wert": [{"at": 1}, None]})["ok"]
    assert s.handle({"op": "get", "id": pid})["paar"]["felder"]["A_getan"] == [{"at": 1}, None]
    assert not s.handle({"op": "set", "id": pid, "feld": "irgendwas", "wert": 1})["ok"]


def test_plattform_und_nick_schluessel():
    s = PruefStore(None)
    a = s.handle({"op": "start", "platform": "eronity", "ich": {"nick": "Eins"}, "partner": {"nick": "Zwei"}})
    other = s.handle({"op": "start", "platform": "joyclub", "ich": {"nick": "zwei"}, "partner": {"nick": "eins"}})
    assert other["rolle"] == "A"                       # andere Plattform: eigenes Paar
    b = s.handle({"op": "start", "platform": "eronity", "ich": {"nick": "zwei"}, "partner": {"nick": "EINS"}})
    assert b["rolle"] == "B" and b["paar"]["id"] == a["paar"]["id"]
    assert not s.handle({"op": "start", "platform": "eronity", "ich": {"nick": "x"}, "partner": {"nick": "X"}})["ok"]
    assert s.handle({"op": "konten", "platform": "poppen"}) == {"ok": True, "konten": []}


def test_bestaetigungen():
    s = PruefStore(None)
    k = "poppen|Sperren|1>2"
    s.handle({"op": "melden", "platform": "poppen", "eintraege": [{"key": k, "teil": "tun", "ergebnis": "ok"}, {"key": k, "teil": "zurueck", "ergebnis": "ok"}]})
    assert s.handle({"op": "bestaetigt", "platform": "poppen"})["keys"] == []          # Gegenprobe fehlt noch
    s.handle({"op": "melden", "platform": "poppen", "eintraege": [{"key": k, "teil": "gegenprobe", "ergebnis": "beobachtet"}]})
    assert s.handle({"op": "bestaetigt", "platform": "poppen"})["keys"] == [k]
    s.handle({"op": "melden", "platform": "poppen", "eintraege": [{"key": k, "teil": "gegenprobe", "ergebnis": "fehler"}]})
    assert s.handle({"op": "bestaetigt", "platform": "poppen"})["keys"] == []
    s.handle({"op": "melden", "platform": "poppen", "eintraege": [{"key": "poppen|lesen|1|Likes", "teil": "lesen", "ergebnis": "ok"},
                                                                  {"key": "joyclub|lesen|1|X", "teil": "lesen", "ergebnis": "ok"}]})
    assert s.handle({"op": "bestaetigt", "platform": "poppen"})["keys"] == ["poppen|lesen|1|Likes"]   # fremde Plattform ignoriert
    s.handle({"op": "zuruecksetzen"})
    assert s.handle({"op": "bestaetigt", "platform": "poppen"})["keys"] == []
