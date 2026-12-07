"""0.22: Event-Historie (f3/party/…): Übernahme aus den Terminen, Stand je Konto, Gästeliste vor/ab Beginn."""

from __future__ import annotations

from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any

from homeassistant.util import dt as dt_util

from custom_components.swinger_companion import f3
from custom_components.swinger_companion.app_sync import SyncHub, f3_view
from custom_components.swinger_companion.joy import parser
from custom_components.swinger_companion.partys import PartyHistorie, gaeste_mischen
from custom_components.swinger_companion.termine import END_DEFAULT, END_PLATFORM, Termin

T0 = dt_util.as_local(datetime(2027, 3, 12, 19, 0, tzinfo=dt_util.UTC))


def termin(eid="111", status="registered", start=T0, end=None, src=END_PLATFORM, platform="joyclub", gaeste=None) -> Termin:
    return Termin(event_id=eid, url=f"https://www.joyclub.de/event/{eid}.html" if platform == "joyclub" else "https://www.poppen.de/e/x",
                  status=status, title="BIG LOVER", start=start, end=end or start + timedelta(hours=6), end_source=src,
                  location="Club", city="Stadt", platform=platform, gaeste=gaeste)


class FakeClient:
    def __init__(self) -> None:
        self.listen: list[list[dict[str, Any]]] = []
        self.calls = 0

    async def guests_graph(self, event_id: str) -> list[dict[str, Any]]:
        self.calls += 1
        return self.listen.pop(0)


def konto(uid: str, termine: list[Termin], voll=True, client=None, platform="joyclub", mode="both") -> SimpleNamespace:
    return SimpleNamespace(platform=platform, options={"uid": uid}, mode=mode, client=client, last_update_success=voll,
                           alle_termine={t.event_id: t for t in termine})


def g(n=None, t="Mann", a=(50,), anon=False):
    x = {"t": t, "a": list(a)}
    if n:
        x["n"], x["l"] = n, f"https://www.joyclub.de/profile/1.{n.lower()}.html"
    if anon:
        x["anon"] = True
    return x


async def test_party_mit_staenden_und_gaesteliste() -> None:
    hub = SyncHub(None)
    c = FakeClient()
    a = konto("1", [termin(status="registered")], client=c)
    b = konto("2", [termin(status="bookmarked")])
    h = PartyHistorie(hub, lambda: [a, b])
    # zwei Tage vorher: noch nichts
    assert await h.async_lauf(T0 - timedelta(days=2)) == 0
    # am Partytag: Party, Stand je Konto, Gästeliste (vor Beginn: ersetzt)
    c.listen = [[g("Anna"), g("Bernd"), g(anon=True, t="Paar", a=(40, 42))], [g("Anna")]]
    await h.async_lauf(T0 - timedelta(hours=5))
    p = f3_view(hub)["party"]["joyclub:111"]
    assert p["name"] == "BIG LOVER" and p["link"] == "https://www.joyclub.de/event/111.html" and p["club"] == "Club"
    assert p["konten"] == {"joyclub:1": "registered", "joyclub:2": "bookmarked"}
    assert [x.get("n") for x in p["gaeste"]] == ["Anna", "Bernd", None]
    # vor Beginn ersetzt: Bernd und das anonyme Paar abgemeldet (30 Minuten später)
    await h.async_lauf(T0 - timedelta(hours=4))
    assert [x.get("n") for x in f3_view(hub)["party"]["joyclub:111"]["gaeste"]] == ["Anna"]
    # ab Beginn nur ergänzen: Anna fliegt raus, Clara kommt dazu → beide bleiben
    c.listen = [[g("Clara")]]
    await h.async_lauf(T0 + timedelta(hours=1))
    assert [x.get("n") for x in f3_view(hub)["party"]["joyclub:111"]["gaeste"]] == ["Anna", "Clara"]
    # nach dem Ende: eingefroren, Party bleibt (Konten standen am Ende noch darauf)
    a.alle_termine = {}
    b.alle_termine = {}
    c.listen = [[g("Dora")]]
    await h.async_lauf(T0 + timedelta(hours=7))
    p = f3_view(hub)["party"]["joyclub:111"]
    assert p["konten"] == {"joyclub:1": "registered", "joyclub:2": "bookmarked"}
    assert [x.get("n") for x in p["gaeste"]] == ["Anna", "Clara"] and c.calls == 3


