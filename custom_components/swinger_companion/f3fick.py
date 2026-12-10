"""0.23: Geräte und Sensoren der Fickliste aus Format 3 (docs/FORMAT3.md) statt aus Format 2.

Ein Config-Eintrag (Person in Home Assistant) gehört zu der eigenen Person ``i:…`` von Format 3, deren ``konten[]`` ein
Konto des Eintrags enthalten. Für sie liefert ``F3Liste`` die Einträge ihrer Fickliste in der Form, die die Entitäten
seit Format 2 kennen (``id``, ``name``, ``status``, ``last_meet``, ``profiles`` …), und schreibt Änderungen aus Home
Assistant (Status, Notiz, eigener Name, Treffen, Bezug) als Format-3-Einheiten in den Abgleich – die Skripte übernehmen
sie von dort.
"""

from __future__ import annotations

import secrets
import time
from typing import Any

from . import f3
from .const import CONF_PLATFORM, CONF_UID, SUBENTRY_ACCOUNT

NOTES_MAX = 300
WER = "HA"


def konten_des_eintrags(entry: Any) -> set[str]:
    return {f"{s.data.get(CONF_PLATFORM)}:{s.data.get(CONF_UID)}" for s in entry.subentries.values()
            if s.subentry_type == SUBENTRY_ACCOUNT and s.data.get(CONF_PLATFORM) and s.data.get(CONF_UID)}


def ich_fuer(V: dict[str, dict[str, Any]], konten: set[str]) -> str | None:
    """Die eigene Person (``i:…``), zu der die Konten gehören; None, wenn keine oder mehrere passen."""
    treffer = [i for i, x in V["ich"].items() if set(x.get("konten") or []) & konten]
    return treffer[0] if len(treffer) == 1 else None


def _meet_at(t: dict[str, Any]) -> str:
    d = str(t.get("datum") or "")
    if len(d) != 10:
        return ""
    z = str(t.get("zeit") or "")
    return f"{d}T{z if len(z) == 5 else '00:00'}"



def _geraetename(nick: str, rec: dict, konten: list) -> str:
    """0.25: Gerätename einer Person; ein Konto mit mehreren Personen (Paar) bekommt „(Er)“/„(Sie)“."""
    paar = any(len(k.get("personen") or []) > 1 for k in konten)
    typ = str(rec.get("typ") or "").lower()
    if paar and typ in ("mann", "frau"):
        return f"{nick} ({'Er' if typ == 'mann' else 'Sie'})"
    return nick

