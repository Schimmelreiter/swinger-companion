"""0.21: Dateien der Fickliste Format 3 (Bilder, Videos, Seiten-Schnappschüsse) in Home Assistant, nach SHA-256.

Ein gemeinsamer Ordner für alle eigenen Personen (``<config>/swinger_companion/_f3/``), ein Verzeichnis
``sha → {file, type, size, px?, dhash?, at}``. Hochgeladen wird in Stücken (``off`` = Byte-Position); erst wenn die
ganze Datei da ist und ihr SHA-256 stimmt, kommt sie ins Verzeichnis. Das Skript hält zusätzlich eine eigene Kopie.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
import shutil
import time
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import PIC_DIR
from .media_import import _dhash

F3_DIR = "_f3"
STORE_KEY = "swinger_companion.f3media"
TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
         "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "text/html": "html"}
MAX_SIZE = 1 << 30          # 1 GB je Datei
MAX_PART = 4 << 20          # 4 MB je Stück
PART_TTL = 7 * 86400        # unfertige Uploads nach einer Woche verwerfen


class F3MediaError(ValueError):
    """Ungültiger Upload."""


def _ok_sha(sha: Any) -> str:
    s = str(sha or "").lower()
    if len(s) != 64 or any(c not in "0123456789abcdef" for c in s):
        raise F3MediaError("SHA-256 erwartet")
    return s


class F3Media:
    """Verzeichnis und Ablage der Format-3-Dateien."""

    def __init__(self, hass: HomeAssistant | None, base: Path | None = None) -> None:
        self.hass = hass
        self.base = base or Path(hass.config.path(PIC_DIR, F3_DIR))  # type: ignore[union-attr]
        self.files: dict[str, dict[str, Any]] = {}
        self._store: Store | None = Store(hass, 1, STORE_KEY) if hass is not None else None

    async def async_load(self) -> None:
        if self._store is not None:
            self.files = (await self._store.async_load() or {}).get("files", {})

    def _save(self) -> None:
        if self._store is not None:
            self._store.async_delay_save(lambda: {"files": self.files}, 5)

    def path(self, sha: str) -> Path | None:
        info = self.files.get(sha)
        return self.base / info["file"] if info else None

    def info(self, sha: str) -> dict[str, Any] | None:
        return self.files.get(sha)

    def have(self, shas: list[Any]) -> list[str]:
        return [s for s in (str(x).lower() for x in list(shas or [])[:2000]) if s in self.files]

    # ---- hochladen (im Executor) ----
    def _part(self, sha: str) -> Path:
        return self.base / ".parts" / f"{sha}.part"

    def put_part(self, sha: Any, mime: Any, size: Any, off: Any, raw: bytes) -> dict[str, Any]:
        """Ein Stück schreiben; Antwort ``{next}`` (erwartete Position) oder ``{done, info}``."""
        sha = _ok_sha(sha)
        if sha in self.files:
            return {"done": True, "info": self.files[sha]}
        if mime not in TYPES:
            raise F3MediaError("Typ nicht erlaubt")
        if not isinstance(size, int) or not 0 < size <= MAX_SIZE or not isinstance(off, int) or off < 0:
            raise F3MediaError("size/off")
        if len(raw) > MAX_PART or off + len(raw) > size:
            raise F3MediaError("Stück zu groß")
        part = self._part(sha)
        part.parent.mkdir(parents=True, exist_ok=True)
        have = part.stat().st_size if part.exists() else 0
        if off != have:
            return {"next": have}          # Stück fehlt oder schon da: dort weitermachen
        with part.open("ab") as f:
            f.write(raw)
        have += len(raw)
        if have < size:
            return {"next": have}
        h = hashlib.sha256()
        with part.open("rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        if h.hexdigest() != sha:
            part.unlink(missing_ok=True)
            raise F3MediaError("SHA-256 stimmt nicht – neu senden")
        rel = f"{sha[:2]}/{sha}.{TYPES[mime]}"
        dst = self.base / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(part), dst)
        info: dict[str, Any] = {"file": rel, "type": mime, "size": size, "at": int(time.time() * 1000)}
        if mime.startswith("image/") and (d := _dhash(dst)):
            info["dhash"], info["px"] = f"{d[0]:016x}", d[1]
        return {"done": True, "info": info, "new": True}

    def add(self, sha: str, info: dict[str, Any]) -> None:
        self.files[sha] = info
        self._save()

    def cleanup_parts(self) -> None:
        d = self.base / ".parts"
        if d.is_dir():
            for p in d.iterdir():
                if time.time() - p.stat().st_mtime > PART_TTL:
                    p.unlink(missing_ok=True)

    def read(self, sha: Any, off: int = 0, length: int = MAX_PART) -> tuple[dict[str, Any], bytes] | None:
        sha = _ok_sha(sha)
        p = self.path(sha)
        if p is None or not p.is_file():
            return None
        with p.open("rb") as f:
            f.seek(max(0, off))
            return self.files[sha], f.read(max(1, min(length, MAX_PART)))