async def test_abgemeldet_vor_dem_ende_und_ohne_ende() -> None:
    hub = SyncHub(None)
    a = konto("1", [termin(eid="222", src=END_DEFAULT, end=T0 + timedelta(hours=4))])
    b = konto("2", [termin(eid="222", status="waitlist", src=END_DEFAULT, end=T0 + timedelta(hours=4))], voll=False)
    h = PartyHistorie(hub, lambda: [a, b])
    await h.async_lauf(T0 - timedelta(hours=1))
    p = f3_view(hub)["party"]["joyclub:222"]
    assert p["ende"] == (T0 + timedelta(hours=8)).isoformat(), "Ende unbekannt: Beginn + 8 h"
    assert p["konten"] == {"joyclub:1": "registered", "joyclub:2": "waitlist"}
    # A meldet sich vor dem Ende ab (vollständiger Stand), B liefert nur einen unvollständigen Stand
    a.alle_termine, b.alle_termine = {}, {}
    await h.async_lauf(T0 + timedelta(hours=2))
    assert f3_view(hub)["party"]["joyclub:222"]["konten"] == {"joyclub:2": "waitlist"}
    # B ebenfalls vollständig ohne die Party: nach dem Ende ist die Party weg
    b.last_update_success = True
    await h.async_lauf(T0 + timedelta(hours=3))
    await h.async_lauf(T0 + timedelta(hours=11))
    assert "joyclub:222" not in f3_view(hub)["party"]


async def test_poppen_gaeste_vom_skript() -> None:
    hub = SyncHub(None)
    t = termin(eid="poppen:77", platform="poppen", gaeste=[g("Emil")])
    a = konto("9", [t], platform="poppen", mode="push")
    h = PartyHistorie(hub, lambda: [a])
    await h.async_lauf(T0 - timedelta(hours=2))
    p = f3_view(hub)["party"]["poppen:77"]
    assert p["konten"] == {"poppen:9": "registered"} and p["gaeste"][0]["n"] == "Emil"


def test_gaeste_mischen_anonyme_zaehlen() -> None:
    alt = [g(anon=True, t="Paar", a=(40, 42)), g(anon=True, t="Paar", a=(40, 42))]
    assert len(gaeste_mischen(alt, [g(anon=True, t="Paar", a=(40, 42))], True)) == 2
    assert len(gaeste_mischen(alt, [g(anon=True, t="Paar", a=(40, 42))] * 3, True)) == 3
    assert len(gaeste_mischen(alt, [], False)) == 0


def test_gast_aus_graphql_und_pruefung() -> None:
    assert parser.guest_from_graph({"__typename": "RegularEventGuestView", "guestId": 5, "name": "Anna B", "registrationGender": "COUPLE",
                                    "age": 40, "agePartner": 44}) == {"t": "Paar", "a": [40, 44], "n": "Anna B", "l": "https://www.joyclub.de/profile/5.annab.html"}
    assert parser.guest_from_graph({"__typename": "AnonymousEventGuestView", "registrationGender": "MALE", "age": 50}) == {"t": "Mann", "a": [50], "anon": True}
    assert parser.guest_from_graph({"__typename": "ExternalEventGuestView", "registrationGender": "FEMALE", "age": 30})["t"] == "Frau (extern)"
    assert f3.check("f3/party/joyclub:1/konto/joyclub:2", "waitlist") == "waitlist"
    for unit, bad in (("f3/party/joyclub:1/konto/joyclub:2", "done"), ("f3/party/joyclub:1/gaeste", [{"t": "Mann", "l": "http://x"}]),
                      ("f3/party/joyclub:1/link", "http://x")):
        try:
            f3.check(unit, bad)
            raise AssertionError(unit)
        except f3.F3Error:
            pass
    assert f3.max_bytes("f3/party/joyclub:1/gaeste", 1) > 128 * 1024


