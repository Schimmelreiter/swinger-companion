"""0.17: Abgleich über Home Assistant nach docs/SYNC.md – „Letzte Änderung gewinnt“ (sync_v1).

Ein gemeinsamer Speicher für alles, was Userscript-Instanzen und JOY+-Instanzen über HA abgleichen. Jede Einheit
(``unit``) hat genau einen gültigen Stand: den mit dem jüngsten Änderungszeitpunkt ``ts`` (ms). Bei Gleichstand
behält HA seinen Stand. Löschen ist eine Änderung wie jede andere (Löschmarke, 90 Tage).

Bereiche (erster Teil der Einheit):

- ``cfg/general/…``, ``cfg/joyclub/…``, ``cfg/joyclub_special``: eine Einheit je Einstellung (Blatt im Format des
  Skripts, Pfad wie JSON Pointer: ``/`` trennt, ``~1`` = ``/``, ``~0`` = ``~``). HA hält daraus die Abschnitte
  der Einstellungen je Person (``app_config``) aktuell.
- ``fick/<id>/status|note|alias``, ``fick/<id>/meet/<meet-id>``, ``fick/<id>/create``, ``fick/<id>`` (Löschen):
  Felder der Fickliste. Angenommene Änderungen gehen wie bisher als „Änderungen aus HA“ an das Skript.
- ``ign/<plattform>/<profil>``: interne Ignorierliste (wen ein Partner aus welchem Grund ignoriert).
- ``white/<plattform>/<schlüssel>``: Ausnahmen der internen Ignorierliste.
- ``f3/…`` (0.20): Fickliste Format 3 (docs/FORMAT3.md), gemeinsam für alle eigenen Personen im Bereich ``f3.F3_PID``.

``seq`` ist eine laufende Nummer über alle Personen: ``since`` liefert alles mit größerer Nummer.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Callable
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from . import f3
from .const import DOMAIN

SYNC_STORE = f"{DOMAIN}.sync"
NAMESPACES = ("cfg", "fick", "ign", "white", "f3")
CFG_SECTIONS = ("general", "joyclub", "joyclub_special")
CLOCK_TOLERANCE_MS = 5000
MAX_UNIT_BYTES = 16 * 1024    # docs/SYNC.md: darüber ankündigen
MAX_CHANGES = 2000            # je Anfrage
MAX_ITEMS = 1000              # je Antwort, Rest mit ``more``
TOMBSTONE_DAYS = 90
_UNIT_RE = re.compile(r"^(cfg|fick|ign|white|f3)/[^\s]{1,400}$")
_FICK_RE = re.compile(r"^fick/([^/]{1,80})(?:/(status|note|alias|create|meet/[A-Za-z0-9_.:-]{1,40}|media/[0-9a-f]{64}|bezug/[^/]{1,80}))?$")


class SyncError(ValueError):
    """Ungültige Änderung (die Einheit wird abgelehnt, die übrigen nicht)."""


def now_ms() -> int:
    return int(dt_util.utcnow().timestamp() * 1000)


def clock_offset(client_now: Any, server_ms: int | None = None) -> int:
    """Abweichung der Uhr des Senders (``now``) von HA in ms; 0 innerhalb der Toleranz."""
    server_ms = now_ms() if server_ms is None else server_ms
    if isinstance(client_now, (int, float)) and not isinstance(client_now, bool) and client_now > 0:
        off = int(server_ms - client_now)
        if abs(off) > CLOCK_TOLERANCE_MS:
            return off
    return 0


# ---------- Einstellungen: Abschnitt ↔ Einheiten ----------

def _esc(k: str) -> str:
    return str(k).replace("~", "~0").replace("/", "~1")


def _unesc(k: str) -> str:
    return k.replace("~1", "/").replace("~0", "~")


def flatten(value: Any, prefix: str) -> dict[str, Any]:
    """Blätter eines Abschnitts: Objekte werden zerlegt, alles andere (auch Listen, leere Objekte) ist ein Blatt."""
    if isinstance(value, dict) and value:
        out: dict[str, Any] = {}
        for k, v in value.items():
            out.update(flatten(v, f"{prefix}/{_esc(k)}"))
        return out
    return {prefix: copy.deepcopy(value)}


def unflatten(leaves: dict[str, Any], prefix: str) -> Any:
    """Abschnitt aus seinen Blättern (Gegenstück zu ``flatten``); ``None``, wenn es keine gibt."""
    if prefix in leaves:
        return copy.deepcopy(leaves[prefix])
    out: dict[str, Any] = {}
    found = False
    for unit, v in sorted(leaves.items()):
        if not unit.startswith(prefix + "/"):
            continue
        found = True
        parts = [_unesc(p) for p in unit[len(prefix) + 1:].split("/")]
        cur = out
        for p in parts[:-1]:
            nxt = cur.get(p)
            if not isinstance(nxt, dict):
                nxt = cur[p] = {}
            cur = nxt
        cur[parts[-1]] = copy.deepcopy(v)
    return out if found else None


def _jtype(v: Any) -> str:
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "num"
    if isinstance(v, str):
        return "str"
    if isinstance(v, list):
        return "list"
    return "obj"


def check_cfg(unit: str, value: Any, current: Any, has_current: bool) -> Any:
    """Eine Einstellung prüfen: Blatt (kein volles Objekt), Typ wie bisher (sofern es sie schon gibt)."""
    if unit == "cfg/joyclub_special":
        if not isinstance(value, bool):
            raise SyncError("joyclub_special: true oder false")
        return value
    if not any(unit.startswith(f"cfg/{s}/") for s in ("general", "joyclub")):
        raise SyncError("cfg/general/…, cfg/joyclub/… oder cfg/joyclub_special")
    if isinstance(value, dict) and value:
        raise SyncError("eine Einheit je Einstellung: kein Objekt, sondern seine Blätter schicken")
    if has_current and current is not None and value is not None and _jtype(current) != _jtype(value):
        raise SyncError(f"Typ {_jtype(value)} statt {_jtype(current)}")
    # feste Länge nur für Zahlenreihen (Altersgrenzen, Gewichte); Namenslisten wie Profiltypen dürfen wachsen
    if has_current and isinstance(current, list) and isinstance(value, list) and len(current) != len(value) \
            and current and all(_jtype(x) == "num" for x in current):
        raise SyncError(f"Liste mit {len(current)} Werten erwartet")
    return value


# ---------- Speicher ----------

class SyncHub:
    """Einheiten je Person (Config-Eintrag): ``{unit: {ts, by, seq, v | del}}``, dazu die laufende Nummer ``seq``."""

    def __init__(self, hass: HomeAssistant | None) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] | None = Store(hass, 1, SYNC_STORE) if hass is not None else None
        self.seq = 0
        self.persons: dict[str, dict[str, dict[str, Any]]] = {}
        # Prüfer je Bereich (person_id, unit, value, current, has_current) → bereinigter Wert; wirft SyncError
        self.checks: dict[str, Callable[[str, str, Any, Any, bool], Any]] = {}
        # wird nach angenommenen Änderungen gerufen: (person_id, [units], by)
        self.listeners: list[Callable[[str, list[str], str], None]] = []

    async def async_load(self) -> None:
        if self._store is None:
            return
        d = await self._store.async_load() or {}
        self.seq = int(d.get("seq") or 0)
        self.persons = {k: v for k, v in (d.get("persons") or {}).items() if isinstance(v, dict)}
        self.cleanup()

    def _save(self) -> None:
        if self._store is not None:
            self._store.async_delay_save(lambda: {"seq": self.seq, "persons": self.persons}, 2)

    def cleanup(self) -> None:
        old = now_ms() - TOMBSTONE_DAYS * 86400_000
        for units in self.persons.values():
            for u in [u for u, x in units.items() if x.get("del") and x.get("ts", 0) < old]:
                del units[u]

    # ---- lesen ----
    def get(self, pid: str, unit: str) -> dict[str, Any] | None:
        return (self.persons.get(pid) or {}).get(unit)

    def values(self, pid: str, prefix: str) -> dict[str, Any]:
        """Gültige Werte (ohne Löschmarken) unterhalb eines Präfixes."""
        return {u: x.get("v") for u, x in (self.persons.get(pid) or {}).items()
                if not x.get("del") and (u == prefix or u.startswith(prefix + "/"))}

    @staticmethod
    def item(pid: str, unit: str, x: dict[str, Any]) -> dict[str, Any]:
        out = {"person_id": pid, "unit": unit, "ts": x.get("ts", 0), "by": x.get("by") or "", "seq": x.get("seq", 0)}
        if x.get("del"):
            out["deleted"] = True
        else:
            out["value"] = copy.deepcopy(x.get("v"))
        return out

    def since(self, seq: int, pids: set[str] | None = None, prefixes: tuple[str, ...] = (),
              exclude: tuple[str, ...] = (), limit: int = MAX_ITEMS) -> tuple[list[dict[str, Any]], int, bool]:
        """Alles mit ``seq`` größer als ``seq`` (aufsteigend); Rückgabe: Einträge, neuer Stand, ``more``."""
        hits = []
        if pids is not None and (not prefixes or any(p.startswith(f3.F3_PREFIX) for p in prefixes)):
            pids = set(pids) | {f3.F3_PID}   # Format 3 gehört allen eigenen Personen
        for pid, units in self.persons.items():
            if pids is not None and pid not in pids:
                continue
            for u, x in units.items():
                if x.get("seq", 0) <= seq:
                    continue
                if prefixes and not any(u == p.rstrip("/") or u.startswith(p) for p in prefixes):
                    continue
                if exclude and any(u == p.rstrip("/") or u.startswith(p) for p in exclude):
                    continue
                hits.append((x.get("seq", 0), pid, u, x))
        hits.sort(key=lambda h: h[0])
        more = len(hits) > limit
        hits = hits[:limit]
        new_seq = hits[-1][0] if more else max(self.seq, seq)
        return [self.item(pid, u, x) for _s, pid, u, x in hits], new_seq, more

    # ---- schreiben ----
    def _set(self, pid: str, unit: str, ts: int, by: str, value: Any = None, deleted: bool = False) -> dict[str, Any]:
        self.seq += 1
        x: dict[str, Any] = {"ts": int(ts), "by": str(by or "")[:80], "seq": self.seq}
        if deleted:
            x["del"] = True
        else:
            x["v"] = copy.deepcopy(value)
        self.persons.setdefault(pid, {})[unit] = x
        return x

    def put(self, pid: str, changes: Any, by: str, offset: int = 0, server_ms: int | None = None) -> list[dict[str, Any]]:
        """Änderungen eines Partners übernehmen (je Einheit: neuer ``ts`` gewinnt, Gleichstand behält HA)."""
        server_ms = now_ms() if server_ms is None else server_ms
        results: list[dict[str, Any]] = []
        changed: list[str] = []
        changed_f3: list[str] = []
        for c in changes[:MAX_CHANGES] if isinstance(changes, list) else []:
            unit = str(c.get("unit") or "") if isinstance(c, dict) else ""
            res: dict[str, Any] = {"unit": unit}
            results.append(res)
            ts = c.get("ts") if isinstance(c, dict) else None
            if not _UNIT_RE.match(unit) or not isinstance(ts, (int, float)) or isinstance(ts, bool) or ts < 0:
                res.update(accepted=False, error="unit (cfg|fick|ign|white|f3/…) und ts (ms) nötig")
                continue
            p = f3.F3_PID if unit.startswith(f3.F3_PREFIX) else pid   # Format 3: ein Bereich für alle
            deleted = bool(c.get("deleted"))
            if not deleted and "value" not in c:
                res.update(accepted=False, error="value oder deleted: true nötig")
                continue
            ts = min(int(ts) + offset if ts > 0 else int(ts), server_ms)  # nichts aus der Zukunft
            if not deleted and (gone := self.deleted_since(p, unit, ts)) is not None:
                # 0.18.4: älter als das Löschen des ganzen Eintrags (docs/SYNC.md 2.3)
                res.update(accepted=False, error="Eintrag gelöscht",
                           **{k: v for k, v in self.item(p, unit, gone).items() if k not in ("person_id", "unit")})
                continue
            cur = self.get(p, unit)
            if cur is not None and cur.get("ts", 0) >= ts:
                res.update(accepted=False, **{k: v for k, v in self.item(p, unit, cur).items() if k not in ("person_id", "unit")})
                continue
            value = None
            if not deleted:
                try:
                    limit = f3.max_bytes(unit, MAX_UNIT_BYTES)
                    if len(json.dumps(c["value"], separators=(",", ":"))) > limit:
                        raise SyncError(f"größer als {limit // 1024} KB: ankündigen")
                    if unit.startswith(f3.F3_PREFIX):
                        value = f3.check(unit, c["value"])
                    else:
                        check = self.checks.get(unit.split("/", 1)[0])
                        has = cur is not None and not cur.get("del")
                        value = check(pid, unit, c["value"], cur.get("v") if has else None, has) if check else c["value"]
                except (SyncError, TypeError, ValueError) as err:
                    res.update(accepted=False, error=str(err))
                    continue
            elif unit.startswith(f3.F3_PREFIX) and f3.parse(unit) is None:
                res.update(accepted=False, error="unbekannte Einheit (docs/FORMAT3.md)")
                continue
            elif (chk := self.checks.get(unit.split("/", 1)[0] + ":del")) is not None:
                try:
                    chk(pid, unit, None, None, False)
                except SyncError as err:
                    res.update(accepted=False, error=str(err))
                    continue
            x = self._set(p, unit, ts, by, value, deleted)
            res.update(accepted=True, ts=x["ts"], seq=x["seq"])
            (changed_f3 if p == f3.F3_PID else changed).append(unit)
        if changed or changed_f3:
            self._save()
            for fn in self.listeners:
                if changed:
                    fn(pid, changed, by)
                if changed_f3:
                    fn(f3.F3_PID, changed_f3, by)
        return results

    def deleted_since(self, pid: str, unit: str, ts: int) -> dict[str, Any] | None:
        """Löschmarke von ``fick/<id>``, wenn ``unit`` ein Feld dieses Eintrags ist und nicht jünger als das Löschen."""
        if unit.startswith(f3.F3_PREFIX):
            rec = f3.record_unit(unit)
            x = self.get(pid, rec) if rec else None
            return x if x is not None and x.get("del") and x.get("ts", 0) >= ts else None
        fu = fick_unit(unit)
        if fu is None or fu[1] == "":
            return None
        x = self.get(pid, f"fick/{fu[0]}")
        return x if x is not None and x.get("del") and x.get("ts", 0) >= ts else None

    def observe(self, pid: str, unit: str, value: Any, ts: int, by: str, deleted: bool = False) -> bool:
        """Stand aus einem bisherigen Weg (Skript-Übertragung, alte Schnittstellen) eintragen – ebenfalls nur,
        wenn er neuer ist und sich vom gültigen unterscheidet. Ruft keine Beobachter."""
        if not deleted and self.deleted_since(pid, unit, ts) is not None:
            return False  # 0.18.4: ein älterer Stand des Skripts belebt einen gelöschten Eintrag nicht
        cur = self.get(pid, unit)
        if cur is not None:
            same = bool(cur.get("del")) == deleted and (deleted or cur.get("v") == value)
            if same or cur.get("ts", 0) >= ts:
                return False
        self._set(pid, unit, ts, by, value, deleted)
        self._save()
        return True

    def observe_section(self, pid: str, sec: str, value: Any, ts: int, by: str) -> int:
        """Ein ganzer Einstellungs-Abschnitt (bisherige Wege): geänderte Blätter mit ``ts``, weggefallene als Löschmarke."""
        prefix = f"cfg/{sec}"
        new = {prefix: bool(value)} if sec == "joyclub_special" else flatten(value if isinstance(value, dict) else {}, prefix)
        old = self.values(pid, prefix)
        n = 0
        for u, v in new.items():
            n += self.observe(pid, u, v, ts, by)
        for u in old:
            if u not in new:
                n += self.observe(pid, u, None, ts, by, deleted=True)
        return n

    def section(self, pid: str, sec: str) -> Any:
        prefix = f"cfg/{sec}"
        if sec == "joyclub_special":
            x = self.get(pid, prefix)
            return None if x is None or x.get("del") else bool(x.get("v"))
        return unflatten(self.values(pid, prefix), prefix)

    def remove(self, pid: str) -> None:
        if self.persons.pop(pid, None) is not None:
            self._save()


def fick_unit(unit: str) -> tuple[str, str] | None:
    """``fick/<id>[/feld]`` → (id, feld); feld leer = die Person selbst."""
    m = _FICK_RE.match(unit)
    return (m.group(1), m.group(2) or "") if m else None


def f3_view(hub: SyncHub) -> dict[str, dict[str, Any]]:
    """Format 3: alle Sammlungen als Datensätze (docs/FORMAT3.md)."""
    return f3.view(hub.persons.get(f3.F3_PID) or {})


def sync_of(hass: HomeAssistant) -> SyncHub:
    return hass.data[DOMAIN]["app_sync"]


# ---------- Anbindung an Einstellungen und Fickliste ----------

def _by_kind(who: str) -> str:
    """Wer einen Abschnitt zuletzt geändert hat: ein Skript ("script") oder eine App ("app")."""
    return "script" if str(who).startswith("script") else "app"


def _entry(hass: HomeAssistant, pid: str) -> Any:
    e = hass.config_entries.async_get_entry(pid)
    return e if e is not None and e.domain == DOMAIN and hasattr(e, "runtime_data") else None


def _check_meet(value: Any, mid: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise SyncError("Treffen: Objekt erwartet")
    date = str(value.get("date") or "")
    if len(date) != 10 or date[4] != "-" or date[7] != "-":
        raise SyncError("Treffen: date JJJJ-MM-TT erwartet")
    meet = {"id": mid, "date": date, "where": str(value.get("where") or "")[:200], "club": str(value.get("club") or "")[:200],
            "note": str(value.get("note") or "")[:2000], "link": str(value.get("link") or "")[:500]}
    t = str(value.get("time") or "")
    if len(t) == 5 and t[2] == ":":
        meet["time"] = t
    return meet


def _media_key(entry: Any, fid: str, sha: str) -> tuple[str, dict[str, Any]] | None:
    """(Schlüssel, Angaben) des Mediums ``sha`` beim Eintrag ``fid``."""
    for k, info in (entry.runtime_data.data.pics.get(fid) or {}).items():
        if info.get("sha") == sha:
            return k, info
    return None


def _unlink(path: Any) -> None:
    path.unlink(missing_ok=True)


def setup_bridges(hass: HomeAssistant, hub: SyncHub) -> None:
    """Einheiten ↔ bisherige Ablagen. Läuft einmal beim Start (nach dem Laden von Einstellungen und Speicher)."""
    from .app_config import app_config_of  # noqa: PLC0415
    from .app_fick import MAX_NOTES, check_create  # noqa: PLC0415
    from .data import BEZUG_ARTEN, BEZUG_TEXT_MAX, STATUSES  # noqa: PLC0415

    cfg = app_config_of(hass)

    # Einstellungen: was über die bisherigen Wege kommt (Skript ``cfg``, PUT der App, POP+), wird je Blatt eingetragen
    def cfg_changed(pid: str, sec: str, value: Any, who: str) -> None:
        if pid and sec in CFG_SECTIONS:
            hub.observe_section(pid, sec, value, now_ms(), who)

    cfg.on_change.append(cfg_changed)
    # Erststand: Personen mit Einstellungen, die der Speicher noch nicht kennt (Zeitpunkt = letzte Änderung)
    for pid, p in cfg.persons.items():
        for sec in CFG_SECTIONS:
            if sec in p and not hub.values(pid, f"cfg/{sec}"):
                try:
                    ts = int(dt_util.parse_datetime(str(p.get("updated_at"))).timestamp() * 1000)  # type: ignore[union-attr]
                except (TypeError, ValueError, AttributeError):
                    ts = 1
                hub.observe_section(pid, sec, p[sec], ts, (p.get("by") or {}).get(sec) or "script")

    hub.checks["cfg"] = lambda pid, unit, v, cur, has: check_cfg(unit, v, cur, has)

    def cfg_units(pid: str, units: list[str], who: str) -> None:
        for sec in CFG_SECTIONS:
            if any(u == f"cfg/{sec}" or u.startswith(f"cfg/{sec}/") for u in units):
                val = hub.section(pid, sec)
                if val is not None:
                    cfg.set_section(pid, sec, val, _by_kind(who), who)

    hub.listeners.append(cfg_units)

    # Fickliste
    def fick_check(pid: str, unit: str, value: Any, _cur: Any, _has: bool) -> Any:
        fu = fick_unit(unit)
        if fu is None:
            raise SyncError("fick/<id>/status|note|alias|create|meet/<id> oder fick/<id> (löschen)")
        fid, field = fu
        entry = _entry(hass, pid)
        if entry is None:
            raise SyncError("Person unbekannt")
        d = entry.runtime_data.data
        if field.startswith("bezug/"):
            other = field[6:]
            if other == fid:
                raise SyncError("bezug: nicht auf sich selbst")
            if not isinstance(value, dict) or value.get("art") not in BEZUG_ARTEN:
                raise SyncError(f"bezug: {{art: {'|'.join(BEZUG_ARTEN)}, text?}}")
            for x in (fid, other):
                if not (d.person(x) is not None or (x in d.changes and d.changes[x].get("create"))
                        or hub.get(pid, f"fick/{x}/create") is not None):
                    raise SyncError(f"{x}: Eintrag unbekannt")
            return {"art": value["art"], "text": str(value.get("text") or "").strip()[:BEZUG_TEXT_MAX]}
        if field.startswith("media/"):
            raise SyncError("Medien: hochladen über /v1/sync/announce, entfernen mit deleted: true")
        if field == "create":
            cr = check_create({"id": fid, "create": value})
            return cr
        if field == "":
            if value is not True:
                raise SyncError("fick/<id>: nur löschen (deleted: true)")
            return True
        known = d.person(fid) is not None or fid in d.changes and d.changes[fid].get("create") \
            or (hub.get(pid, f"fick/{fid}/create") is not None)
        if not known:
            raise SyncError(f"{fid}: Eintrag unbekannt (erst fick/{fid}/create)")
        if field == "status":
            if value is not None and value not in STATUSES:
                raise SyncError(f"status: {value!r} (want, done, no, never oder null)")
            return value
        if field == "note":
            if not isinstance(value, str) or len(value) > MAX_NOTES:
                raise SyncError(f"note: Text bis {MAX_NOTES} Zeichen")
            return value
        if field == "alias":
            if not isinstance(value, str):
                raise SyncError("alias: Text")
            return value.strip()[:60]
        return _check_meet(value, field.split("/", 1)[1])

    def fick_del_check(pid: str, unit: str, _v: Any, _c: Any, _h: bool) -> None:
        fu = fick_unit(unit)
        if fu is None or not (fu[1] == "" or fu[1].startswith(("meet/", "media/", "bezug/"))):
            raise SyncError("löschen: ganze Einträge (fick/<id>), Treffen (fick/<id>/meet/<id>), Medien "
                            "(fick/<id>/media/<sha256>) oder Bezüge (fick/<id>/bezug/<id>); Felder leer setzen")
        if fu[1].startswith("media/"):
            # 0.18.4 (media_delete_v1): nur Medien, die JOY+ hochgeladen hat; Bilder des Skripts kämen sofort wieder
            entry = _entry(hass, pid)
            hit = _media_key(entry, fu[0], fu[1][6:]) if entry is not None else None
            if hit is None:
                raise SyncError("Medium unbekannt")
            if hit[1].get("by") != "joyplus":
                raise SyncError("Bild aus dem Skript: dort entfernen")

    from . import pic_dir  # noqa: PLC0415

    hub.checks["fick"] = fick_check
    hub.checks["fick:del"] = fick_del_check

    def fick_units(pid: str, units: list[str], who: str) -> None:
        from homeassistant.helpers.dispatcher import async_dispatcher_send  # noqa: PLC0415

        from .const import SIGNAL_UPDATE  # noqa: PLC0415

        entry = _entry(hass, pid)
        if entry is None:
            return
        d = entry.runtime_data.data
        now = now_ms()
        done = False
        for u in units:
            fu = fick_unit(u)
            x = hub.get(pid, u)
            if fu is None or x is None:
                continue
            fid, field = fu
            ts = int(x.get("ts") or now)
            if field == "":
                if x.get("del"):
                    if d.person(fid) is None:
                        d.changes.pop(fid, None)  # 0.18.4: nur in JOY+ angelegt, kein Skript kennt sie: sofort weg
                    else:
                        d.change(fid, now, ts=ts, delete=True)
                    done = True
                continue
            if field.startswith("bezug/"):
                # 0.19: ein Bezug gilt für beide Einträge – die Gegenseite bekommt dieselbe Änderung mit derselben Zeit
                other = field[6:]
                val = None if x.get("del") else x.get("v")
                d.change(fid, now, ts=ts, bezug=(other, val))
                d.change(other, now, ts=ts, bezug=(fid, val))
                hub.observe(pid, f"fick/{other}/bezug/{fid}", val, ts, who, deleted=val is None)
                done = True
                continue
            if field.startswith("media/"):
                hit = _media_key(entry, fid, field[6:]) if x.get("del") else None
                if hit is not None:
                    info = d.pics[fid].pop(hit[0])
                    if not d.pics[fid]:
                        del d.pics[fid]
                    hass.async_add_executor_job(_unlink, pic_dir(hass, entry) / info["file"])
                    done = True
                continue
            # eine jüngere Änderung belebt einen gelöschten Eintrag wieder
            pres = hub.get(pid, f"fick/{fid}")
            if not x.get("del") and pres is not None and pres.get("del") and pres.get("ts", 0) < ts:
                hub.observe(pid, f"fick/{fid}", True, ts, who)
            if field == "create":
                d.change(fid, now, ts=ts, create=x.get("v"))
            elif field == "status":
                d.change(fid, now, ts=ts, status=x.get("v"))
            elif field == "note":
                d.change(fid, now, ts=ts, notes=x.get("v") or "")
            elif field == "alias":
                d.change(fid, now, ts=ts, alias=x.get("v") or "")
            elif field.startswith("meet/") and x.get("del"):
                d.change(fid, now, ts=ts, meet_del=field.split("/", 1)[1])
            elif field.startswith("meet/"):
                have = {m.get("id") for p in d.persons if p["id"] == fid for m in (p.get("app") or {}).get("meets") or []}
                mid = (x.get("v") or {}).get("id")
                if mid not in have:
                    d.change(fid, now, ts=ts, meet={**x.get("v"), "at": ts})
                elif (c := d.changes.get(fid)) and any(m.get("id") == mid for m in c.get("meetsDel") or []):
                    # das Skript hat es noch: eine offene Löschung desselben Treffens entfällt
                    c["meetsDel"] = [m for m in c["meetsDel"] if m.get("id") != mid]
                    if not c["meetsDel"]:
                        del c["meetsDel"]
                    if set(c) <= {"rev"}:
                        del d.changes[fid]
            done = True
        if done:
            entry.runtime_data.store.async_delay_save(d.as_dict, 1)
            async_dispatcher_send(hass, SIGNAL_UPDATE.format(entry.entry_id))

    hub.listeners.append(fick_units)

    def item_check(pid: str, unit: str, value: Any, _cur: Any, _has: bool) -> Any:
        parts = unit.split("/")
        if len(parts) < 3 or not parts[1] or not parts[2]:
            raise SyncError(f"{parts[0]}/<plattform>/<schlüssel>")
        if not isinstance(value, dict):
            raise SyncError("Objekt erwartet")
        return value

    hub.checks["ign"] = item_check
    hub.checks["white"] = item_check


def observe_fick(hub: SyncHub, entry: Any, offset: int, who: str) -> int:
    """Stand der Fickliste nach einer Übertragung des Skripts: Felder mit ihrer Änderungszeit eintragen (neuere
    gewinnen), verschwundene Einträge als gelöscht. Rückgabe: Anzahl geänderter Einheiten."""
    pid = entry.entry_id
    d = entry.runtime_data.data
    server = now_ms()

    def t(v: Any) -> int:
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 10**11:
            return min(int(v) + offset, server)
        return 1  # Stand ohne Zeitpunkt: älter als alles, was ausdrücklich geändert wurde

    n = 0
    ids = set()
    for p in d.persons:
        fid = str(p["id"])
        ids.add(fid)
        pres = hub.get(pid, f"fick/{fid}")
        c = d.changes.get(fid) or {}
        if pres is None or (pres.get("del") and not c.get("deleteAt")):
            n += hub.observe(pid, f"fick/{fid}", True, server if pres is not None else 1, who)
        n += hub.observe(pid, f"fick/{fid}/status", p.get("status"), t(p.get("status_at")), who)
        n += hub.observe(pid, f"fick/{fid}/note", p.get("notes_full") or "", t(p.get("notes_at")), who)
        n += hub.observe(pid, f"fick/{fid}/alias", p.get("alias") or "", t(p.get("alias_at")), who)
        listed = set()
        for m in (p.get("app") or {}).get("meets") or []:
            if m.get("id"):
                listed.add(str(m["id"]))
                v = {k: m[k] for k in ("id", "date", "time", "where", "club", "note", "link") if k in m}
                n += hub.observe(pid, f"fick/{fid}/meet/{m['id']}", v, t(m.get("at")), who)
        # 0.19: Bezüge mit ihrer Zeit; nicht mehr gemeldete (außer noch wartende) gelten als gelöst
        bz = set()
        for b in p.get("bezug") or []:
            bz.add(b["id"])
            n += hub.observe(pid, f"fick/{fid}/bezug/{b['id']}", {"art": b["art"], "text": b.get("text") or ""}, t(b.get("at")), who)
        wait_bz = {str(b.get("id")) for b in c.get("bezug") or []}
        for unit, x in list((hub.persons.get(pid) or {}).items()):
            if unit.startswith(f"fick/{fid}/bezug/") and not x.get("del"):
                oid = unit.split("/bezug/", 1)[1]
                if oid not in bz and oid not in wait_bz:
                    n += hub.observe(pid, unit, None, server, who, deleted=True)
        # Treffen, die das Skript nicht mehr meldet (dort gelöscht) – außer solchen, die noch auf das Skript warten
        waiting = {str(m.get("id")) for m in c.get("meets") or []}
        for unit, x in list((hub.persons.get(pid) or {}).items()):
            if unit.startswith(f"fick/{fid}/meet/") and not x.get("del"):
                mid = unit.rsplit("/", 1)[1]
                if mid not in listed and mid not in waiting:
                    n += hub.observe(pid, unit, None, server, who, deleted=True)
    created = {fid for fid, c in d.changes.items() if c.get("create")}
    for unit, x in list((hub.persons.get(pid) or {}).items()):
        fu = fick_unit(unit)
        if fu is None or fu[1] != "" or x.get("del") or fu[0] in ids or fu[0] in created:
            continue
        n += hub.observe(pid, unit, None, server, who, deleted=True)
    return n
