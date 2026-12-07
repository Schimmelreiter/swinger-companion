"""0.22.5: Vorschaubilder der Gästeliste (Event-Historie) als eigene Dateien in Home Assistant.

Profile werden gelöscht, Bildadressen laufen ab – deshalb lädt HA das Profilbild eines Gastes einmal, verkleinert es auf
120 px (JPEG) und legt es wie die Medien der Fickliste nach SHA-256 ab (``_f3/``, Verzeichnis ``f3media``). Der Gast
bekommt ``b: <sha>``. Dieselbe Bildadresse (ohne ``?cache=…``) wird nur einmal geladen (``gastbilder``-Speicher).
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import time
from typing import Any
from urllib.parse import urlsplit

import aiohttp

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store

_LOGGER = logging.getLogger(__name__)

STORE_KEY = "swinger_companion.gastbilder"
KANTE = 120                     # px, längere Kante
MAX_LADEN = 8 << 20             # 8 MB je Bild
GLEICHZEITIG = 2                # 0.23: der Bildserver bremst bei mehr
VERSUCHE = (0, 3, 10, 30)       # Sekunden Pause vor jedem Versuch (429, 5xx, Zeitüberschreitung)
ERLAUBT = ("image-user.feig-partner.de",)   # nur die Bildserver von JOYclub


def bild_schluessel(url: str) -> str | None:
    """Bildadresse ohne Abfrageteil; None, wenn sie nicht von einem erlaubten Bildserver stammt."""
    try:
        u = urlsplit(url)
    except ValueError:
        return None
    if u.scheme != "https" or u.hostname not in ERLAUBT:
        return None
    return f"{u.hostname}{u.path}"


def verkleinern(raw: bytes) -> bytes | None:
    """Bild → JPEG mit höchstens 120 px Kante (im Executor)."""
    try:
        from PIL import Image, ImageOps  # noqa: PLC0415 - Pillow ships with Home Assistant

        with Image.open(io.BytesIO(raw)) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((KANTE, KANTE))
            out = io.BytesIO()
            im.save(out, "JPEG", quality=82, optimize=True)
            return out.getvalue()
    except Exception:  # noqa: BLE001 - kaputtes Bild: ohne Vorschaubild weiter
        return None


class GastBilder:
    """Lädt, verkleinert und speichert Vorschaubilder; merkt sich Bildadresse → SHA-256."""

    def __init__(self, hass: HomeAssistant | None, f3m: Any) -> None:
        self.hass = hass
        self.f3m = f3m
        self.karte: dict[str, str] = {}
        self._store: Store | None = Store(hass, 1, STORE_KEY) if hass is not None else None
        self._sem = asyncio.Semaphore(GLEICHZEITIG)
        self.gruende: dict[str, int] = {}   # 0.23: warum Bilder fehlen (seit dem Start)

    async def async_load(self) -> None:
        if self._store is not None:
            self.karte = (await self._store.async_load() or {}).get("karte", {})

    def _save(self) -> None:
        if self._store is not None:
            self._store.async_delay_save(lambda: {"karte": self.karte}, 10)

    async def _laden(self, url: str) -> tuple[bytes | None, str]:
        """Bild laden; (Daten, Grund). 0.23: bei 429, 5xx und Zeitüberschreitung mit wachsender Pause erneut."""
        session = async_get_clientsession(self.hass)
        grund = ""
        for pause in VERSUCHE:
            if pause:
                await asyncio.sleep(pause)
            try:
                async with session.get(url, timeout=aiohttp.ClientTimeout(total=20)) as r:
                    # 0.23.1: manche Bilder kommen als application/octet-stream – ob es ein Bild ist, entscheidet Pillow
                    typ = str(r.headers.get("Content-Type", ""))
                    if r.status == 200 and (typ.startswith("image/") or typ.startswith("application/octet-stream") or not typ):
                        # 0.23.1: ganz lesen – content.read(n) liefert nur, was gerade da ist (abgeschnittene Bilder)
                        raw = bytearray()
                        async for stueck in r.content.iter_chunked(1 << 16):
                            raw += stueck
                            if len(raw) > MAX_LADEN:
                                return None, "zu groß"
                        return bytes(raw), ""
                    grund = f"HTTP {r.status}" if r.status != 200 else f"Typ {r.headers.get('Content-Type', '')[:30]}"
                    if r.status != 429 and r.status < 500:
                        return None, grund
            except TimeoutError:
                grund = "Zeitüberschreitung"
            except aiohttp.ClientError as err:
                grund = type(err).__name__
        return None, grund

    async def _eins(self, url: str, key: str) -> str | None:
        async with self._sem:
            if key in self.karte and self.f3m.info(self.karte[key]):
                return self.karte[key]
            raw, grund = await self._laden(url)
            if raw is None:
                self.gruende[grund or "unbekannt"] = self.gruende.get(grund or "unbekannt", 0) + 1
                return None
            jpg = await self.hass.async_add_executor_job(verkleinern, raw)  # type: ignore[union-attr]
            if jpg is None:
                self.gruende["nicht lesbar"] = self.gruende.get("nicht lesbar", 0) + 1
                return None
            sha = hashlib.sha256(jpg).hexdigest()
            if not self.f3m.info(sha):
                rel = f"{sha[:2]}/{sha}.jpg"
                dst = self.f3m.base / rel

                def schreiben() -> None:
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    dst.write_bytes(jpg)

                await self.hass.async_add_executor_job(schreiben)  # type: ignore[union-attr]
                self.f3m.add(sha, {"file": rel, "type": "image/jpeg", "size": len(jpg), "at": int(time.time() * 1000), "px": KANTE * KANTE})
            self.karte[key] = sha
            self._save()
            return sha

    async def zuordnen(self, gaeste: list[dict[str, Any]], probelauf: bool = False) -> dict[str, int]:
        """Jedem Gast mit ``_bild`` (Adresse) ein ``b`` (SHA-256) geben; ``_bild`` fällt weg. Ergebnis: Zählung."""
        z: dict[str, Any] = {"vorhanden": 0, "geladen": 0, "fehlt": 0}
        vorher = dict(self.gruende)
        offen: list[tuple[dict[str, Any], str, str]] = []
        for g in gaeste:
            url = g.pop("_bild", None)
            key = bild_schluessel(url) if isinstance(url, str) else None
            if key is None:
                continue
            sha = self.karte.get(key)
            if sha and self.f3m.info(sha):
                g["b"] = sha
                z["vorhanden"] += 1
            elif probelauf:
                z["geladen"] += 1     # würde geladen
            else:
                offen.append((g, url, key))
        if offen:
            ergebnisse = await asyncio.gather(*(self._eins(url, key) for _g, url, key in offen))
            for (g, _url, _key), sha in zip(offen, ergebnisse):
                if sha:
                    g["b"] = sha
                    z["geladen"] += 1
                else:
                    z["fehlt"] += 1
        if z["fehlt"]:
            z["gruende"] = {k: v - vorher.get(k, 0) for k, v in self.gruende.items() if v - vorher.get(k, 0)}
        return z