class F3Liste:
    """Fickliste einer eigenen Person aus dem Format-3-Bestand des Abgleichs (``SyncHub``)."""

    def __init__(self, hub: Any, entry: Any, f3m: Any = None) -> None:
        self.hub = hub
        self.entry = entry
        self.f3m = f3m
        self._cache: tuple[int, list[dict[str, Any]], dict[str, Any]] | None = None

    # ---- lesen ----
    def _V(self) -> dict[str, dict[str, Any]]:
        return f3.view(self.hub.persons.get(f3.F3_PID) or {})

    @property
    def ich(self) -> str | None:
        return ich_fuer(self._V(), konten_des_eintrags(self.entry))

    def _bauen(self) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        if self._cache is not None and self._cache[0] == self.hub.seq:
            return self._cache[1], self._cache[2]
        V = self._V()
        ich = ich_fuer(V, konten_des_eintrags(self.entry))
        persons: list[dict[str, Any]] = []
        if ich:
            konten_von: dict[str, list[dict[str, Any]]] = {}
            for k in V["konto"].values():
                for pid in k.get("personen") or []:
                    konten_von.setdefault(pid, []).append(k)
            treffen_von: dict[str, list[dict[str, Any]]] = {}
            for t in V["treffen"].values():
                if t.get("ich") == ich:
                    for pid in t.get("personen") or []:
                        treffen_von.setdefault(pid, []).append(t)
            bezug_von: dict[str, list[dict[str, Any]]] = {}
            for bid, b in V["bezug"].items():
                a, _, c = bid.partition("|")
                bezug_von.setdefault(a, []).append({"id": c, "art": b.get("art") or "", "text": b.get("text") or ""})
                bezug_von.setdefault(c, []).append({"id": a, "art": b.get("art") or "", "text": b.get("text") or ""})
            for eid, e in V["eintrag"].items():
                i, _, pid = eid.partition("/")
                if i != ich or not e.get("status"):
                    continue   # nur Personen mit Status stehen in der Fickliste
                persons.append(self._person(V, ich, pid, e, konten_von.get(pid) or [], treffen_von.get(pid) or [],
                                            bezug_von.get(pid) or []))
        index = {p["id"]: p for p in persons}
        self._cache = (self.hub.seq, persons, index)
        return persons, index

    def _person(self, V: dict, ich: str, pid: str, e: dict, konten: list, treffen: list, bezug: list) -> dict[str, Any]:
        rec = V["person"].get(pid) or {}
        eigene = [k for k in konten if (k.get("personen") or []) == [pid]]
        erstes = (eigene or konten or [{}])[0]
        nick = erstes.get("nick") or ((rec.get("ext") or {}).get("kurz") if isinstance(rec.get("ext"), dict) else "") or pid
        alias = str(e.get("name") or "").strip()
        notiz = str(e.get("notiz") or "")
        meets = sorted(treffen, key=_meet_at)
        last = meets[-1] if meets else None
        p: dict[str, Any] = {
            "id": pid, "nick": nick, "alias": alias, "name": f"{alias} ({nick})" if alias else nick,
            # 0.25: Name des gemeinsamen Geräts – ohne den eigenen Namen einer eigenen Person; bei einem Paar-Konto
            #  unterscheiden „(Er)“/„(Sie)“ die beiden Personen
            "geraet": _geraetename(nick, rec, konten),
            "status": e.get("status"), "status_at": (e.get("_ts") or {}).get("status"),
            "notes_full": notiz, "notes": notiz[:NOTES_MAX] + ("…" if len(notiz) > NOTES_MAX else ""),
            "type": rec.get("typ") or erstes.get("typ") or "",
            "meets": len(meets),
            "last_meet": {"at": _meet_at(last), "where": last.get("wo") or "", "club": last.get("club") or "",
                          "link": last.get("link") or ""} if last and _meet_at(last) else None,
            "profiles": [{"pf": k.get("pf") or k["id"].split(":", 1)[0], "uid": k.get("uid") or "", "name": k.get("nick") or "",
                          "url": k.get("url") or "", **({"dead": True} if k.get("tot") else {})} for k in konten],
            "bezug": bezug,
        }
        p["_medien"] = self._medien(V, ich, pid, e, konten)
        return p

    def _medien(self, V: dict, ich: str, pid: str, e: dict, konten: list) -> list[dict[str, Any]]:
        """Vereinfachtes ``medienFuer``: eigene Medien der Person, ihre Konten nach Auswahl, markierte fremde; je SHA einmal."""
        out: dict[str, dict[str, Any]] = {}

        def nimm(m: dict[str, Any]) -> None:
            sha = m.get("sha")
            if sha and sha not in out and (self.f3m is None or self.f3m.info(sha)):
                out[sha] = {"sha": sha, "art": m.get("art") or "bild"}

        for m in (V["person"].get(pid) or {}).get("medien") or []:
            if m.get("personen") != []:
                nimm(m)
        wahl = e.get("medien") or {}
        eigene_ids = {k["id"] for k in konten}
        for k in konten:
            modus = wahl.get(k["id"], "person")
            if modus == "keine":
                continue
            for m in k.get("medien") or []:
                pers = m.get("personen")
                if pers == []:
                    continue
                if modus == "alle" or pers is None or pid in pers:
                    nimm(m)
        if e.get("fremdMedien", True) is not False:
            for k in V["konto"].values():
                if k["id"] in eigene_ids:
                    continue
                for m in k.get("medien") or []:
                    if pid in (m.get("personen") or []):
                        nimm(m)
        return list(out.values())

    @property
    def persons(self) -> list[dict[str, Any]]:
        return self._bauen()[0]

    def person(self, pid: str) -> dict[str, Any] | None:
        return self._bauen()[1].get(pid)

    def view(self, p: dict[str, Any]) -> dict[str, Any]:
        return p

    def nur_bezug(self, p: dict[str, Any]) -> bool:
        return False

    def by_status(self, status: str) -> list[dict[str, Any]]:
        return [p for p in self.persons if p.get("status") == status]

    def medien(self, pid: str) -> list[dict[str, Any]]:
        p = self.person(pid)
        return list((p or {}).get("_medien") or [])

    # ---- schreiben ----
    def _schreiben(self, ch: list[tuple[str, Any]]) -> None:
        if not ch:
            return
        # jünger als alles, was diese Einheiten schon tragen (sonst gewönne der alte Stand)
        alt = [((self.hub.get(f3.F3_PID, u) or {}).get("ts") or 0) for u, _v in ch]
        ts = max(int(time.time() * 1000), max(alt) + 1)
        res = self.hub.put("", [{"unit": u, "ts": ts + n, "value": v} for n, (u, v) in enumerate(ch)], WER, server_ms=ts + len(ch))
        fehler = [r for r in res if not r.get("accepted")]
        if fehler:
            raise ValueError("; ".join(f"{r['unit']}: {r.get('error')}" for r in fehler)[:300])

    def aendern(self, pid: str, **kw: Any) -> None:
        """Status, Notiz, eigener Name, neues Treffen oder Bezug aus Home Assistant → Format-3-Einheiten."""
        ich = self.ich
        if not ich:
            raise ValueError("keine eigene Person in Format 3 für diesen Eintrag")
        V = self._V()
        eid = f"{ich}/{pid}"
        ch: list[tuple[str, Any]] = []
        if eid not in V["eintrag"]:
            ch.append((f"f3/eintrag/{eid}", True))
        if "status" in kw:
            ch.append((f"f3/eintrag/{eid}/status", kw["status"] or None))
        if "notes" in kw:
            ch.append((f"f3/eintrag/{eid}/notiz", str(kw["notes"] or "")))
        if "alias" in kw:
            ch.append((f"f3/eintrag/{eid}/name", str(kw["alias"] or "").strip()[:60]))
        if (m := kw.get("meet")) is not None:
            tid = "t:" + secrets.token_hex(5)
            ch.append((f"f3/treffen/{tid}", True))
            ch.append((f"f3/treffen/{tid}/ich", ich))
            ch.append((f"f3/treffen/{tid}/person/{pid}", True))
            for feld, wert in (("datum", m.get("date")), ("zeit", m.get("time")), ("wo", m.get("where")), ("club", m.get("club")),
                               ("link", m.get("link")), ("notiz", m.get("note"))):
                if wert:
                    ch.append((f"f3/treffen/{tid}/{feld}", str(wert)))
        if (b := kw.get("bezug")) is not None:
            a, c = sorted((pid, str(b["id"])))
            bid = f"{a}|{c}"
            if b.get("deleted"):
                ch.append((f"f3/bezug/{bid}", None))
            else:
                if bid not in V["bezug"]:
                    ch.append((f"f3/bezug/{bid}", True))
                ch.append((f"f3/bezug/{bid}/art", b.get("art") or "sonst"))
                if b.get("text") is not None:
                    ch.append((f"f3/bezug/{bid}/text", str(b["text"])[:60]))
        self._schreiben([(u, v) for u, v in ch if v is not None or u.endswith("/status")])