class FakeAbruf(FakeClient):
    async def guests_graph(self, event_id: str):
        if event_id in ("404", "405"):
            from custom_components.swinger_companion.joy.api import JoyclubError
            raise JoyclubError("weg")
        return await super().guests_graph(event_id)

    async def event_details_graph(self, card):
        d = parser.EventDetails(title="KAI Party", start=T0 - timedelta(days=30), location_name="Club K", address="Club K, Weg 1, 52062 Aachen")
        if card.event_id in ("404", "405"):
            from custom_components.swinger_companion.joy.api import JoyclubError
            raise JoyclubError("weg")
        return d

    async def event_details(self, card):   # Webseite (Rückfall)
        return await FakeAbruf.event_details_graph(self, card)

    async def guests_page(self, event_id, url=None):
        if event_id in ("404", "405"):
            from custom_components.swinger_companion.joy.api import JoyclubError
            raise JoyclubError("weg")
        return [g("Web")]


async def test_partys_nachtragen() -> None:
    from custom_components.swinger_companion.partys import async_nachtragen, zeile_lesen

    assert zeile_lesen("https://www.joyclub.de/event/123.kai.html wildschwein_ac") == {
        "link": "https://www.joyclub.de/event/123.kai.html", "pf": "joyclub", "eid": "123", "konto": "wildschwein_ac", "datum": None,
        "zeit": None, "club": "", "staende": []}
    assert zeile_lesen("https://www.poppen.de/e/x 24.12.2025 Club Z")["datum"] == "2025-12-24"
    assert zeile_lesen("keine Party") is None
    hub = SyncHub(None)
    c = FakeAbruf()
    c.listen = [[g("SizeQueenAC", t="Frau"), g("Fremd")], []]
    a = konto("1", [], client=c)
    a.options["nick"] = "SizeQueenAC"
    a.title = "SizeQueenAC@JOYclub"
    b = konto("2", [])
    b.options["nick"] = "Wildschwein_AC"
    b.title = "Wildschwein_AC@JOYclub"
    h = PartyHistorie(hub, lambda: [a, b])
    r = await async_nachtragen(h, ["https://www.joyclub.de/event/123.kai.html", "https://www.joyclub.de/event/124.x.html wildschwein_ac",
                                   "https://www.joyclub.de/event/404.weg.html 01.11.2026 Club Alt", "https://www.joyclub.de/event/405.weg.html", ""])
    P = f3_view(hub)["party"]
    assert P["joyclub:123"]["konten"] == {"joyclub:1": "registered"}, "eigener Nick in der Gästeliste"
    assert P["joyclub:123"]["wo"] == "Aachen" and P["joyclub:123"]["club"] == "Club K" and len(P["joyclub:123"]["gaeste"]) == 2
    assert P["joyclub:124"]["konten"] == {"joyclub:2": "registered"}, "angegebenes Konto"
    assert P["joyclub:404"]["club"] == "Club Alt" and P["joyclub:404"]["start"].startswith("2026-11-01") and "konten" not in P["joyclub:404"]
    assert "joyclub:405" not in P and r[3]["ergebnis"].startswith("nicht übernommen")
    # ein späterer Lauf löscht nachgetragene alte Partys ohne Konto nicht
    await h.async_lauf(dt_util.now())
    assert "joyclub:404" in f3_view(hub)["party"]


