"""0.10: Einstellungen je Person für JOY+ (config_v1, ab 0.14 config_src_v1) und Prüfdatensätze des AWO-Faktors (awo_check_v1).

Quelle der Einstellungen ist das Userscript: es schickt seine wirksamen Werte (Webhook-Art ``cfg``) im eigenen Format –
``general`` = globale Regeln (``SC.Regeln.load()``), ``joyclub_special`` = Schalter ``jaf_own``, ``joyclub`` = die
JOYclub-eigenen Werte (``GROUPS``, ``SOURCE_RANK``, ``SHARED``, ``WARN``). Hier liegen sie unverändert; die App sieht
sie umgerechnet in ihr Schema ``jc_cfg_v2`` (``to_app``) und schreibt über ``PUT`` zurück (``apply_app``). Was die App
ändert, bekommt das Skript bei seiner nächsten Übertragung als ``apply`` zurück. Je Teil gewinnt die App nur, solange
das Skript ihre Änderung noch nicht gesehen hat (``base_rev``); danach gilt wieder, was das Skript schickt.

Prüfdatensätze (Webhook-Art ``awocheck``): Gästeliste, Einstellungen und Ergebnis, wie das Skript sie auf einer
Event-Seite gerechnet hat – damit JOY+ seine Rechnung automatisch gegen das Skript prüfen kann. Nur Ablage, keine Rechnung.
"""

from __future__ import annotations

import copy
from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN

CFG_STORE = f"{DOMAIN}.config"
AWO_STORE = f"{DOMAIN}.awo_checks"
SECTIONS = ("general", "joyclub_special", "joyclub")
# Wer außer den Browser-Skripten Einstellungen schreibt; deren Änderungen gehen per ``apply`` an die Skripte
OTHER_WRITERS = ("app", "popplus")
AGE_MIN, AGE_AUS = 18, 100
AWO_KEEP_DAYS = 30
AWO_MAX_EVENTS = 200
AWO_PER_EVENT = 5
AWO_MAX_GUESTS = 3000
AWO_SOURCES = ("script", "joyplus")
AWO_MAX_LATEST = 100  # Events je Sammelabfrage
AWO_CLOCK_TOLERANCE_MS = 5000  # docs/SYNC.md: Geräteuhren, die mehr abweichen, werden umgerechnet

# Gruppen: App m/f/p ↔ global m/w/p ↔ JOYclub m/f/p
APP_GROUPS = ("m", "f", "p")
G_GLOBAL = {"m": "m", "f": "w", "p": "p"}


class ConfigError(ValueError):
    """Ungültiger Wert aus der App."""


def _age(x: Any) -> int:
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        raise ConfigError(f"Alter erwartet, nicht {x!r}")
    return max(AGE_MIN, min(AGE_AUS, int(x)))


def _pair(v: Any) -> list[int]:
    if not isinstance(v, list) or len(v) != 2:
        raise ConfigError("s: zwei Grenzen erwartet")
    a, b = _age(v[0]), _age(v[1])
    return [a, max(b, a + 1) if a < AGE_AUS else b]


def _strs(v: Any, n: int = 3) -> list[str]:
    if not isinstance(v, list) or len(v) != n or not all(isinstance(x, str) for x in v):
        raise ConfigError(f"{n} Texte erwartet")
    return [x.strip()[:40] for x in v]


def _ints3(v: Any) -> list[int]:
    if not isinstance(v, list) or len(v) != 3 or not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
        raise ConfigError("drei Zahlen erwartet")
    return [max(0, min(100, int(x))) for x in v]


def _sugar(v: Any) -> dict[str, Any]:
    if not isinstance(v, dict):
        raise ConfigError("sd/sm: Objekt erwartet")
    gap = v.get("gap", 18)
    if isinstance(gap, bool) or not isinstance(gap, (int, float)):
        raise ConfigError("gap: Zahl erwartet")
    return {"on": bool(v.get("on")), "gap": max(1, min(60, int(gap)))}


# ---------- Skript-Format → App-Schema (jc_cfg_v2) ----------

def _labels(lab: list[str] | None) -> tuple[list[str], list[str]]:
    lab = list(lab or [])
    if len(lab) != 6:
        return [], []
    return [lab[0], lab[2], lab[4]], [lab[1], lab[3], lab[5]]


