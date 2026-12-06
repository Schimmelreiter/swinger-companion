"""0.7: Gemeinsames Gedächtnis der Skripte in Home Assistant.

Die Skripte halten ihre gemeinsamen Ablagen (Fickliste "fick", Textvorlagen "tpl", eigene Konten "ich",
Einstellungen "meta") in jedem Browser selbst. Hier liegt eine lesbare Kopie für alle Browser, Rechner und Konten
(SQLite, <config>/swinger_companion/gedaechtnis.db, Tabelle eintrag). Abgleich in Deltas: jedes Skript schickt,
was sich bei ihm geändert hat, und bekommt alles, was seit seinem letzten Stand (seq) neu ist. Je Eintrag gewinnt
der neuere Stand (t = updatedAt bzw. at des Skripts); bei Gleichstand bleibt der vorhandene.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

ABLAGEN = {"fick", "tpl", "ich", "meta"}
MAX_ANTWORT = 1_500_000  # Zeichen JSON je Antwort, der Rest beim nächsten Aufruf ("more")
MAX_EINTRAEGE = 400


class Gedaechtnis:
    def __init__(self, pfad: Path) -> None:
        self.pfad = pfad
        self._lock = threading.Lock()
        self._db: sqlite3.Connection | None = None

    def _verbinden(self) -> sqlite3.Connection:
        if self._db is None:
            self.pfad.parent.mkdir(parents=True, exist_ok=True)
            db = sqlite3.connect(self.pfad, check_same_thread=False)
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("CREATE TABLE IF NOT EXISTS eintrag (ablage TEXT NOT NULL, id TEXT NOT NULL, t INTEGER NOT NULL,"
                       " seq INTEGER NOT NULL, quelle TEXT, daten TEXT NOT NULL, PRIMARY KEY (ablage, id))")
            db.execute("CREATE INDEX IF NOT EXISTS eintrag_seq ON eintrag (seq)")
            self._db = db
        return self._db

    def schliessen(self) -> None:
        with self._lock:
            if self._db is not None:
                self._db.close()
                self._db = None

    def abgleichen(self, seit: int, aenderungen: list[dict[str, Any]], quelle: str, versatz: int = 0) -> dict[str, Any]:
        """Änderungen übernehmen (neuere gewinnen), dann alles seit „seit“ liefern (ohne das gerade Geschickte).

        0.17 (docs/SYNC.md): ``versatz`` = Abweichung der Uhr des Senders (ms, aus ``now``); seine ``t`` werden
        umgerechnet. Beim ersten Abgleich (``seit`` 0) sagt die Antwort vorab, wie viel kommt (``gesamt``, ``bytes``)."""
        with self._lock:
            db = self._verbinden()
            seq = db.execute("SELECT COALESCE(MAX(seq), 0) FROM eintrag").fetchone()[0]
            angenommen: list[str] = []
            gesehen: set[tuple[str, str]] = set()
            with db:
                for a in aenderungen if isinstance(aenderungen, list) else []:
                    if not isinstance(a, dict):
                        continue
                    ablage, eid, t = str(a.get("s") or ""), str(a.get("id") or ""), a.get("t")
                    if ablage not in ABLAGEN or not eid or not isinstance(t, (int, float)) or "data" not in a:
                        continue
                    gesehen.add((ablage, eid))
                    t = int(t) + versatz if t > 0 else int(t)
                    alt = db.execute("SELECT t FROM eintrag WHERE ablage=? AND id=?", (ablage, eid)).fetchone()
                    if alt is not None and alt[0] >= t:
                        continue
                    seq += 1
                    db.execute("INSERT OR REPLACE INTO eintrag (ablage, id, t, seq, quelle, daten) VALUES (?,?,?,?,?,?)",
                               (ablage, eid, int(t), seq, quelle[:80],
                                json.dumps(a["data"], ensure_ascii=False, separators=(",", ":"))))
                    angenommen.append(f"{ablage}/{eid}")
            items: list[dict[str, Any]] = []
            groesse, letzte, mehr = 0, int(seit or 0), False
            for ablage, eid, t, s, daten in db.execute(
                    "SELECT ablage, id, t, seq, daten FROM eintrag WHERE seq > ? ORDER BY seq", (int(seit or 0),)):
                if (ablage, eid) in gesehen:
                    letzte = s
                    continue
                if items and (groesse + len(daten) > MAX_ANTWORT or len(items) >= MAX_EINTRAEGE):
                    mehr = True
                    break
                items.append({"s": ablage, "id": eid, "t": t, "data": json.loads(daten)})
                groesse += len(daten)
                letzte = s
            out = {"ok": True, "seq": letzte if mehr else max(letzte, seq), "items": items, "more": mehr,
                   "angenommen": len(angenommen), "clock_offset_ms": versatz}
            if not seit:
                n, b = db.execute("SELECT COUNT(*), COALESCE(SUM(LENGTH(daten)), 0) FROM eintrag").fetchone()
                out["gesamt"], out["bytes"] = n, b
            return out

    def zaehlen(self) -> dict[str, int]:
        with self._lock:
            db = self._verbinden()
            return {a: n for a, n in db.execute("SELECT ablage, COUNT(*) FROM eintrag GROUP BY ablage")}