async def test_partys_nachtragen_gesamtliste() -> None:
    """0.22.2: Gesamtliste mit Kopfzeile – Stand je Konto aus den Spalten, Probelauf, Vorhandenes bleibt."""
    from custom_components.swinger_companion.partys import async_nachtragen, kopf_lesen, zeile_lesen

    kopf = "# Je Zeile: Link Datum [Uhrzeit] | KontoA | KontoB – nicht angemeldet = gemerkt (Vorgabe)"
    assert kopf_lesen(kopf) == ["KontoA", "KontoB"] and kopf_lesen("# nur Text") is None
    x = zeile_lesen("https://www.joyclub.de/event/7.x.html 2024-07-26 20:14 | gemerkt | angemeldet")
    assert x["datum"] == "2024-07-26" and x["zeit"] == "20:14" and x["staende"] == ["gemerkt", "angemeldet"] and x["konto"] == ""
    hub = SyncHub(None)
    a = konto("1", [])
    a.options["nick"], a.title = "KontoA", "KontoA@JOYclub"
    b = konto("2", [])
    b.options["nick"], b.title = "KontoB", "KontoB@JOYclub"
    h = PartyHistorie(hub, lambda: [a, b])
    zeilen = [kopf, "# Kommentar", "https://www.joyclub.de/event/7.x.html 2024-07-26 20:14 | gemerkt | angemeldet",
              "https://www.joyclub.de/event/8.y.html 2024-08-01 | warteliste | unsinn"]
    r = await async_nachtragen(h, zeilen, probelauf=True, pause=0)
    assert f3_view(hub)["party"] == {} and r[0]["ergebnis"].startswith("Probelauf: neu"), "Probelauf schreibt nichts"
    assert len(r) == 2, "Kopf- und Kommentarzeilen sind keine Partys"
    r = await async_nachtragen(h, zeilen, pause=0)
    P = f3_view(hub)["party"]
    assert P["joyclub:7"]["konten"] == {"joyclub:1": "bookmarked", "joyclub:2": "registered"}
    assert P["joyclub:7"]["start"].startswith("2024-07-26T20:14")
    assert P["joyclub:8"]["konten"] == {"joyclub:1": "waitlist"} and any("unsinn" in t for t in r[1]["hinweise"])
    # zweiter Lauf: nichts mehr zu tun; ein abweichender Stand überschreibt nicht
    r = await async_nachtragen(h, [kopf, "https://www.joyclub.de/event/7.x.html 2024-07-26 | angemeldet | angemeldet"], pause=0)
    assert f3_view(hub)["party"]["joyclub:7"]["konten"]["joyclub:1"] == "bookmarked"
    assert r[0]["ergebnis"] == "unverändert" and any("bleibt" in t for t in r[0]["hinweise"])
    # Stände ohne Kopfzeile: Hinweis statt Raten
    r = await async_nachtragen(h, ["https://www.joyclub.de/event/9.z.html 2024-09-01 | angemeldet"], pause=0)
    assert "konten" not in f3_view(hub)["party"]["joyclub:9"] and any("Kopfzeile" in t for t in r[0]["hinweise"])


async def test_partys_nachtragen_anderes_konto() -> None:
    """0.22.2: ignoriert der Veranstalter das erste Konto, fragt HA das nächste – zuerst das laut Liste angemeldete."""
    from custom_components.swinger_companion.joy.api import JoyclubError
    from custom_components.swinger_companion.partys import async_nachtragen

    class Gesperrt(FakeAbruf):
        async def event_details_graph(self, card):
            raise JoyclubError("GetEventConsumerView: OrganiserIgnoresActor")

        async def guests_graph(self, event_id):
            raise JoyclubError("GetEventGuestListQuery: OrganiserIgnoresActor")

    gesperrt, frei = Gesperrt(), FakeAbruf()
    frei.listen = [[g("Fremd")], [g("Fremd")]]
    a = konto("1", [], client=gesperrt)
    a.options["nick"], a.title = "KontoA", "KontoA@JOYclub"
    b = konto("2", [], client=frei)
    b.options["nick"], b.title = "KontoB", "KontoB@JOYclub"
    h = PartyHistorie(SyncHub(None), lambda: [a, b])
    kopf = "# Link Datum | KontoA | KontoB"
    # KontoB laut Liste angemeldet → wird zuerst gefragt, KontoA gar nicht
    r = await async_nachtragen(h, [kopf, "https://www.joyclub.de/event/1.x.html 2024-01-01 | gemerkt | angemeldet"], pause=0)
    assert r[0]["abgerufen_von"] == "KontoB" and r[0]["name"] == "KAI Party" and r[0]["gaeste"] == 1 and not r[0]["hinweise"]
    # beide nur gemerkt: KontoA zuerst (Reihenfolge der Konten), scheitert → KontoB
    r = await async_nachtragen(h, [kopf, "https://www.joyclub.de/event/2.y.html 2024-01-02 | gemerkt | gemerkt"], pause=0)
    assert r[0]["abgerufen_von"] == "KontoB" and r[0]["name"] == "KAI Party" and not r[0]["hinweise"]