def _awo_view(general: dict[str, Any]) -> dict[str, Any]:
    awo = general.get("awo") or {}
    q, w = awo.get("quota") or {}, awo.get("weight") or [0, 0, 0]
    return {"quota": {"m": q.get("m"), "f": q.get("w"), "p": q.get("p")},
            "weight": {"m": w[0], "f": w[1], "p": w[2]} if isinstance(w, list) and len(w) == 3 else w}


SOURCES = ("Likes", "Besucher", "Party", "Gruppen", "Suche")  # JOYclub-Schlüssel der Quellen
G_SRC = {"Likes": "interaktionen", "Besucher": "besucher", "Party": "party", "Gruppen": "gruppen", "Suche": "suche"}


def _types(joy: dict[str, Any] | None, ag: str) -> list[str]:
    """Profiltypen einer Gruppe: auf JOYclub immer die JOYclub-eigenen (die globalen Regeln haben keine)."""
    return list((((joy or {}).get("GROUPS") or {}).get(ag) or {}).get("types") or [])


def general_view(general: dict[str, Any], joy: dict[str, Any] | None = None) -> dict[str, Any]:
    """Globale Regeln in der Form der App; Stufen aus der Zeile, die Reiter und AWO benutzen."""
    shared = bool((general.get("expert") or {}).get("sharedLimits", True))
    row = "global" if shared else "party"

    def rkey(q: str) -> str:
        return "global" if shared else G_SRC[q]

    out: dict[str, Any] = {}
    for ag in APP_GROUPS:
        g = (general.get("groups") or {}).get(G_GLOBAL[ag]) or {}
        names, plural = _labels(g.get("labels"))
        v: dict[str, Any] = {"visual": bool(g.get("visual")), "ignore": bool(g.get("ignore")),
                             "age_visual": bool(g.get("ageVisual")), "age_ignore": bool(g.get("ageIgnore")),
                             "names": names, "plural": plural}
        if ag == "p":
            sep = bool(g.get("separate"))
            fr = ((g.get("srcW") if sep else g.get("src")) or {}).get(row) or [0, 0, 0]
            mr = ((g.get("srcM") if sep else g.get("src")) or {}).get(row) or [0, 0, 0]
            sw, sm_ = (g.get("srcW") if sep else g.get("src")) or {}, (g.get("srcM") if sep else g.get("src")) or {}
            v["src"] = {q: {"f": list(sw.get(rkey(q)) or fr), "m": list(sm_.get(rkey(q)) or mr)} for q in SOURCES}
            v.update({"s": {"f": fr[:2], "m": mr[:2]}, "ignore_from": {"f": fr[2], "m": mr[2]}, "separate": sep,
                      "coupleMode": "any" if g.get("coupleMode") == "any" else "both",
                      "sd": dict(g.get("sugarDaddy") or {}), "sm": dict(g.get("sugarMom") or {})})
        else:
            r = (g.get("src") or {}).get(row) or [0, 0, 0]
            v["src"] = {q: list((g.get("src") or {}).get(rkey(q)) or r) for q in SOURCES}
            v.update({"s": r[:2], "ignore_from": r[2]})
        v["types"] = _types(joy, ag)
        out[ag] = v
    out["awo"] = _awo_view(general)
    out["shared_limits"] = shared
    return out


def joyclub_view(joy: dict[str, Any], general: dict[str, Any]) -> dict[str, Any]:
    """JOYclub-eigene Werte in der Form der App. Bezeichnungen, Altern und AWO gelten immer global (wie im Skript)."""
    shared = bool(joy.get("SHARED"))
    row = "Likes" if shared else "Party"
    gv = general_view(general)
    out: dict[str, Any] = {}
    for ag in APP_GROUPS:
        g = (joy.get("GROUPS") or {}).get(ag) or {}
        r = (g.get("src") or {}).get(row) or ([0, 0, 0] if ag != "p" else {"f": [0, 0, 0], "m": [0, 0, 0]})
        v: dict[str, Any] = {"visual": bool(g.get("visual")), "ignore": bool(g.get("ignore")),
                             "age_visual": gv[ag]["age_visual"], "age_ignore": gv[ag]["age_ignore"],
                             "names": gv[ag]["names"], "plural": gv[ag]["plural"]}
        if ag == "p":
            v.update({"s": {"f": r["f"][:2], "m": r["m"][:2]}, "ignore_from": {"f": r["f"][2], "m": r["m"][2]},
                      "separate": bool(g.get("split")),
                      "coupleMode": "any" if g.get("coupleMode") == "any" else "both",
                      "sd": dict(g.get("sd") or {}), "sm": dict(g.get("sm") or {})})
        else:
            v.update({"s": r[:2], "ignore_from": r[2]})
        src = g.get("src") or {}
        v["src"] = {q: copy.deepcopy(src.get(row if shared else q) or r) for q in SOURCES}
        v["types"] = _types(joy, ag)
        out[ag] = v
    out["awo"] = gv["awo"]
    out["shared_limits"] = shared
    return out


