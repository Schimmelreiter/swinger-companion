"""0.22: Event-Historie (``f3/party/…``, docs/FORMAT3.md „Event-Historie“).

Eine Party je ``<pf>:<event-id>``, gemeinsam für alle eigenen Konten; je Konto nur der eigene Stand (angemeldet,
Warteliste, gemerkt). Ab dem Partytag (24 h vor Beginn) bis zum Ende hält Home Assistant den Eintrag aktuell:

* Name, Club, Ort, Beginn, Ende und Link aus den Terminen der Konten (Push und Pull);
* der Stand je Konto – verschwindet die Party vor ihrem Ende aus einem vollständigen Stand des Kontos, fällt der Stand
  weg (abgemeldet/entmerkt); nach dem Ende bleibt alles, wie es war;
* die Gästeliste (JOYclub: Abruf durch HA, poppen.de: vom Skript geschickt): vor Beginn ersetzt, zwischen Beginn und
  Ende nur ergänzt (Veranstalter streichen manchmal Gäste nachträglich), danach eingefroren.

Ist das Ende unbekannt, gilt Beginn + 8 h. Steht nach dem Ende kein eigenes Konto mehr auf der Party, wird sie gelöscht.
In der Seite (Userscript/App) wird die Historie nicht angezeigt; sie dient zum Vervollständigen von Treffen.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterable
from datetime import datetime, timedelta
import hashlib
import json
import logging
import re
from typing import Any

from homeassistant.util import dt as dt_util

from . import f3
from .const import CONF_NICK, CONF_UID
from .joy import parser
from .joy.api import JoyclubError
from .termine import END_DEFAULT, STATUSES, Termin, quellen_fuer

_LOGGER = logging.getLogger(__name__)

VORLAUF = timedelta(hours=24)          # ab dem Partytag
NACHLAUF = timedelta(hours=2)          # Termine nach dem Ende noch zuordnen (Stand je Konto)
STANDARD_DAUER = timedelta(hours=8)    # Ende unbekannt
GAESTE_ALLE = timedelta(minutes=30)    # Gästeliste höchstens so oft abrufen
WER = "HA Event-Historie"


def party_id(t: Termin) -> str:
    return t.event_id if ":" in t.event_id else f"{t.platform}:{t.event_id}"


def party_ende(t: Termin) -> datetime:
    return t.end if t.end_source != END_DEFAULT and t.end > t.start else t.start + STANDARD_DAUER


def konto_f3_id(k: Any) -> str | None:
    uid = str((getattr(k, "options", {}) or {}).get(CONF_UID) or "").strip()
    return f"{k.platform}:{uid}" if k.platform and uid else None


def _gast_schluessel(g: dict[str, Any]) -> str:
    return g.get("l") or json.dumps([g.get("n"), g.get("t"), g.get("a"), bool(g.get("anon"))], ensure_ascii=False)


def gaeste_mischen(alt: list[dict[str, Any]], neu: list[dict[str, Any]], ab_beginn: bool) -> list[dict[str, Any]]:
    """Vor Beginn gilt die neue Liste; ab Beginn kommen nur neue Gäste dazu. Anonyme Gäste ohne Namen sind nicht
    unterscheidbar: ab Beginn bleibt je Art (Typ, Alter) die größere Anzahl."""
    if not ab_beginn:
        return list(neu)
    # 0.22.5: ein Vorschaubild, das der alte Eintrag noch nicht hat, kommt dazu
    bilder = {_gast_schluessel(g): g["b"] for g in neu if g.get("b")}
    out = [dict(g, b=bilder[k]) if not g.get("b") and (k := _gast_schluessel(g)) in bilder else g for g in alt]
    anzahl_alt: dict[str, int] = {}
    for g in alt:
        anzahl_alt[_gast_schluessel(g)] = anzahl_alt.get(_gast_schluessel(g), 0) + 1
    gesehen: dict[str, int] = {}
    for g in neu:
        k = _gast_schluessel(g)
        gesehen[k] = gesehen.get(k, 0) + 1
        if gesehen[k] > anzahl_alt.get(k, 0):
            out.append(g)
    return out


def _zeit(v: Any) -> datetime | None:
    return dt_util.parse_datetime(str(v)) if v else None


class PartyHistorie:
    """Hält ``f3/party/…`` aktuell (aus den Terminen aller Konten)."""

    def __init__(self, hub: Any, konten: Callable[[], Iterable[Any]], bilder: Any = None) -> None:
        self.hub = hub
        self.konten = konten
        self.bilder = bilder   # 0.22.5: GastBilder (Vorschaubilder der Gäste als Dateien) oder None
        self._gaeste_at: dict[str, datetime] = {}
        self._ts = 0   # Zeitstempel je Lauf streng steigend (zwei Läufe in derselben Millisekunde)

    def _view(self) -> dict[str, dict[str, Any]]:
        return f3.view(self.hub.persons.get(f3.F3_PID) or {})["party"]

    async def async_lauf(self, now: datetime | None = None) -> int:
        """Ein Durchgang; Ergebnis: Zahl der geschriebenen Einheiten."""
        now = now or dt_util.now()
        V = self._view()
        ch: list[tuple[str, Any]] = []   # (unit, wert) – wert None = löschen
        aktiv: dict[str, tuple[Termin, list[tuple[Any, str, str]]]] = {}
        gesehen_je_konto: dict[str, set[str]] = {}
        konten = [k for k in self.konten() if k.platform in ("joyclub", "poppen")]
        for k in konten:
            kid = konto_f3_id(k)
            if not kid:
                continue
            ids: set[str] = gesehen_je_konto.setdefault(kid, set())
            for t in (k.alle_termine or {}).values():
                if t.status not in STATUSES:
                    continue
                pid = party_id(t)
                ids.add(pid)
                if not t.start - VORLAUF <= now <= party_ende(t) + NACHLAUF:
                    continue
                eintrag = aktiv.setdefault(pid, (t, []))
                eintrag[1].append((k, kid, t.status))
        # 1. Angaben und Stand je Konto
        for pid, (t, teil) in aktiv.items():
            rec = V.get(pid) or {}
            if not rec:
                ch.append((f"f3/party/{pid}", True))
            werte = {"name": t.title, "club": t.location, "wo": t.city, "start": t.start.isoformat(),
                     "ende": party_ende(t).isoformat(), "link": t.url if t.url.startswith("https://") else ""}
            ende_alt = _zeit(rec.get("ende"))
            if ende_alt is not None and now > ende_alt:
                werte = {}   # nach dem Ende eingefroren
            for feld, wert in werte.items():
                if wert and rec.get(feld) != wert[:400]:
                    ch.append((f"f3/party/{pid}/{feld}", wert[:400]))
            if ende_alt is None or now <= ende_alt:
                for _k, kid, st in teil:
                    if (rec.get("konten") or {}).get(kid) != st:
                        ch.append((f"f3/party/{pid}/konto/{kid}", st))
        # 2. vor dem Ende abgemeldet/entmerkt: Stand des Kontos weg (nur bei vollständigem Stand des Kontos)
        voll = {konto_f3_id(k): k for k in konten if k.last_update_success}
        for pid, rec in V.items():
            ende = _zeit(rec.get("ende"))
            if ende is None or now > ende:
                continue
            for kid in list(rec.get("konten") or {}):
                if kid in voll and pid not in gesehen_je_konto.get(kid, set()):
                    ch.append((f"f3/party/{pid}/konto/{kid}", None))
        # 3. nach dem Ende ohne eigenes Konto: Party löschen
        for pid, rec in V.items():
            ende = _zeit(rec.get("ende"))
            # nur gerade beendete (nachgetragene ältere Partys ohne erkanntes Konto bleiben)
            if ende is not None and now > ende and now - ende < timedelta(days=1) and not rec.get("konten") and pid not in aktiv:
                ch.append((f"f3/party/{pid}", None))
        # 4. Gästeliste bis zum Ende
        for pid, (t, teil) in aktiv.items():
            ende = party_ende(t)
            ende_alt = _zeit((V.get(pid) or {}).get("ende"))
            if now > (ende_alt or ende):
                continue
            neu: list[dict[str, Any]] | None = None
            if pid.startswith("poppen:"):
                neu = next((tt.gaeste for tt in [t] if tt.gaeste is not None), None)
            elif now - self._gaeste_at.get(pid, datetime.min.replace(tzinfo=now.tzinfo)) >= GAESTE_ALLE:
                k = next((k for k, _kid, _st in teil if getattr(k, "client", None) is not None and quellen_fuer(k.mode)[1]), None)
                if k is not None:
                    self._gaeste_at[pid] = now
                    try:
                        neu = await k.client.guests_graph(t.event_id.split(":")[-1])
                    except JoyclubError as err:
                        _LOGGER.debug("Gästeliste %s: %s", pid, err)
                        # 0.23: von GraphQL gesperrte Party → über die Webseite (guests_scroll_data)
                        try:
                            neu = await k.client.guests_page(t.event_id.split(":")[-1], t.url or None)
                        except JoyclubError as err2:
                            _LOGGER.debug("Gästeliste %s (Web): %s", pid, err2)
            if neu is None:
                continue
            if self.bilder is not None:
                await self.bilder.zuordnen(neu)
            try:
                neu = f3.check(f"f3/party/{pid}/gaeste", neu)
            except f3.F3Error as err:
                _LOGGER.warning("Gästeliste %s nicht übernommen: %s", pid, err)
                continue
            alt = (V.get(pid) or {}).get("gaeste") or []
            gemischt = gaeste_mischen(alt, neu, now >= t.start)
            if gemischt != alt:
                ch.append((f"f3/party/{pid}/gaeste", gemischt))
        return self.schreiben(ch)

    def schreiben(self, ch: list[tuple[str, Any]]) -> int:
        """Änderungen (unit, wert | None = löschen) mit streng steigender Zeit in den Abgleich."""
        if not ch:
            return 0
        ts = max(int(dt_util.utcnow().timestamp() * 1000), self._ts + 1)
        self._ts = ts + len(ch)
        changes = [({"unit": u, "ts": ts + i, "deleted": True} if v is None else {"unit": u, "ts": ts + i, "value": v}) for i, (u, v) in enumerate(ch)]
        res = self.hub.put("", changes, WER, server_ms=ts + len(ch))
        fehler = [r for r in res if not r.get("accepted")]
        if fehler:
            _LOGGER.debug("Event-Historie: %d Einheiten nicht übernommen: %s", len(fehler), fehler[:3])
        return len(res) - len(fehler)


# ---------- Nachtragen vergangener Partys (Dienst ``partys_nachtragen``) ----------
_JOY_EVENT = re.compile(r"joyclub\.de/event/(\d+)")
_DATUM = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b")


_STAENDE = {"angemeldet": "registered", "registered": "registered", "warteliste": "waitlist", "waitlist": "waitlist",
            "gemerkt": "bookmarked", "bookmarked": "bookmarked"}
_ZEIT = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b")


def kopf_lesen(zeile: str) -> list[str] | None:
    """Kopfzeile einer Gesamtliste (``# … | KontoA | KontoB | KontoC …``) → Kontonamen der Spalten; sonst None."""
    z = zeile.strip()
    if not z.startswith("#") or "|" not in z:
        return None
    namen = [(t.strip().split() or [""])[0] for t in z.split("|")[1:]]
    return namen if all(namen) else None


def zeile_lesen(zeile: str) -> dict[str, Any] | None:
    """``<Link> [Konto] [Datum] [Uhrzeit] [Club …] [| Stand | Stand …]`` → {link, pf, eid, konto, datum, zeit, club,
    staende}; None ohne Link. ``staende``: die Spalten nach ``|`` (angemeldet, warteliste, gemerkt) in der Reihenfolge
    der Kopfzeile."""
    vorne, *spalten = zeile.split("|")
    staende = [(t.strip().split() or [""])[0].lower() for t in spalten]
    teile = vorne.strip().split()
    link = next((t for t in teile if t.startswith("https://")), "")
    if not link:
        return None
    rest = [t for t in teile if t != link]
    datum = None
    text = " ".join(rest)
    if m := _DATUM.search(text):
        y, mo, d = (m.group(1), m.group(2), m.group(3)) if m.group(1) else (m.group(6), m.group(5), m.group(4))
        datum = f"{int(y):04d}-{int(mo):02d}-{int(d):02d}"
        text = (text[:m.start()] + text[m.end():]).strip()
    zeit = None
    if datum and (m := _ZEIT.search(text)):
        zeit = f"{int(m.group(1)):02d}:{m.group(2)}"
        text = (text[:m.start()] + text[m.end():]).strip()
    konto, club = "", ""
    if text:
        erstes, _, rest_text = text.partition(" ")
        konto, club = erstes, rest_text.strip()
    if m := _JOY_EVENT.search(link):
        return {"link": link.split("#")[0], "pf": "joyclub", "eid": m.group(1), "konto": konto, "datum": datum, "zeit": zeit,
                "club": club, "staende": staende}
    pf = "poppen" if "poppen.de" in link else re.sub(r"[^a-z0-9]", "", (re.search(r"https://(?:www\.)?([^./]+)", link) or [None, "web"])[1].lower())[:16] or "web"
    eid = "u:" + hashlib.sha256(link.encode()).hexdigest()[:16]
    return {"link": link.split("#")[0], "pf": pf, "eid": eid, "konto": konto, "datum": datum, "zeit": zeit, "club": club,
            "staende": staende}


def _ort_aus_anschrift(adresse: str) -> str:
    letzte = (adresse or "").split(",")[-1].strip()
    return re.sub(r"^\d{4,5}\s*", "", letzte)


async def async_nachtragen(historie: PartyHistorie, zeilen: list[str], probelauf: bool = False,
                           pause: float = 1.0) -> list[dict[str, Any]]:
    """Vergangene Partys (Links) in die Historie: Angaben und Gästeliste über den Abruf eines JOYclub-Kontos, eigener
    Stand aus den Spalten einer Gesamtliste (0.22.2, Kopfzeile ``# … | KontoA | KontoB``), sonst aus der Gästeliste
    (Nick eines eigenen Kontos) oder dem angegebenen Konto. Vorhandenes bleibt, nur Fehlendes kommt dazu (die
    Gästeliste wird ergänzt). ``probelauf``: nichts schreiben, nur melden. Ergebnis je Zeile."""
    konten = [k for k in historie.konten() if k.platform in ("joyclub", "poppen")]
    abrufer = [k for k in konten if k.platform == "joyclub" and getattr(k, "client", None) is not None]

    def konto_zu(text: str, pf: str) -> str | None:
        t = text.lower().strip()
        for k in konten:
            kid = konto_f3_id(k)
            namen = {str(k.options.get(CONF_NICK) or "").lower(), str(k.title or "").lower().split("@")[0], (kid or "").lower(),
                     str(k.options.get(CONF_UID) or "").lower()}
            if kid and t and t in namen and (k.platform == pf or pf not in ("joyclub", "poppen")):
                return kid
        return None

    eigene_nicks = {str(k.options.get(CONF_NICK) or "").lower(): konto_f3_id(k) for k in konten if k.platform == "joyclub" and k.options.get(CONF_NICK)}
    V = historie._view()
    ch: list[tuple[str, Any]] = []
    out: list[dict[str, Any]] = []
    spalten: list[str] = []
    joy_abrufe = 0
    for z in zeilen:
        if (kopf := kopf_lesen(z)) is not None:
            spalten = kopf
            continue
        if z.strip().startswith("#"):
            continue
        x = zeile_lesen(z)
        if x is None:
            if z.strip():
                out.append({"zeile": z.strip()[:120], "ergebnis": "kein Link"})
            continue
        pid = f"{x['pf']}:{x['eid']}"
        werte: dict[str, str] = {"link": x["link"]}
        gaeste: list[dict[str, Any]] | None = None
        stand: dict[str, str] = {}
        hinweis = []
        liste: dict[str, str] = {}
        if x["staende"]:
            if not spalten:
                hinweis.append("Stände ohne Kopfzeile (# … | Konto | Konto …) – nicht übernommen")
            else:
                for name, wort in zip(spalten, x["staende"]):
                    st = _STAENDE.get(wort)
                    kid = konto_zu(name, x["pf"])
                    if st is None:
                        hinweis.append(f"Stand „{wort}“ unbekannt" if wort else f"kein Stand für {name}")
                    elif kid is None:
                        hinweis.append(f"Konto „{name}“ unbekannt")
                    else:
                        liste[kid] = st   # die Liste entscheidet, nicht die Gästeliste
        abgerufen_von = ""
        if x["pf"] == "joyclub":
            if not abrufer:
                hinweis.append("kein JOYclub-Konto mit Abruf")
            else:
                # 0.22.2: der Reihe nach über die eigenen Konten – zuerst die laut Liste angemeldeten (sehen die Party
                # sicher), dann die übrigen; ein Veranstalter kann ein Konto ignorieren oder eine Altersgrenze haben
                rang = {"registered": 0, "waitlist": 1, "bookmarked": 2}
                reihe = sorted(abrufer, key=lambda k: rang.get(liste.get(konto_f3_id(k) or "", ""), 3))
                fehler_a: list[str] = []
                fehler_g: list[str] = []
                for k in reihe:
                    if joy_abrufe and pause:
                        await asyncio.sleep(pause)   # JOYclub nicht mit vielen Abrufen am Stück belasten
                    joy_abrufe += 1
                    wer = str(k.options.get(CONF_NICK) or konto_f3_id(k) or "")
                    if "name" not in werte:
                        try:
                            d = await k.client.event_details_graph(parser.Card(event_id=x["eid"], url=x["link"]))
                            if d.start:
                                ende = parser.end_from_description(d.description or d.ics_description, d.start) or d.start + STANDARD_DAUER
                                werte.update(name=d.title, club=d.location_name, wo=_ort_aus_anschrift(d.address),
                                             start=d.start.isoformat(), ende=ende.isoformat())
                                abgerufen_von = abgerufen_von or wer
                        except JoyclubError as err:
                            fehler_a.append(f"{wer}: {err}"[:120])
                    if gaeste is None:
                        try:
                            gaeste = await k.client.guests_graph(x["eid"])
                            abgerufen_von = abgerufen_von or wer
                        except JoyclubError as err:
                            fehler_g.append(f"{wer}: {err}"[:120])
                    if "name" in werte and gaeste is not None:
                        break
                # 0.22.3: GraphQL sperrt manche Partys für alle Konten (EventAccessRestrictedByAge,
                # OrganiserContentRestricted); die Webseite zeigt sie weiter → Event-Seite/iCal und guests_scroll_data
                web = reihe[0]
                wer = "Web " + str(web.options.get(CONF_NICK) or konto_f3_id(web) or "")
                if "name" not in werte:
                    try:
                        d = await web.client.event_details(parser.Card(event_id=x["eid"], url=x["link"]))
                        if d.start:
                            ende = parser.end_from_description(d.description or d.ics_description, d.start) or d.start + STANDARD_DAUER
                            werte.update(name=d.title, club=d.location_name, wo=_ort_aus_anschrift(d.address),
                                         start=d.start.isoformat(), ende=ende.isoformat())
                            abgerufen_von = abgerufen_von or wer
                    except JoyclubError as err:
                        fehler_a.append(f"{wer}: {err}"[:120])
                if gaeste is None:
                    try:
                        gaeste = await web.client.guests_page(x["eid"], x["link"])
                        abgerufen_von = abgerufen_von or wer
                    except JoyclubError as err:
                        fehler_g.append(f"{wer}: {err}"[:120])
                if "name" not in werte:
                    hinweis.extend(f"Angaben: {f}" for f in fehler_a)
                if gaeste is None:
                    hinweis.extend(f"Gästeliste: {f}" for f in fehler_g)
            for gast in gaeste or []:
                if (kid := eigene_nicks.get(str(gast.get("n") or "").lower())):
                    stand[kid] = "registered"
        if x["konto"]:
            if (kid := konto_zu(x["konto"], x["pf"])):
                stand[kid] = "registered"
            elif x["club"] or not x["datum"]:
                # kein Konto erkannt: das Wort gehört zum Club
                x["club"] = f"{x['konto']} {x['club']}".strip()
            else:
                hinweis.append(f"Konto „{x['konto']}“ unbekannt")
        stand.update(liste)
        if "start" not in werte and x["datum"]:
            start = dt_util.as_local(datetime.fromisoformat(f"{x['datum']}T{x['zeit'] or '20:00'}:00").replace(tzinfo=dt_util.get_default_time_zone()))
            werte.update(start=start.isoformat(), ende=(start + STANDARD_DAUER).isoformat())
        if x["club"] and not werte.get("club"):
            werte["club"] = x["club"]
        if "start" not in werte:
            out.append({"link": x["link"], "ergebnis": "nicht übernommen: weder Angaben von JOYclub noch ein Datum", "hinweise": hinweis})
            continue
        rec = V.get(pid) or {}
        vorher = len(ch)
        if not rec:
            ch.append((f"f3/party/{pid}", True))
        for feld, wert in werte.items():
            if wert and not rec.get(feld):   # Vorhandenes bleibt
                ch.append((f"f3/party/{pid}/{feld}", wert[:400]))
        alt_konten = rec.get("konten") or {}
        for kid, st in stand.items():
            if kid not in alt_konten:
                ch.append((f"f3/party/{pid}/konto/{kid}", st))
            elif alt_konten[kid] != st:
                hinweis.append(f"{kid}: bleibt „{alt_konten[kid]}“ (Liste: „{st}“)")
        bilder_z = None
        if gaeste is not None and historie.bilder is not None:
            bilder_z = await historie.bilder.zuordnen(gaeste, probelauf)
        if gaeste is not None:
            try:
                g = f3.check(f"f3/party/{pid}/gaeste", gaeste)
                neu = gaeste_mischen(rec.get("gaeste") or [], g, True)
                if neu != (rec.get("gaeste") or []):
                    ch.append((f"f3/party/{pid}/gaeste", neu))
            except f3.F3Error as err:
                hinweis.append(f"Gästeliste: {err}")
        out.append({"link": x["link"], "party": pid, "name": werte.get("name", ""), "datum": werte["start"][:10],
                    "gaeste": len(gaeste) if gaeste is not None else None, "eigene_konten": sorted(stand),
                    "staende": dict(sorted(stand.items())), "abgerufen_von": abgerufen_von, "bilder": bilder_z,
                    "ergebnis": ("Probelauf: " if probelauf else "") + ("unverändert" if len(ch) == vorher else
                                ("neu" if not rec else "ergänzt") + ("" if stand else ", ohne eigenes Konto")),
                    "hinweise": hinweis})
    if not probelauf:
        historie.schreiben(ch)
    return out
