"""0.11: Fickliste und Medien für JOY+ (fickliste_v1, media_v1, media_thumbs).

Grundlage ist, was die Skripte schon heute an Home Assistant schicken: je Person (Config-Eintrag) die Fickliste und die
Bilder/Videos im Ordner ``swinger_companion/<entry_id>``. Hier wird daraus die Sicht der App:

- ``rev`` je Eintrag: beim Lesen wird jeder Eintrag mit seinem zuletzt ausgelieferten Stand verglichen (Prüfsumme);
  geändert → neuer ``rev``. Verschwundene Einträge werden zu Löschmarken (90 Tage).
- Medien werden über ihren SHA-256 angesprochen. Die Prüfsummen rechnet Home Assistant einmal im Hintergrund und merkt
  sie sich beim Bild; Vorschaubilder (``?w=``) entstehen einmal und liegen im Unterordner ``.thumbs``.
- Schreiben kann die App vorerst nur, was auch Home Assistant an die Skripte zurückgibt: Status, Anmerkung, eigener
  Name, neues Treffen. Die Skripte übernehmen das bei ihrer nächsten Übertragung.
"""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
import time
from datetime import timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import quote

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN, PIC_DIR
from .data import STATUSES

_LOGGER = logging.getLogger(__name__)

FICK_STORE = f"{DOMAIN}.fick_revs"
TOMBSTONE_DAYS = 90
THUMB_DIR = ".thumbs"
THUMB_SIZES = (160, 320, 640, 1280)
CONFLICT_FIELDS = ("status", "note", "alias")  # gleichzeitig geändert → 409 für dieses Feld
MAX_NOTES = 8000