def _with_extra(view: dict[str, Any] | None, extra: dict[str, Any] | None) -> dict[str, Any] | None:
    """Felder, die nur die App kennt, unverändert zurückgeben."""
    if view is None or not extra:
        return view
    out = copy.deepcopy(extra)
    for k, v in view.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        else:
            out[k] = v
    return out


# ---------- App-Schema → Skript-Format ----------

def _split_extra(new: dict[str, Any], view: dict[str, Any]) -> dict[str, Any]:
    """Was die App schickt, das hier unbekannt ist (für die Rückgabe aufheben)."""
    extra: dict[str, Any] = {}
    for k, v in new.items():
        if k not in view:
            extra[k] = v
        elif isinstance(v, dict) and isinstance(view[k], dict) and k in APP_GROUPS:
            unk = {kk: vv for kk, vv in v.items() if kk not in view[k]}
            if unk:
                extra[k] = unk
    return extra


def _changed(new: dict[str, Any], view: dict[str, Any], ag: str, key: str) -> Any:
    """Neuer Wert eines Felds, nur wenn er vom aktuellen abweicht (sonst None)."""
    g = new.get(ag)
    if not isinstance(g, dict) or key not in g:
        return None
    if g[key] == view.get(ag, {}).get(key):
        return None
    return g[key]


def _row(v: Any) -> list[int]:
    """Eine Quellen-Zeile ``[Stufe 1 bis, Stufe 2 bis, Ignorieren ab]``."""
    if not isinstance(v, list) or len(v) != 3:
        raise ConfigError("[Stufe 1 bis, Stufe 2 bis, Ignorieren ab] erwartet")
    return _pair(v[:2]) + [_age(v[2])]


def _src_rows(new: dict[str, Any], ag: str, base: dict[str, Any], first_only: bool) -> dict[str, Any]:
    """0.14 (config_src_v1): geänderte Quellen-Zeilen aus ``<g>.src``, geprüft.

    ``base`` ist der Stand, gegen den verglichen wird. Bei gemeinsamen Grenzen (``first_only``) zählt nur ``Likes``.
    """
    src = (new.get(ag) or {}).get("src")
    if src is None:
        return {}
    if not isinstance(src, dict):
        raise ConfigError(f"{ag}.src: Objekt erwartet")
    cur = base[ag]["src"]
    out: dict[str, Any] = {}
    for q in SOURCES[:1] if first_only else SOURCES:
        if q not in src or src[q] == cur[q]:
            continue
        try:
            if ag == "p":
                if not isinstance(src[q], dict):
                    raise ConfigError("{f, m} erwartet")
                out[q] = {w: _row(src[q].get(w, cur[q][w])) for w in ("f", "m")}
            else:
                out[q] = _row(src[q])
        except ConfigError as e:
            raise ConfigError(f"{ag}.src.{q}: {e}") from None
        if out[q] == cur[q]:
            del out[q]
    return out


