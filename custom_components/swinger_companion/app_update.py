"""0.12: Auto-Update der App JOY+ über Home Assistant (app_update_v1).

Die aktuelle APK liegt unter ``<config>/swinger_companion/app/JOY-Plus.apk``. Version (``versionCode``/``versionName``)
liest Home Assistant aus dem Android-Manifest der APK selbst; ``JOY-Plus.json`` daneben kann ``notes`` (und zur Not
``version_code``/``version_name``) liefern. Ausgeliefert wird nur mit dem Geräte-Token.
"""

from __future__ import annotations

import hashlib
import json
import struct
import zipfile
from pathlib import Path
from typing import Any

APP_DIR = "app"
APK_NAME = "JOY-Plus.apk"
META_NAME = "JOY-Plus.json"
APK_MIME = "application/vnd.android.package-archive"

_RES_VERSION_CODE = 0x0101021B
_RES_VERSION_NAME = 0x0101021C
_TYPE_STRING, _TYPE_INT_DEC, _TYPE_INT_HEX = 0x03, 0x10, 0x11


def _strings(buf: bytes, off: int) -> list[str]:
    """String-Pool eines binären Android-XML."""
    _t, hsize, _size = struct.unpack_from("<HHI", buf, off)
    count, _styles, flags, start, _sstart = struct.unpack_from("<IIIII", buf, off + 8)
    utf8 = bool(flags & 0x100)
    offsets = struct.unpack_from(f"<{count}I", buf, off + hsize)
    base = off + start
    out = []
    for o in offsets:
        p = base + o
        if utf8:
            n = buf[p]
            p += 2 if n & 0x80 else 1  # Länge in UTF-16-Zeichen
            n = buf[p]
            if n & 0x80:
                n = ((n & 0x7F) << 8) | buf[p + 1]
                p += 2
            else:
                p += 1
            out.append(buf[p:p + n].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", buf, p)[0]
            p += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", buf, p)[0]
                p += 2
            out.append(buf[p:p + 2 * n].decode("utf-16-le", "replace"))
    return out


def manifest_version(axml: bytes) -> tuple[int | None, str | None]:
    """versionCode und versionName aus dem binären AndroidManifest.xml."""
    if len(axml) < 8 or struct.unpack_from("<H", axml, 0)[0] != 0x0003:
        raise ValueError("kein binäres Android-XML")
    pos = struct.unpack_from("<H", axml, 2)[0]
    strings: list[str] = []
    resids: list[int] = []
    while pos + 8 <= len(axml):
        ctype, _hsize, csize = struct.unpack_from("<HHI", axml, pos)
        if csize < 8:
            break
        if ctype == 0x0001:
            strings = _strings(axml, pos)
        elif ctype == 0x0180:
            resids = list(struct.unpack_from(f"<{(csize - 8) // 4}I", axml, pos + 8))
        elif ctype == 0x0102:
            name_i = struct.unpack_from("<I", axml, pos + 20)[0]
            astart, asize, acount = struct.unpack_from("<HHH", axml, pos + 24)
            if 0 <= name_i < len(strings) and strings[name_i] == "manifest":
                code, vname = None, None
                for k in range(acount):
                    a = pos + 16 + astart + k * asize
                    _ns, an, raw = struct.unpack_from("<III", axml, a)
                    dtype, data = axml[a + 15], struct.unpack_from("<I", axml, a + 16)[0]
                    rid = resids[an] if an < len(resids) else None
                    aname = strings[an] if an < len(strings) else ""
                    if rid == _RES_VERSION_CODE or aname == "versionCode":
                        if dtype in (_TYPE_INT_DEC, _TYPE_INT_HEX):
                            code = data
                        elif dtype == _TYPE_STRING and data < len(strings) and strings[data].isdigit():
                            code = int(strings[data])
                    elif rid == _RES_VERSION_NAME or aname == "versionName":
                        idx = raw if raw != 0xFFFFFFFF else (data if dtype == _TYPE_STRING else None)
                        if idx is not None and idx < len(strings):
                            vname = strings[idx]
                return code, vname
        pos += csize
    raise ValueError("kein <manifest> gefunden")


def apk_info(folder: Path) -> dict[str, Any] | None:
    """Angaben zur abgelegten APK (oder None). Läuft im Executor."""
    apk = folder / APK_NAME
    if not apk.is_file():
        return None
    meta: dict[str, Any] = {}
    if (folder / META_NAME).is_file():
        try:
            meta = json.loads((folder / META_NAME).read_text(encoding="utf-8")) or {}
        except (OSError, ValueError):
            meta = {}
    code, name = None, None
    try:
        with zipfile.ZipFile(apk) as z:
            code, name = manifest_version(z.read("AndroidManifest.xml"))
    except (OSError, KeyError, ValueError, zipfile.BadZipFile, struct.error, IndexError):
        pass
    code = code if code is not None else meta.get("version_code")
    if not isinstance(code, int):
        return None
    h = hashlib.sha256()
    with apk.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    st = apk.stat()
    return {"version_code": code, "version_name": name or meta.get("version_name") or str(code),
            "notes": str(meta.get("notes") or ""), "size": st.st_size, "sha256": h.hexdigest(),
            "_mtime": st.st_mtime}


class AppUpdate:
    """Merkt sich die Angaben zur APK, bis sich die Datei ändert."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self._cache: tuple[tuple[float, int], dict[str, Any] | None] | None = None

    def info(self) -> dict[str, Any] | None:
        apk = self.folder / APK_NAME
        try:
            st = apk.stat()
            meta = self.folder / META_NAME
            key = (st.st_mtime + (meta.stat().st_mtime if meta.is_file() else 0), st.st_size)
        except OSError:
            self._cache = None
            return None
        if self._cache is None or self._cache[0] != key:
            self._cache = (key, apk_info(self.folder))
        return self._cache[1]

    @property
    def apk(self) -> Path:
        return self.folder / APK_NAME