def _hash(obj: Any) -> str:
    return hashlib.sha1(json.dumps(obj, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def file_sha256(path: Path) -> str | None:
    h = hashlib.sha256()
    try:
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
    except OSError:
        return None
    return h.hexdigest()


def make_thumb(src: Path, dst: Path, width: int) -> bool:
    """Verkleinertes JPEG (längste Seite = width) eines Bilds; False, wenn es kein Bild ist."""
    from PIL import Image, ImageOps

    try:
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((width, width))
            out = BytesIO()
            im.save(out, "JPEG", quality=82)
    except (OSError, ValueError):
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".tmp")
    tmp.write_bytes(out.getvalue())
    tmp.replace(dst)
    return True


def _ms_iso(v: Any) -> str | None:
    if isinstance(v, (int, float)) and v > 0:
        return dt_util.utc_from_timestamp(v / 1000 if v > 1e11 else v).isoformat()
    return None


def item_of(entry_id: str, p: dict[str, Any], view: dict[str, Any], pics: dict[str, dict[str, Any]], order: list[str],
            thumb: dict[str, Any] | None) -> dict[str, Any]:
    """Ein Eintrag der Fickliste (Sicht von Home Assistant inkl. noch nicht übernommener Änderungen) für die App."""
    app = p.get("app") or {}
    main = app.get("main") or {}
    origin = app.get("pics") or {}
    media = []
    for k in order:
        info = pics.get(k) or {}
        if not info.get("sha"):
            continue  # Prüfsumme wird noch gerechnet
        media.append({"sha": info["sha"], "kind": "video" if str(info.get("type", "")).startswith("video/") else "image",
                      "mime": info.get("type"), "bytes": info.get("size"), "added_at": info.get("at"),
                      "origin": (origin.get(k) or {}).get("pf") or None, "key": k})
    images = [m for m in media if m["kind"] == "image"]
    meets = list(app.get("meets") or [])
    if view.get("pending"):
        # Treffen aus HA/App, die das Skript noch nicht übernommen hat, stehen nur in den Änderungen
        meets = meets + [m for m in (view.get("_pending_meets") or []) if m.get("id") not in {x.get("id") for x in meets}]
    item = {
        "id": p["id"],
        "person_id": entry_id,
        "source": main.get("pf") or (p["profiles"][0]["pf"] if p.get("profiles") else "other"),
        "ext_id": main.get("uid") or None,
        "url": (p["profiles"][0]["url"] if p.get("profiles") else "") or main.get("url") or None,
        "name": p.get("nick") or p.get("name"),
        "alias": view.get("alias") or "",
        "type": p.get("type") or (app.get("ext") or {}).get("typ") or "",
        "ages": None,
        "location": (app.get("ext") or {}).get("city") or None,
        "profile": {"text": (app.get("ext") or {}).get("short")} if (app.get("ext") or {}).get("short") else None,
        "profiles": p.get("profiles") or [],
        "status": view.get("status"),
        "status_at": _ms_iso(view.get("status_at")),
        "note": view.get("notes_full") or "",
        "meets": sorted(meets, key=lambda m: f"{m.get('date') or ''}T{m.get('time') or ''}"),
        "avatar": images[0]["sha"] if images else None,
        "thumb": f"data:{thumb['type']};base64,{thumb['data']}" if thumb and thumb.get("data") else None,
        "media": media,
        "created_at": _ms_iso(app.get("created")),
        "updated_at": _ms_iso(app.get("updated")),
        "pending": bool(view.get("pending")),
        "deleted": False,
    }
    return item


class AppFick:
    """``rev`` je Eintrag (und je Feld, für Konflikte), Löschmarken und der SHA-256-Index der Medien."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, 1, FICK_STORE)
        self.rev = 0
        self.items: dict[str, dict[str, dict[str, Any]]] = {}   # entry_id → id → {h, rev, deleted?, at}
        self._hashing: set[str] = set()

    async def async_load(self) -> None:
        d = await self._store.async_load() or {}
        self.rev = int(d.get("rev") or 0)
        self.items = d.get("items") or {}

    def _save(self) -> None:
        self._store.async_delay_save(lambda: {"rev": self.rev, "items": self.items}, 2)

    # ---------- Lesen ----------
    def collect(self, entry: Any) -> list[dict[str, Any]]:
        """Alle Einträge einer Person mit aktuellem ``rev`` (vergibt neue Revisionen und Löschmarken)."""
        d = entry.runtime_data.data
        known = self.items.setdefault(entry.entry_id, {})
        out, seen, changed = [], set(), False
        for p in [*d.persons, *d.created()]:
            view = dict(d.view(p))
            c = d.changes.get(p["id"]) or {}
            view["_pending_meets"] = list(c.get("meets") or [])
            item = item_of(entry.entry_id, p, view, d.pics.get(p["id"]) or {}, d.pic_list(p["id"]), d.thumbs.get(p["id"]))
            h = _hash(item)
            k = known.get(p["id"])
            if k is None or k.get("h") != h or k.get("deleted"):
                self.rev += 1
                old_f = (k or {}).get("f") or {}
                f = {}
                for fld in CONFLICT_FIELDS:
                    fh = _hash(item.get(fld))
                    f[fld] = old_f[fld] if fld in old_f and old_f[fld][0] == fh else [fh, self.rev]
                k = known[p["id"]] = {"h": h, "rev": self.rev, "f": f}
                changed = True
            item["rev"] = k["rev"]
            out.append(item)
            seen.add(p["id"])
        now = dt_util.utcnow()
        for pid, k in list(known.items()):
            if pid in seen:
                continue
            if not k.get("deleted"):
                self.rev += 1
                known[pid] = k = {"h": "", "rev": self.rev, "deleted": True, "at": now.isoformat()}
                changed = True
            elif k.get("at", "") < (now - timedelta(days=TOMBSTONE_DAYS)).isoformat():
                del known[pid]
                changed = True
                continue
            out.append({"id": pid, "person_id": entry.entry_id, "deleted": True, "rev": k["rev"]})
        if changed:
            self._save()
        return out

    # ---------- Schreiben ----------
    def conflicts(self, entry_id: str, pid: str, base_rev: int | None, fields: list[str]) -> list[str]:
        """Felder, die seit ``base_rev`` geändert wurden (ohne base_rev: keine Prüfung)."""
        if base_rev is None:
            return []
        f = ((self.items.get(entry_id) or {}).get(pid) or {}).get("f") or {}
        return [x for x in fields if x in f and f[x][1] > base_rev]

    # ---------- Medien ----------
    def find_media(self, entries: list[Any], sha: str) -> tuple[Any, str, dict[str, Any]] | None:
        for entry in entries:
            for pid, pics in entry.runtime_data.data.pics.items():
                for info in pics.values():
                    if info.get("sha") == sha:
                        return entry, pid, info
        return None

    async def async_hash_missing(self, entry: Any) -> None:
        """SHA-256 der Medien, die noch keinen haben (einmal je Datei, im Hintergrund)."""
        if entry.entry_id in self._hashing:
            return
        self._hashing.add(entry.entry_id)
        try:
            d = entry.runtime_data.data
            base = Path(self.hass.config.path(PIC_DIR, entry.entry_id))
            todo = [(pid, k, info) for pid, pics in d.pics.items() for k, info in pics.items() if not info.get("sha")]
            n = 0
            for pid, k, info in todo:
                sha = await self.hass.async_add_executor_job(file_sha256, base / info["file"])
                cur = (d.pics.get(pid) or {}).get(k)
                if sha and cur is info:
                    info["sha"] = sha
                    n += 1
                    if n % 50 == 0:
                        entry.runtime_data.store.async_delay_save(d.as_dict, 5)
            if n:
                entry.runtime_data.store.async_delay_save(d.as_dict, 2)
                _LOGGER.debug("Swinger Companion %s: %s media hashed for the app", entry.title, n)
        finally:
            self._hashing.discard(entry.entry_id)


def check_create(it: dict[str, Any]) -> dict[str, Any]:
    """Block ``create`` einer neuen Person prüfen → bereinigt.

    0.13: JOYclub-Profile (``j:<User-ID>``); 0.15 (``fickliste_write_v3``): auch poppen (``p:<uid>``).
    """
    cr = it.get("create")
    if not isinstance(cr, dict):
        raise ValueError("create: Objekt erwartet")  # noqa: TRY004 - der Aufrufer meldet ValueError als 422
    src, ext = str(cr.get("source") or ""), str(cr.get("ext_id") or "")
    name = str(cr.get("name") or "").strip()[:80]
    if src not in CREATE_SOURCES or not ext.isdigit():
        raise ValueError("create: source joyclub oder poppen, ext_id = User-ID (Zahl)")
    prefix, site, default = CREATE_SOURCES[src]
    if str(it.get("id")) != f"{prefix}:{ext}":
        raise ValueError(f"create: id muss {prefix}:{ext} sein")
    if not name:
        raise ValueError("create: name fehlt")
    url = str(cr.get("url") or "")
    if url and not url.startswith(site):
        raise ValueError(f"create: url muss auf {site} zeigen")
    return {"source": src, "ext_id": ext, "name": name, "url": url or default(ext, name)}


# source → (Kennungs-Präfix, Adresse der Seite, Profiladresse aus User-ID und Name)
CREATE_SOURCES: dict[str, tuple[str, str, Any]] = {
    "joyclub": ("j", "https://www.joyclub.de/", lambda ext, _name: f"https://www.joyclub.de/profile/{ext}.html"),
    "poppen": ("p", "https://www.poppen.de/", lambda _ext, name: "https://www.poppen.de/p/" + quote(name.lower(), safe="")),
}

def apply_upsert(it: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    """Änderungen eines App-Eintrags → Änderungen für die Skripte. Nur abweichende Felder zählen."""
    kw: dict[str, Any] = {}
    if "status" in it and it["status"] != current.get("status"):
        st = it["status"]
        if st is not None and st not in STATUSES:
            raise ValueError(f"status: {st!r} (want, done, no, never oder null)")
        kw["status"] = st
    if "note" in it and str(it["note"] or "") != (current.get("note") or ""):
        if len(str(it["note"] or "")) > MAX_NOTES:
            raise ValueError("note: höchstens 8000 Zeichen")
        kw["notes"] = str(it["note"] or "")
    if "alias" in it and str(it["alias"] or "").strip()[:60] != (current.get("alias") or ""):
        kw["alias"] = str(it["alias"] or "").strip()[:60]
    have = {m.get("id") for m in current.get("meets") or []}
    meets = []
    for m in it.get("meets") or []:
        if not isinstance(m, dict) or (m.get("id") and m["id"] in have):
            continue
        date = str(m.get("date") or "")
        if len(date) != 10 or date[4] != "-" or date[7] != "-":
            raise ValueError("meets: date JJJJ-MM-TT erwartet")
        meet = {"id": str(m.get("id") or "m" + secrets.token_hex(5))[:20], "date": date,
                "where": str(m.get("where") or "")[:200], "club": str(m.get("club") or "")[:200],
                "note": str(m.get("note") or "")[:2000], "link": str(m.get("link") or "")[:500], "at": int(time.time() * 1000)}
        t = str(m.get("time") or "")
        if len(t) == 5 and t[2] == ":":
            meet["time"] = t
        meets.append(meet)
    if meets:
        kw["meets"] = meets
    return kw