async def test_partys_nachtragen_web_rueckfall() -> None:
    """0.22.3: sperrt GraphQL die Party für alle Konten, kommen Angaben und Gästeliste von der Webseite."""
    from custom_components.swinger_companion.joy.api import JoyclubError
    from custom_components.swinger_companion.partys import async_nachtragen

    class AlterGesperrt(FakeAbruf):
        async def event_details_graph(self, card):
            raise JoyclubError("GetEventConsumerView: EventAccessRestrictedByAge")

        async def guests_graph(self, event_id):
            raise JoyclubError("GetEventGuestListQuery: EventAccessRestrictedByAge")

    a = konto("1", [], client=AlterGesperrt())
    a.options["nick"], a.title = "KontoA", "KontoA@JOYclub"
    h = PartyHistorie(SyncHub(None), lambda: [a])
    r = await async_nachtragen(h, ["https://www.joyclub.de/event/1.x.html"], pause=0)
    assert r[0]["abgerufen_von"] == "Web KontoA" and r[0]["name"] == "KAI Party" and r[0]["gaeste"] == 1 and not r[0]["hinweise"]


def test_gaeste_karten() -> None:
    """Karten der Gästeliste von der Webseite (guests_scroll_data) → Gäste wie aus GraphQL."""
    karte = lambda innen: f'<li class="date_card col-lg-3" data-card-id=""><div class="ha_2">{innen}</div></li>'
    html = (karte('<a class="card normal" href="https://www.joyclub.de/my/123.anna_b.html"><strong>Anna_B</strong>'
                  '<div class="user_card_footer_line_one"><span>57 Jahre&nbsp;<j-gender-icon universal-gender="2"></j-gender-icon></span></div></a>')
            + karte('<div class="user_card_footer_line_one">Paar (Anonym) 45 + 48 Jahre <j-gender-icon universal-gender="3"></j-gender-icon></div>')
            + karte('<div class="user_card_footer_line_one">3 Männer (Extern)</div>')
            + karte('<a class="card" href="https://www.joyclub.de/club/9.shop.html"><strong>Shop</strong></a>'))
    gs = [x for _k, x in parser.guest_cards(html)]
    assert gs == [{"t": "Frau", "a": [57], "n": "Anna_B", "l": "https://www.joyclub.de/profile/123.anna_b.html"},
                  {"t": "Paar", "a": [45, 48], "anon": True},
                  {"t": "Mann (extern)", "a": [], "anon": True}]


