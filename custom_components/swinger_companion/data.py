"""Payload handling for Swinger Companion: encryption, person summaries, the stored state of one person."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from urllib.parse import parse_qsl, quote, urlparse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .const import MAX_PART, MAX_PIC, MAX_THUMB, NEED_PICS_MAX, STATUS_DONE, STATUS_NEVER, STATUS_NO, STATUS_WANT

STATUSES = (STATUS_WANT, STATUS_DONE, STATUS_NO, STATUS_NEVER)
NOTES_MAX = 300
# 0.19 (Format 2): Bezug zu einem anderen Eintrag (nicht dieselbe Person), docs/FORMAT.md
BEZUG_ARTEN = ("paar", "partner", "stamm", "sonst")
BEZUG_TEXT_MAX = 60


def bezug_of(raw: Any) -> list[dict[str, Any]]:
    """``bezug[]`` eines Eintrags bereinigt: je anderem Eintrag einmal, unbekannte Art → ``sonst``."""
    out: dict[str, dict[str, Any]] = {}
    for b in raw if isinstance(raw, list) else []:
        if not isinstance(b, dict) or not b.get("id") or b.get("deleted"):
            continue
        art = b.get("art") if b.get("art") in BEZUG_ARTEN else "sonst"
        x = {"id": str(b["id"])[:80], "art": art, "text": str(b.get("text") or "").strip()[:BEZUG_TEXT_MAX]}
        if isinstance(b.get("at"), (int, float)) and not isinstance(b.get("at"), bool):
            x["at"] = int(b["at"])
        out[x["id"]] = x
    return list(out.values())
PIC_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
             "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm"}
UPLOAD_TYPES = {k for k in PIC_TYPES if k.startswith("image/")}  # the scripts send pictures only
_SAFE = re.compile(r"^[A-Za-z0-9_.:-]{1,80}$")


def safe_name(text: str) -> str:
    """A file or directory name for a person id or picture key (ids that do not fit are hashed)."""
    text = str(text)
    if _SAFE.match(text) and text not in (".", ".."):
        return text.replace(":", "_")
    return "h_" + hashlib.sha256(text.encode()).hexdigest()[:32]


def pic_rel(pid: str, key: str, ctype: str) -> str:
    return f"{safe_name(pid)}/{safe_name(key)}.{PIC_TYPES[ctype]}"


def alt_ids(pid: str) -> list[str]:
    """Other spellings of the same person id: the JOYclub part used its local id, the shared store prefixes it."""
    if pid.startswith(("j:", "x:")):
        return [pid[2:]]
    return [("x:" if pid.startswith("x-") else "j:") + pid]


def pic_keys(p: dict[str, Any]) -> list[str]:
    """Keys of the pictures a script reports for a person (order kept, duplicates removed)."""
    out: list[str] = []
    for x in p.get("pics") or []:
        k = x.get("k") if isinstance(x, dict) else x
        if isinstance(k, str) and _SAFE.match(k) and k not in out:
            out.append(k)
    return out


def parse_pic(mime: Any, data: Any) -> tuple[str, bytes] | None:
    """A full picture sent on its own: content type and base64 → (content type, bytes)."""
    if mime not in UPLOAD_TYPES or not isinstance(data, str):
        return None
    try:
        raw = base64.b64decode(data, validate=False)
    except ValueError:
        return None
    return (mime, raw) if 0 < len(raw) <= MAX_PIC else None


def parse_part(mime: Any, data: Any) -> bytes | None:
    """One part of a video sent in pieces (MPEG-TS or fragmented MP4 from an HLS stream)."""
    if mime not in ("video/mp2t", "video/mp4") or not isinstance(data, str):
        return None
    try:
        raw = base64.b64decode(data, validate=False)
    except ValueError:
        return None
    return raw if 0 < len(raw) <= MAX_PART else None


def b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def unb64(text: str) -> bytes:
    text = str(text).strip().replace("-", "+").replace("_", "/")
    return base64.b64decode(text + "=" * (-len(text) % 4))


def new_key() -> str:
    return b64u(os.urandom(32))


def decrypt(key: str, body: dict[str, Any]) -> dict[str, Any]:
    """Body {v, iv, data} (base64) → JSON object. Raises ValueError on any problem."""
    if not isinstance(body, dict) or body.get("v") != 1:
        raise ValueError("unknown envelope")
    try:
        plain = AESGCM(unb64(key)).decrypt(unb64(body["iv"]), unb64(body["data"]), None)
        out = json.loads(plain.decode())
    except Exception as err:  # noqa: BLE001 - every failure means: not for us
        raise ValueError("cannot decrypt") from err
    if not isinstance(out, dict):
        raise ValueError("not an object")
    return out


def encrypt(key: str, obj: Any) -> dict[str, Any]:
    iv = os.urandom(12)
    data = AESGCM(unb64(key)).encrypt(iv, json.dumps(obj, separators=(",", ":")).encode(), None)
    return {"v": 1, "iv": base64.b64encode(iv).decode(), "data": base64.b64encode(data).decode()}


def sign(secret: str, *parts: str) -> str:
    return hmac.new(secret.encode(), "/".join(parts).encode(), hashlib.sha256).hexdigest()[:20]


def parse_thumb(data_url: Any) -> tuple[str, bytes] | None:
    """data:image/...;base64,... → (content type, bytes), only small images."""
    if not isinstance(data_url, str) or not data_url.startswith("data:image/"):
        return None
    head, _, b64 = data_url.partition(",")
    ctype = head[5:].split(";")[0]
    if ctype not in ("image/jpeg", "image/png", "image/webp", "image/gif") or ";base64" not in head:
        return None
    try:
        raw = base64.b64decode(b64, validate=False)
    except ValueError:
        return None
    return (ctype, raw) if 0 < len(raw) <= MAX_THUMB else None


def thumb_key(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()[:16]


def _meet_dt(m: dict[str, Any]) -> str:
    d = str(m.get("date") or "")
    if len(d) != 10:
        return ""
    t = str(m.get("time") or "")
    return f"{d}T{t if len(t) == 5 else '00:00'}"


def profile_url(pf: str, name: str, url: str) -> str:
    """The profile address; poppen and xHamster entries often come without one (built from the nick)."""
    if url or not name:
        return url
    if pf == "poppen":
        return "https://www.poppen.de/p/" + quote(name.strip().lower(), safe="")
    if pf == "xhamster":
        return "https://xhamster.com/users/" + quote(name.strip().lower(), safe="")
    return url


_FILE_NAME = re.compile(r"\.(php|html?|aspx?|jsp)$", re.I)


def dedupe_profiles(profiles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """0.7.8: each profile once – the same link only once, a name without link is dropped when the same platform
    has that name with a link; a file name as name ("profil.php") becomes the nick from the link (?n=...)."""
    for pr in profiles:
        if _FILE_NAME.search(pr.get("name") or "") and pr.get("url"):
            q = dict(parse_qsl(urlparse(pr["url"]).query))
            if nick := q.get("n") or q.get("nick") or q.get("name"):
                pr["name"] = nick
    out: list[dict[str, Any]] = []
    links: set[tuple[str, str]] = set()
    for pr in profiles:
        if pr.get("url"):
            key = (pr.get("pf") or "", pr["url"].lower().rstrip("/"))
            if key in links:
                continue
            links.add(key)
        out.append(pr)
    named = {(pr.get("pf") or "", (pr.get("name") or "").lower()) for pr in out if pr.get("url")}
    seen: set[tuple[str, str]] = set()
    result = []
    for pr in out:
        if not pr.get("url"):
            key = (pr.get("pf") or "", (pr.get("name") or "").lower())
            if key in named or key in seen:
                continue
            seen.add(key)
        result.append(pr)
    return result


def summarize(p: dict[str, Any]) -> dict[str, Any] | None:
    """One person of the Fickliste (shared format, docs/FORMAT.md) → what Home Assistant shows."""
    if not isinstance(p, dict) or p.get("deleted") or not p.get("id"):
        return None
    main = p.get("main") if isinstance(p.get("main"), dict) else {}
    ext = p.get("ext") if isinstance(p.get("ext"), dict) else {}
    nick = str(main.get("nick") or main.get("name") or ext.get("name") or p["id"])
    alias = str(p.get("alias") or "").strip()[:60]
    name = f"{alias} ({nick})" if alias else nick
    profiles = []
    url_of = profile_url
    if main.get("url") or main.get("nick"):
        profiles.append({"pf": main.get("pf") or "other", "name": main.get("nick") or "", "uid": str(main.get("uid") or ""),
                         "url": url_of(main.get("pf") or "", main.get("nick") or "", main.get("url") or ""),
                         "dead": bool(main.get("dead"))})
    for pr in p.get("profiles") or []:
        if isinstance(pr, dict) and (pr.get("url") or pr.get("name") or pr.get("text")):
            profiles.append({"pf": pr.get("pf") or "other", "name": pr.get("name") or pr.get("text") or "", "uid": str(pr.get("uid") or ""),
                             **({"pf_name": str(pr["pfName"])[:40]} if pr.get("pfName") else {}),
                             "url": url_of(pr.get("pf") or "", pr.get("name") or pr.get("nick") or "", pr.get("url") or ""),
                             "dead": bool(pr.get("dead") or pr.get("deleted") or pr.get("gone"))})
    profiles = dedupe_profiles(profiles)
    meets = sorted((m for m in p.get("meets") or [] if isinstance(m, dict) and _meet_dt(m)), key=_meet_dt)
    last = meets[-1] if meets else None
    status = p.get("status") if p.get("status") in STATUSES else None
    joy = p.get("joy") if isinstance(p.get("joy"), dict) else {}
    notes = str(p.get("notes") or joy.get("notes") or "").strip()
    return {
        "id": str(p["id"]),
        "name": name,
        "nick": nick,
        "alias": alias,
        "type": str(joy.get("type") or ext.get("typ") or ""),
        "status": status,
        "status_at": p.get("statusAt") or None,
        # 0.17 (sync_v1): Änderungszeit je Feld, wie das Skript sie führt (ms)
        "notes_at": p.get("notesAt") or None,
        "alias_at": p.get("aliasAt") or None,
        "profiles": profiles,
        "meets": len(meets),
        "last_meet": ({"at": _meet_dt(last), "where": last.get("where") or "", "club": last.get("club") or "",
                       "link": last.get("link") or ""} if last else None),
        "notes": notes[:NOTES_MAX] + ("…" if len(notes) > NOTES_MAX else ""),
        "notes_full": notes,
        "thumb": None,
        "pic_keys": pic_keys(p),
        "bezug": [b for b in bezug_of(p.get("bezug")) if b["id"] != str(p["id"])],
        "app": _app_extra(p, main, ext, meets),
    }


def _app_extra(p: dict[str, Any], main: dict[str, Any], ext: dict[str, Any], meets: list[dict[str, Any]]) -> dict[str, Any]:
    """0.11: what the app JOY+ shows besides the summary (not shown in Home Assistant, not recorded)."""
    keep = ("id", "date", "time", "where", "club", "link", "note", "at")
    pics = {}
    for x in p.get("pics") or []:
        if isinstance(x, dict) and x.get("k"):
            pics[str(x["k"])] = {"pf": x.get("pf") or "", "at": x.get("at") or None}
    return {
        "main": {"pf": main.get("pf") or "", "uid": str(main.get("uid") or ""), "url": main.get("url") or ""},
        "meets": [{k: m[k] for k in keep if k in m} for m in meets],
        "ext": {k: ext[k] for k in ("city", "short", "typ") if ext.get(k)} if ext else {},
        "created": p.get("created") or None,
        "updated": p.get("updatedAt") or p.get("updated") or None,
        "pics": pics,
    }


@dataclass
class PersonData:
    """Everything stored for one person (config entry)."""

    persons: list[dict[str, Any]] = field(default_factory=list)
    accounts: dict[str, dict[str, Any]] = field(default_factory=dict)  # "<pf>:<uid|nick>" → {at, script, count}
    thumbs: dict[str, dict[str, str]] = field(default_factory=dict)  # person id → {key, type, data (base64)}
    # person id → picture key → {file (relative to the picture folder), type, at, size}; never removed automatically
    pics: dict[str, dict[str, dict[str, Any]]] = field(default_factory=dict)
    # changes made in Home Assistant, waiting for the script: person id → {rev, status?, statusAt?, notes?, notesAt?, meets[]}
    changes: dict[str, dict[str, Any]] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {"persons": self.persons, "accounts": self.accounts, "thumbs": self.thumbs, "pics": self.pics, "changes": self.changes}

    @classmethod
    def from_dict(cls, d: dict[str, Any] | None) -> PersonData:
        d = d or {}
        out = cls(list(d.get("persons") or []), dict(d.get("accounts") or {}), dict(d.get("thumbs") or {}),
                  dict(d.get("pics") or {}), dict(d.get("changes") or {}))
        out._carry_over({p["id"] for p in out.persons if isinstance(p, dict) and p.get("id")})  # repairs data stored before 0.7.2
        for p in out.persons:  # 0.7.6: addresses for poppen/xHamster entries stored without one
            for pr in p.get("profiles") or [] if isinstance(p, dict) else []:
                if isinstance(pr, dict) and not pr.get("url"):
                    pr["url"] = profile_url(str(pr.get("pf") or ""), str(pr.get("name") or ""), "")
            if isinstance(p, dict) and isinstance(p.get("profiles"), list):  # 0.7.8: stored before: each profile once
                p["profiles"] = dedupe_profiles([pr for pr in p["profiles"] if isinstance(pr, dict)])
        return out

    def person(self, pid: str) -> dict[str, Any] | None:
        return next((p for p in self.persons if p["id"] == pid), None)

    def nur_bezug(self, p: dict[str, Any]) -> bool:
        """0.19.1: only there as the target of a bezug (no status, no meeting) – not an entry of the Fickliste itself."""
        v = self.view(p)
        return not v.get("status") and not v.get("meets") and bool([b for b in v.get("bezug") or [] if not b.get("deleted")])

    def change(self, pid: str, now_ms: int, ts: int | None = None, **kw: Any) -> None:
        """Remember a change made in Home Assistant (status, notes or a new meeting) for the scripts.

        0.17 (sync_v1): ``ts`` is the time of the change itself (a JOY+ change made offline keeps its time);
        without it the change counts as made now. The scripts compare it with their own time of that field."""
        c = self.changes.setdefault(pid, {})
        c["rev"] = max(int(c.get("rev") or 0) + 1, now_ms)
        at = int(ts) if ts else now_ms
        if "status" in kw:
            c["status"], c["statusAt"] = kw["status"], at
        if "notes" in kw:
            c["notes"], c["notesAt"] = kw["notes"], at
        if "alias" in kw:
            c["alias"], c["aliasAt"] = kw["alias"], at
        if "delete" in kw:
            # 0.17: in JOY+ gelöscht – das Skript legt den Eintrag in seinen Papierkorb, wenn er seither nicht geändert wurde
            c["deleteAt"] = at
        elif any(k in kw for k in ("status", "notes", "alias", "meet")) and at > int(c.get("deleteAt") or 0):
            c.pop("deleteAt", None)  # jüngere Änderung desselben Eintrags: er lebt wieder
        if "meet" in kw:
            c.setdefault("meets", []).append(kw["meet"])
            c["meetsDel"] = [x for x in c.get("meetsDel") or [] if x.get("id") != kw["meet"].get("id")]
            if not c["meetsDel"]:
                del c["meetsDel"]
        if "meet_del" in kw:
            # 0.17: Treffen in JOY+ gelöscht – das Skript entfernt es, wenn es dort seither nicht geändert wurde
            c["meets"] = [m for m in c.get("meets") or [] if m.get("id") != kw["meet_del"]]
            if not c["meets"]:
                del c["meets"]
            c["meetsDel"] = [x for x in c.get("meetsDel") or [] if x.get("id") != kw["meet_del"]] + [{"id": kw["meet_del"], "at": at}]
        if "bezug" in kw:
            # 0.19: Bezug aus JOY+ gesetzt (Wert) oder gelöst (None) – das Skript übernimmt, was jünger ist als sein Stand
            other, val = kw["bezug"]
            rest = [x for x in c.get("bezug") or [] if x.get("id") != other]
            c["bezug"] = rest + [{"id": other, "at": at, **({"deleted": True} if val is None else
                                                            {"art": val["art"], "text": val.get("text") or ""})}]
        if kw.get("create"):
            # 0.13: neue Person aus der App JOY+ – das JOYclub-Skript legt sie an (Hauptprofil: create)
            c["create"] = kw["create"]

    def ack(self, acks: Any) -> None:
        """The script applied these changes: [{id, rev}]. Later changes of the same person stay."""
        for a in acks if isinstance(acks, list) else []:
            if isinstance(a, dict) and (c := self.changes.get(str(a.get("id")))) and int(a.get("rev") or 0) >= int(c.get("rev") or 0):
                del self.changes[str(a["id"])]

    def pending(self) -> list[dict[str, Any]]:
        ids = {p["id"] for p in self.persons}
        return [dict(c, id=pid) for pid, c in self.changes.items() if pid in ids or c.get("create")]

    def created(self) -> list[dict[str, Any]]:
        """0.13: Personen, die die App angelegt hat und die noch kein Skript gemeldet hat (Platzhalter)."""
        ids = {p["id"] for p in self.persons}
        out = []
        for pid, c in self.changes.items():
            cr = c.get("create")
            if not cr or pid in ids:
                continue
            p = summarize({"id": pid, "main": {"pf": cr.get("source"), "uid": cr.get("ext_id"), "nick": cr.get("name"),
                                               "url": cr.get("url") or ""}, "created": c.get("rev")})
            if p is not None:
                out.append(p)
        return out

    def view(self, p: dict[str, Any]) -> dict[str, Any]:
        """A person as Home Assistant shows it: with its changes that the script has not taken over yet."""
        c = self.changes.get(p["id"])
        if not c:
            return p
        out = dict(p)
        if "status" in c:
            out["status"], out["status_at"] = c["status"], c["statusAt"]
        if "notes" in c:
            n = str(c["notes"])
            out["notes_full"], out["notes"] = n, n[:NOTES_MAX] + ("…" if len(n) > NOTES_MAX else "")
        if "alias" in c:
            out["alias"] = str(c["alias"] or "").strip()[:60]
            nick = out.get("nick") or out["name"]
            out["name"] = f"{out['alias']} ({nick})" if out["alias"] else nick
        if c.get("bezug"):
            have = {b["id"]: b for b in out.get("bezug") or []}
            for b in c["bezug"]:
                if b.get("deleted"):
                    have.pop(b["id"], None)
                else:
                    have[b["id"]] = {k: b[k] for k in ("id", "art", "text", "at") if k in b}
            out["bezug"] = list(have.values())
        if c.get("meets"):
            out["meets"] = int(out.get("meets") or 0) + len(c["meets"])
            last = max(c["meets"], key=_meet_dt)
            if not out.get("last_meet") or _meet_dt(last) > (out["last_meet"] or {}).get("at", ""):
                out["last_meet"] = {"at": _meet_dt(last), "where": last.get("where") or "", "club": last.get("club") or "", "link": last.get("link") or ""}
        out["pending"] = True
        return out

    def need_pics(self) -> list[list[str]]:
        """[person id, key] of reported pictures that are not stored yet (at most NEED_PICS_MAX)."""
        out: list[list[str]] = []
        for p in self.persons:
            have = self.pics.get(p["id"]) or {}
            for k in p.get("pic_keys") or []:
                if k not in have:
                    out.append([p["id"], k])
                    if len(out) >= NEED_PICS_MAX:
                        return out
        return out

    def wants_pic(self, pid: str, key: str) -> bool:
        return any(p["id"] == pid and key in (p.get("pic_keys") or []) for p in self.persons)

    def add_pic(self, pid: str, key: str, ctype: str, size: int, now: datetime, **extra: Any) -> str:
        """Register a stored picture or video, returns its file name relative to the picture folder."""
        rel = pic_rel(pid, key, ctype)
        self.pics.setdefault(pid, {})[key] = {"file": rel, "type": ctype, "at": now.isoformat(), "size": size, **extra}
        return rel

    def drop_pics(self, drops: Any) -> list[str]:
        """Pictures the script removed ([person id, key]): forget them, returns their files (to delete)."""
        files = []
        for d in drops if isinstance(drops, list) else []:
            if isinstance(d, list) and len(d) == 2 and (info := (self.pics.get(str(d[0])) or {}).pop(str(d[1]), None)):
                files.append(info["file"])
                if not self.pics[str(d[0])]:
                    del self.pics[str(d[0])]
        return files

    def pic_list(self, pid: str) -> list[str]:
        """Stored picture keys of a person: in the script's order, then older ones it no longer reports."""
        have = self.pics.get(pid) or {}
        p = next((x for x in self.persons if x["id"] == pid), None)
        order = [k for k in (p.get("pic_keys") if p else None) or [] if k in have]
        return order + [k for k in have if k not in order]

    def _carry_over(self, ids: set[str]) -> None:
        """Pictures and small pictures stored under another form of the same id ("123" ↔ "j:123", "x-a" ↔ "x:x-a")
        move to the id now reported, so a person keeps them when a script reports it with the shared id."""
        for store in (self.pics, self.thumbs, self.changes):
            for old in [k for k in store if k not in ids]:
                new = next((i for i in alt_ids(old) if i in ids), None)
                if new is None:
                    continue
                if new not in store:
                    store[new] = store.pop(old)
                elif store is not self.thumbs:
                    for k, v in store.pop(old).items():
                        store[new].setdefault(k, v)
                else:
                    del store[old]

    def apply(self, payload: dict[str, Any], account_key: str, now: datetime) -> list[str]:
        """Take over a complete list from one script. Returns the person ids whose picture is still missing."""
        raw = payload.get("persons")
        if not isinstance(raw, list):
            raise ValueError("persons missing")
        persons = [s for s in (summarize(p) for p in raw) if s]
        ids = {s["id"] for s in persons}
        self._carry_over(ids)
        # thumbKeys: person id → the script's key of its current picture; thumbs: person id → data URL (only those asked for)
        tk = payload.get("thumbKeys")
        if not tk:  # a report without picture information (e.g. from poppen/xHamster): keep the small pictures
            self.thumbs = {pid: t for pid, t in self.thumbs.items() if pid in ids}
            self.persons = persons
            self.accounts[account_key] = {"at": now.isoformat(), "script": str(payload.get("script") or ""), "count": len(persons)}
            return []
        wanted = {str(k): str(v) for k, v in tk.items() if str(k) in ids} if isinstance(tk, dict) else {}
        sent = payload.get("thumbs") if isinstance(payload.get("thumbs"), dict) else {}
        for pid, url in sent.items():
            t = parse_thumb(url)
            if t and str(pid) in wanted:
                self.thumbs[str(pid)] = {"key": thumb_key(t[1]), "type": t[0], "data": base64.b64encode(t[1]).decode(),
                                         "src": wanted[str(pid)]}
        for pid in list(self.thumbs):  # person gone, picture gone or replaced
            if pid not in wanted or self.thumbs[pid].get("src") != wanted[pid]:
                del self.thumbs[pid]
        self.persons = persons
        self.accounts[account_key] = {"at": now.isoformat(), "script": str(payload.get("script") or ""), "count": len(persons)}
        return [pid for pid in wanted if pid not in self.thumbs]

    def by_status(self, status: str) -> list[dict[str, Any]]:
        return [p for p in self.persons if self.view(p).get("status") == status]