def f3_kennungen(V: dict[str, dict[str, Any]], persons_f2: list[dict[str, Any]], ich: str) -> dict[str, str]:
    """Format-2-ID → Format-3-Person, wo das eindeutig ist (über die Konten); für den Umzug der Geräte."""
    eintraege = {eid.partition("/")[2] for eid in V["eintrag"] if eid.startswith(ich + "/")}
    out: dict[str, str] = {}
    benutzt: set[str] = set()
    for p in persons_f2:
        ks: set[str] = set()
        for pr in p.get("profiles") or []:
            kid = f"{pr.get('pf')}:{pr.get('uid')}"
            if kid in V["konto"]:
                ks |= set(V["konto"][kid].get("personen") or [])
        ks &= eintraege
        if len(ks) == 1:
            neu = ks.pop()
            if neu not in benutzt:
                out[p["id"]] = neu
                benutzt.add(neu)
    return out


def medium_ablegen(f3m: Any, quelle: Any, mime: str) -> dict[str, Any] | None:
    """Datei in die gemeinsame Ablage von Format 3 kopieren (im Executor); {sha, datei: Verzeichnis-Eintrag} oder None."""
    import hashlib  # noqa: PLC0415
    import shutil  # noqa: PLC0415

    from .f3media import TYPES  # noqa: PLC0415
    from .media_import import _dhash  # noqa: PLC0415

    if mime not in TYPES or not quelle.is_file():
        return None
    h = hashlib.sha256()
    with quelle.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    sha = h.hexdigest()
    rel = f"{sha[:2]}/{sha}.{TYPES[mime]}"
    ziel = f3m.base / rel
    if not ziel.is_file():
        ziel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(quelle, ziel)
    datei: dict[str, Any] = {"file": rel, "type": mime, "size": ziel.stat().st_size, "at": int(time.time() * 1000)}
    if mime.startswith("image/") and (d := _dhash(ziel)):
        datei["dhash"], datei["px"] = f"{d[0]:016x}", d[1]
    return {"sha": sha, "datei": datei}