async def test_gastbilder(tmp_path) -> None:
    """0.22.5: Vorschaubilder der Gäste – Adresse aus Karte/GraphQL, einmal laden, 120 px JPEG, b = SHA-256."""
    import io

    from PIL import Image

    from custom_components.swinger_companion.f3media import F3Media
    from custom_components.swinger_companion.gastbilder import GastBilder, bild_schluessel

    url = "https://image-user.feig-partner.de/u-1/1-1/bild.jpg?cache=abc"
    karte = ('<li class="date_card"><a class="card" href="https://www.joyclub.de/my/5.eva.html"><img alt="" class="core-img" '
             f'data-src="{url}" src="/img/_.gif"/><strong>Eva</strong><div>30 Jahre <j-gender-icon universal-gender="2"></j-gender-icon></div></a></li>')
    assert parser.guest_cards(karte)[0][1]["_bild"] == url
    node = {"__typename": "RegularEventGuestView", "guestId": 5, "name": "Eva", "registrationGender": "FEMALE", "age": 30,
            "avatar": {"__typename": "ImageUIData", "system_image": None,
                       "webp_image_source_set": {"source_list": [{"resource_path": url, "width": 720}, {"resource_path": url, "width": 120}]}}}
    assert parser.guest_from_graph(node)["_bild"] == url
    assert bild_schluessel("https://evil.example/x.jpg") is None and bild_schluessel(url) == "image-user.feig-partner.de/u-1/1-1/bild.jpg"

    roh = io.BytesIO()
    Image.new("RGB", (720, 540), (200, 10, 10)).save(roh, "JPEG")
    f3m = F3Media(None, tmp_path)

    class HassFake:
        async def async_add_executor_job(self, fn, *a):
            return fn(*a)

    gb = GastBilder(None, f3m)
    gb.hass = HassFake()
    geladen = []

    async def laden(u):
        geladen.append(u)
        return roh.getvalue(), ""

    gb._laden = laden
    gaeste = [{"t": "Frau", "a": [30], "n": "Eva", "_bild": url}, {"t": "Mann", "a": [40], "anon": True}]
    assert await gb.zuordnen([dict(g) for g in gaeste], probelauf=True) == {"vorhanden": 0, "geladen": 1, "fehlt": 0} and not geladen
    z = await gb.zuordnen(gaeste)
    assert z["geladen"] == 1 and "_bild" not in gaeste[0] and len(gaeste[0]["b"]) == 64
    with Image.open(f3m.path(gaeste[0]["b"])) as im:
        assert max(im.size) == 120 and im.format == "JPEG"
    # dieselbe Adresse (anderer cache-Wert): nicht noch einmal laden
    zweite = [{"t": "Frau", "a": [30], "n": "Eva", "_bild": url.replace("abc", "neu")}]
    assert (await gb.zuordnen(zweite))["vorhanden"] == 1 and len(geladen) == 1 and zweite[0]["b"] == gaeste[0]["b"]
    assert f3.check("f3/party/joyclub:1/gaeste", gaeste)[0]["b"] == gaeste[0]["b"]
    # ab Beginn: ein alter Eintrag ohne Bild bekommt das Bild des neuen
    alt = [{"t": "Frau", "a": [30], "n": "Eva", "l": "https://www.joyclub.de/profile/5.eva.html"}]
    neu = [dict(alt[0], b=gaeste[0]["b"])]
    assert gaeste_mischen(alt, neu, True) == neu


async def test_gaesteliste_am_partytag_ueber_die_webseite() -> None:
    """0.23: sperrt GraphQL die Party, holt HA die Gästeliste am Partytag über die Webseite."""
    from custom_components.swinger_companion.joy.api import JoyclubError

    class Gesperrt(FakeClient):
        async def guests_graph(self, event_id):
            raise JoyclubError("GetEventGuestListQuery: EventAccessRestrictedByAge")

        async def guests_page(self, event_id, url=None):
            self.calls += 1
            return [g("Web"), g(anon=True, t="Paar", a=(40, 41))]

    c = Gesperrt()
    a = konto("1", [termin(status="registered")], client=c)
    hub = SyncHub(None)
    h = PartyHistorie(hub, lambda: [a])
    await h.async_lauf(T0 - timedelta(hours=5))
    assert [x.get("n") for x in f3_view(hub)["party"]["joyclub:111"]["gaeste"]] == ["Web", None] and c.calls == 1



async def test_gastbilder_wiederholen_und_gruende(monkeypatch) -> None:
    """0.23: bei 429 erneut versuchen; ein endgültiger Fehler steht mit Grund im Ergebnis."""
    from custom_components.swinger_companion import gastbilder as gbm

    antworten = {"a": [429, 200], "b": [404]}

    class Antwort:
        def __init__(self, status):
            self.status, self.headers = status, {"Content-Type": "image/jpeg"}
            self.content = self

        async def iter_chunked(self, n):
            for teil in (b"x", b"y"):   # in Stücken – das ganze Bild zählt
                yield teil

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

    class Sitzung:
        def get(self, url, timeout=None):
            return Antwort(antworten[url.rsplit("/", 1)[-1]].pop(0))

    monkeypatch.setattr(gbm, "async_get_clientsession", lambda hass: Sitzung())
    monkeypatch.setattr(gbm, "VERSUCHE", (0, 0, 0, 0))

    class F3M:
        base = None

        def info(self, sha):
            return None

    gb = gbm.GastBilder(None, F3M())
    assert await gb._laden("https://image-user.feig-partner.de/x/a") == (b"xy", "")
    assert await gb._laden("https://image-user.feig-partner.de/x/b") == (None, "HTTP 404")