def apply_general(general: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
    """App-Änderungen an den globalen Regeln übernehmen (nur abweichende Felder).

    0.14 (config_src_v1): erst ``shared_limits`` und ``p.separate``, dann ``<g>.src``; eine geänderte
    ``src``-Zeile geht vor ``s``/``ignore_from``.
    """
    s = copy.deepcopy(general)
    read = general_view(s)  # der Stand, den die App gelesen hat
    if isinstance(sh := new.get("shared_limits"), bool) and sh != read["shared_limits"]:
        s.setdefault("expert", {})["sharedLimits"] = sh
    sep_set: bool | None = None
    if (v := _changed(new, read, "p", "separate")) is not None:
        sep_set = bool(v)
        gp = s.setdefault("groups", {}).setdefault("p", {})
        if sep_set:  # wie das Userscript beim Umschalten: die gemeinsamen Zeilen gelten für Frau und Mann
            for key in ("srcW", "srcM"):
                gp[key] = copy.deepcopy(gp.get("src") or {})
        gp["separate"] = sep_set
    view = general_view(s)
    shared = view["shared_limits"]
    row = "global" if shared else "party"

    def put_couple(g: dict[str, Any], key: str, f: list[int], m: list[int], where: str) -> None:
        sep = bool(g.get("separate"))
        if not sep and f != m:
            if sep_set is False:
                raise ConfigError(f"{where}: Frau und Mann verschieden, aber separate ist aus")
            # verschiedene Werte für Frau und Mann: getrennt einstellen (wie in der Oberfläche)
            g["separate"] = sep = True
            for k in ("srcW", "srcM"):
                g[k] = copy.deepcopy(g.get("src") or {})
        if sep:
            g.setdefault("srcW", {})[key] = f
            g.setdefault("srcM", {})[key] = m
        else:
            g.setdefault("src", {})[key] = f

    for ag in APP_GROUPS:
        g = s.setdefault("groups", {}).setdefault(G_GLOBAL[ag], {})
        for key, field in (("visual", "visual"), ("ignore", "ignore"), ("age_visual", "ageVisual"), ("age_ignore", "ageIgnore")):
            if (v := _changed(new, view, ag, key)) is not None:
                g[field] = bool(v)
        names, plural = _changed(new, view, ag, "names"), _changed(new, view, ag, "plural")
        if names is not None or plural is not None:
            n = _strs(names) if names is not None else view[ag]["names"]
            p = _strs(plural) if plural is not None else view[ag]["plural"]
            g["labels"] = [n[0], p[0], n[1], p[1], n[2], p[2]]
        if ag == "p":
            if (v := _changed(new, view, ag, "coupleMode")) is not None:
                if v not in ("any", "both", "all"):
                    raise ConfigError("coupleMode: any oder both")
                g["coupleMode"] = "any" if v == "any" else "all"
            for key, field in (("sd", "sugarDaddy"), ("sm", "sugarMom")):
                if (v := _changed(new, view, ag, key)) is not None:
                    g[field] = _sugar(v)
        # shared: die erste Zeile gegen die jetzt gültige Zeile „global“; sonst jede Zeile gegen den gelesenen Stand.
        # Eine geänderte Zeile in src geht vor s/ignore_from; unverändert mitgeschicktes src (ältere App) zählt nicht.
        if rows_new := _src_rows(new, ag, view if shared else read, shared):
            for q, val in rows_new.items():
                key = "global" if shared else G_SRC[q]
                if ag == "p":
                    put_couple(g, key, val["f"], val["m"], f"p.src.{q}")
                else:
                    g.setdefault("src", {})[key] = val
            continue
        s_new, ign_new = _changed(new, read, ag, "s"), _changed(new, read, ag, "ignore_from")  # gegen den gelesenen Stand
        if s_new is None and ign_new is None:
            continue
        if ag == "p":
            cur_s, cur_i = view["p"]["s"], view["p"]["ignore_from"]
            sn = s_new if isinstance(s_new, dict) else cur_s
            inn = ign_new if isinstance(ign_new, dict) else cur_i
            f = _pair(sn.get("f", cur_s["f"])) + [_age(inn.get("f", cur_i["f"]))]
            m = _pair(sn.get("m", cur_s["m"])) + [_age(inn.get("m", cur_i["m"]))]
            put_couple(g, row, f, m, "p.s")
        else:
            cur = view[ag]
            g.setdefault("src", {})[row] = _pair(s_new if s_new is not None else cur["s"]) + [
                _age(ign_new if ign_new is not None else cur["ignore_from"])]
    awo = new.get("awo")
    if isinstance(awo, dict) and awo != view["awo"]:
        q, w = awo.get("quota"), awo.get("weight")
        a = s.setdefault("awo", {})
        if isinstance(q, dict) and q != view["awo"]["quota"]:
            a["quota"] = {"m": _ints3(q.get("m")), "w": _ints3(q.get("f")), "p": _ints3(q.get("p"))}
        if isinstance(w, dict) and w != view["awo"]["weight"]:
            a["weight"] = _ints3([w.get("m"), w.get("f"), w.get("p")])
    return s


def apply_joyclub(joy: dict[str, Any], general: dict[str, Any], new: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """App-Änderungen an den JOYclub-eigenen Werten; Bezeichnungen, Altern und AWO gehen in die globalen Regeln."""
    j = copy.deepcopy(joy)
    read = joyclub_view(j, general)  # der Stand, den die App gelesen hat
    if isinstance(sh := new.get("shared_limits"), bool) and sh != read["shared_limits"]:
        j["SHARED"] = sh
        if sh:  # wie der Schalter im Skript: die erste Zeile gilt für alle Quellen
            for ag in APP_GROUPS:
                src = j.setdefault("GROUPS", {}).setdefault(ag, {}).setdefault("src", {})
                if SOURCES[0] in src:
                    for q in SOURCES[1:]:
                        src[q] = copy.deepcopy(src[SOURCES[0]])
    view = joyclub_view(j, general)
    shared = view["shared_limits"]
    rows = SOURCES if shared else ("Party",)
    for ag in APP_GROUPS:
        g = j.setdefault("GROUPS", {}).setdefault(ag, {})
        for key in ("visual", "ignore"):
            if (v := _changed(new, view, ag, key)) is not None:
                g[key] = bool(v)
        if ag == "p":
            if (v := _changed(new, view, ag, "coupleMode")) is not None:
                if v not in ("any", "both", "all"):
                    raise ConfigError("coupleMode: any oder both")
                g["coupleMode"] = "any" if v == "any" else "all"
            for key in ("sd", "sm"):
                if (v := _changed(new, view, ag, key)) is not None:
                    g[key] = _sugar(v)
            if (v := _changed(new, view, ag, "separate")) is not None:
                g["split"] = bool(v)
        if rows_new := _src_rows(new, ag, view if shared else read, shared):
            src = g.setdefault("src", {})
            for q, val in rows_new.items():
                for q2 in (SOURCES if shared else (q,)):
                    src[q2] = copy.deepcopy(val)
            continue
        s_new, ign_new = _changed(new, read, ag, "s"), _changed(new, read, ag, "ignore_from")  # gegen den gelesenen Stand
        if s_new is None and ign_new is None:
            continue
        src = g.setdefault("src", {})
        for q in rows:
            if ag == "p":
                cur = src.get(q) or {"f": [0, 0, 0], "m": [0, 0, 0]}
                sn = s_new if isinstance(s_new, dict) else {}
                inn = ign_new if isinstance(ign_new, dict) else {}
                src[q] = {w: _pair(sn.get(w, cur[w][:2])) + [_age(inn.get(w, cur[w][2]))] for w in ("f", "m")}
            else:
                cur = src.get(q) or [0, 0, 0]
                src[q] = _pair(s_new if s_new is not None else cur[:2]) + [_age(ign_new if ign_new is not None else cur[2])]
    # global gültige Teile
    gl_new: dict[str, Any] = {ag: {k: v for k, v in (new.get(ag) or {}).items() if k in ("names", "plural", "age_visual", "age_ignore")}
                              for ag in APP_GROUPS if isinstance(new.get(ag), dict)}
    if "awo" in new:
        gl_new["awo"] = new["awo"]
    g2 = apply_general(general, gl_new) if gl_new else general
    return j, g2


# ---------- Ablage ----------

class AppConfig:
    """Einstellungen je Person (Schlüssel: entry_id) mit globalem ``rev``."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, 1, CFG_STORE)
        self.rev = 0
        self.persons: dict[str, dict[str, Any]] = {}
        # 0.17 (sync_v1): (person_id, Abschnitt, neuer Wert, von wem) nach jeder Änderung eines Abschnitts
        self.on_change: list[Any] = []

    async def async_load(self) -> None:
        data = await self._store.async_load() or {}
        self.rev = int(data.get("rev") or 0)
        self.persons = {k: v for k, v in (data.get("persons") or {}).items() if isinstance(v, dict)}

    def _save(self) -> None:
        self._store.async_delay_save(lambda: {"rev": self.rev, "persons": self.persons}, 2)

    def _bump(self, p: dict[str, Any], section: str, by: str, pid: str = "", who: str = "") -> None:
        self.rev += 1
        p.setdefault("sec_rev", {})[section] = self.rev
        p.setdefault("by", {})[section] = by
        p["rev"] = self.rev
        p["updated_at"] = dt_util.utcnow().isoformat()
        for fn in self.on_change:
            fn(pid, section, p.get(section), who or by)

    def set_section(self, pid: str, sec: str, value: Any, by: str, who: str = "") -> bool:
        """0.17: ein Abschnitt aus dem Abgleich je Einstellung (sync_v1). ``by`` "script" oder "app" (für ``apply``
        an ältere Skripte), ``who`` die volle Angabe des Partners."""
        p = self.persons.setdefault(pid, {})
        if sec == "joyclub_special":
            value = bool(value)
        elif not isinstance(value, dict):
            return False
        if p.get(sec) == value:
            return False
        p[sec] = copy.deepcopy(value)
        self._bump(p, sec, by, pid, who)
        self._save()
        return True

    def from_script(self, pid: str, cfg: dict[str, Any], base_rev: int, version: str) -> dict[str, Any]:
        """Übertragung des Skripts: neue Werte übernehmen, App-Änderungen, die das Skript noch nicht kennt, zurückgeben."""
        p = self.persons.setdefault(pid, {})
        apply: dict[str, Any] = {}
        for sec in SECTIONS:
            if sec not in cfg:
                continue
            val = bool(cfg[sec]) if sec == "joyclub_special" else cfg[sec]
            if sec != "joyclub_special" and not isinstance(val, dict):
                continue
            if (p.get("by") or {}).get(sec) in OTHER_WRITERS and (p.get("sec_rev") or {}).get(sec, 0) > base_rev:
                apply[sec] = p.get(sec)
                continue
            if p.get(sec) != val:
                p[sec] = copy.deepcopy(val)
                self._bump(p, sec, "script", pid)
        p["script_version"] = str(version or "")[:20]
        p["script_seen"] = dt_util.utcnow().isoformat()
        self._save()
        return {"ok": True, "rev": p.get("rev", 0), "apply": apply}

    def raw(self, pid: str) -> dict[str, Any]:
        """0.15: Regeln im Format des Skripts (``general``) für das Skript in POP+."""
        p = self.persons.get(pid) or {}
        general = p.get("general")
        return {"person_id": pid, "rev": p.get("rev", 0), "general": copy.deepcopy(general) if isinstance(general, dict) else None}

    def raw_conflict(self, pid: str, base_rev: int) -> bool:
        """Wurde ``general`` seit ``base_rev`` geändert (von wem auch immer)?"""
        p = self.persons.get(pid) or {}
        return (p.get("sec_rev") or {}).get("general", 0) > base_rev

    def from_raw(self, pid: str, general: dict[str, Any]) -> dict[str, Any]:
        """0.15: Regeln aus dem Skript in POP+. Gilt wie eine App-Änderung: Die Browser-Skripte bekommen sie
        mit ``apply``, statt sie mit ihrem älteren Stand zu überschreiben (Konflikt prüft der Aufrufer)."""
        p = self.persons.setdefault(pid, {})
        if p.get("general") != general:
            p["general"] = copy.deepcopy(general)
            self._bump(p, "general", "popplus", pid)
        p["popplus_seen"] = dt_util.utcnow().isoformat()
        self._save()
        return self.raw(pid)

    def from_app(self, pid: str, body: dict[str, Any]) -> dict[str, Any]:
        """PUT der App (Konflikt prüft der Aufrufer); wirft ConfigError bei ungültigen Werten."""
        p = self.persons.setdefault(pid, {})
        general = p.get("general")
        extra = p.setdefault("app_extra", {})
        changes: dict[str, Any] = {}
        if "joyclub_special" in body and bool(body["joyclub_special"]) != bool(p.get("joyclub_special")):
            changes["joyclub_special"] = bool(body["joyclub_special"])
        if isinstance(body.get("general"), dict):
            if not isinstance(general, dict):
                raise ConfigError("noch keine Einstellungen vom Skript")
            new_g = apply_general(general, body["general"])
            extra["general"] = _split_extra(body["general"], general_view(general))
            if new_g != general:
                changes["general"] = new_g
                general = new_g
        if isinstance(body.get("joyclub"), dict):
            if not isinstance(general, dict) or not isinstance(p.get("joyclub"), dict):
                raise ConfigError("noch keine Einstellungen vom Skript")
            new_j, new_g = apply_joyclub(p["joyclub"], general, body["joyclub"])
            extra["joyclub"] = _split_extra(body["joyclub"], joyclub_view(p["joyclub"], general))
            if new_j != p["joyclub"]:
                changes["joyclub"] = new_j
            if new_g != general:
                changes["general"] = new_g
        for sec, val in changes.items():
            p[sec] = val
            self._bump(p, sec, "app", pid)
        self._save()
        return p

    def view(self, pid: str, label: str, accounts: dict[str, Any]) -> dict[str, Any]:
        p = self.persons.get(pid) or {}
        general, joy, special = p.get("general"), p.get("joyclub"), bool(p.get("joyclub_special"))
        extra = p.get("app_extra") or {}
        gv = general_view(general, joy if isinstance(joy, dict) else None) if isinstance(general, dict) else None
        jv = joyclub_view(joy, general) if isinstance(joy, dict) and isinstance(general, dict) else None
        return {
            "label": label,
            "accounts": accounts,
            "rev": p.get("rev", 0),
            "updated_at": p.get("updated_at"),
            "available": gv is not None,
            "script_version": p.get("script_version"),
            "general": _with_extra(gv, extra.get("general")),
            "joyclub_special": special,
            "joyclub": _with_extra(jv, extra.get("joyclub")),
            "effective": None if gv is None else {"general": gv, "joyclub": jv if special and jv is not None else gv},
        }

    def remove(self, pid: str) -> None:
        if self.persons.pop(pid, None) is not None:
            self.rev += 1
            self._save()


class AwoChecks:
    """Prüfdatensätze je Person und Event (die letzten 5 je Event, höchstens 200 Events, 30 Tage).

    0.16 (awo_write_v1, docs/SYNC.md „Letzte Änderung gewinnt“): Datensätze kommen vom Userscript (Webhook,
    ``source`` "script") und aus JOY+ (``POST /v1/awo_checks``, ``source`` "joyplus"). Gültig ist je Event und
    Person der Datensatz mit dem jüngsten Berechnungszeitpunkt ``computed_at`` (ms), gleich aus welcher Quelle.
    Ein Datensatz desselben Stands (Gäste-Hash und Einstellungen) ersetzt einen älteren, nie einen neueren.
    Mit ``now`` (Uhr des Senders) gleicht HA abweichende Geräteuhren aus.
    """

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, 1, AWO_STORE)
        self.data: dict[str, dict[str, list[dict[str, Any]]]] = {}

    async def async_load(self) -> None:
        self.data = (await self._store.async_load() or {}).get("persons") or {}
        self._cleanup()

    @staticmethod
    def source_of(item: dict[str, Any]) -> str:
        """Quelle eines Datensatzes; ältere Datensätze ohne ``source`` an ``script`` erkennen."""
        if item.get("source") in AWO_SOURCES:
            return item["source"]
        return "joyplus" if str(item.get("script") or "").lower().startswith("joyplus") else "script"

    @staticmethod
    def ts_of(item: dict[str, Any]) -> int:
        """Berechnungszeitpunkt in ms; ältere Datensätze ohne gültiges ``computed_at`` nach Eingang."""
        v = item.get("computed_at")
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 10**12:
            return int(v)
        try:
            return int(datetime.fromisoformat(str(item.get("received_at"))).timestamp() * 1000)
        except (TypeError, ValueError):
            return 0

    def _cleanup(self) -> None:
        old = (dt_util.utcnow() - timedelta(days=AWO_KEEP_DAYS)).isoformat()
        for pid, evs in list(self.data.items()):
            for eid in list(evs):
                fresh = [c for c in evs[eid] if str(c.get("received_at") or "") >= old]
                evs[eid] = sorted(fresh, key=self.ts_of)[-AWO_PER_EVENT:]
                if not evs[eid]:
                    del evs[eid]
            if len(evs) > AWO_MAX_EVENTS:
                for eid in sorted(evs, key=lambda e: self.ts_of(evs[e][-1]))[:len(evs) - AWO_MAX_EVENTS]:
                    del evs[eid]
            if not evs:
                del self.data[pid]

    def add(self, pid: str, payload: dict[str, Any], source: str | None = None) -> dict[str, Any] | None:
        """Datensatz übernehmen. ``None`` bei ungültigen Daten, sonst ``{accepted, clock_offset_ms, current}``:
        ``accepted`` heißt, er ist jetzt der gültige Stand des Events; sonst steht der neuere in ``current``."""
        eid = str(payload.get("event_id") or "")
        guests = payload.get("guests")
        if not eid.isdigit() or not isinstance(guests, list) or len(guests) > AWO_MAX_GUESTS:
            return None
        if not isinstance(payload.get("awo"), dict):
            return None
        server_ms = int(dt_util.utcnow().timestamp() * 1000)
        offset = 0
        now = payload.get("now")
        if isinstance(now, (int, float)) and not isinstance(now, bool) and abs(server_ms - now) > AWO_CLOCK_TOLERANCE_MS:
            offset = int(server_ms - now)
        item = {k: payload.get(k) for k in ("event_id", "guest_hash", "guests", "tabs", "awo", "cfg", "computed_at", "script")}
        ts = item.get("computed_at")
        item["computed_at"] = int(ts) + offset if isinstance(ts, (int, float)) and not isinstance(ts, bool) and ts > 10**12 else server_ms
        item["computed_at"] = min(item["computed_at"], server_ms)  # nichts aus der Zukunft
        item["account"] = (payload.get("account") or {}).get("nick") if isinstance(payload.get("account"), dict) else None
        item["source"] = source if source in AWO_SOURCES else self.source_of(item)
        item["received_at"] = dt_util.utcnow().isoformat()
        lst = self.data.setdefault(pid, {}).setdefault(eid, [])
        same = [c for c in lst if c.get("guest_hash") == item["guest_hash"] and c.get("cfg") == item["cfg"]]
        if any(self.ts_of(c) >= item["computed_at"] for c in same):
            pass  # derselbe Stand ist schon gleich alt oder neuer berechnet: nichts ändern
        else:
            for c in same:
                lst.remove(c)
            lst.append(item)
            self._cleanup()
            self._store.async_delay_save(lambda: {"persons": self.data}, 5)
        cur = max(self.data.get(pid, {}).get(eid) or [item], key=self.ts_of)
        return {"accepted": cur is item, "clock_offset_ms": offset,
                "current": {"person_id": pid, **{k: v for k, v in cur.items() if k != "guests"}, "source": self.source_of(cur)}}

    def get(self, event_id: str | None, pids: set[str] | None = None, source: str | None = None) -> list[dict[str, Any]]:
        out = []
        for pid, evs in self.data.items():
            if pids is not None and pid not in pids:
                continue
            for eid, lst in evs.items():
                if event_id and eid != event_id:
                    continue
                out.extend({"person_id": pid, **c, "source": self.source_of(c)} for c in lst
                           if source is None or self.source_of(c) == source)
        return sorted(out, key=self.ts_of)

    def latest(self, event_ids: list[str], pids: set[str] | None = None, source: str | None = None) -> list[dict[str, Any]]:
        """Je Event und Person der gültige (jüngst berechnete) Datensatz, ohne Gästeliste."""
        out = []
        wanted = set(event_ids)
        for pid, evs in self.data.items():
            if pids is not None and pid not in pids:
                continue
            for eid in wanted & set(evs):
                cand = [c for c in evs[eid] if source is None or self.source_of(c) == source]
                if cand:
                    c = max(cand, key=self.ts_of)
                    out.append({"person_id": pid, **{k: v for k, v in c.items() if k != "guests"},
                                "source": self.source_of(c)})
        return sorted(out, key=lambda c: (c.get("event_id") or "", c.get("person_id") or ""))

    def remove(self, pid: str) -> None:
        if self.data.pop(pid, None) is not None:
            self._store.async_delay_save(lambda: {"persons": self.data}, 5)


def app_config_of(hass: HomeAssistant) -> AppConfig:
    return hass.data[DOMAIN]["app_config"]


def awo_checks_of(hass: HomeAssistant) -> AwoChecks:
    return hass.data[DOMAIN]["awo_checks"]
