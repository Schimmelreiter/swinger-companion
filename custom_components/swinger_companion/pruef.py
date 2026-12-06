"""Prüfläufe der Debug-Version des Userscripts (0.18.1).

Zwei eigene Konten derselben Plattform prüfen sich gegenseitig. Der Stand eines Paars (Rolle A/B, Ausgangsstände,
„getan“, „geprüft“, „zurück“, „gleich“) liegt hier, damit das zweite Skript (anderes Browser-Profil, oft andere
Person und damit anderer Eintrag) ihn sieht. Gespeichert werden nur die Felder, die die Skripte schicken: Zeitpunkte,
Ergebnisse und Zustände wie „gesperrt ja/nein“ – keine Nachrichten- oder Notiztexte.
"""

from __future__ import annotations

import secrets
import time
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import CONF_NICK, CONF_PLATFORM, CONF_UID, DOMAIN, SUBENTRY_ACCOUNT

PRUEF_STORE = f"{DOMAIN}.pruef"
MAX_PAARE = 40
OFFEN_MAX_S = 3 * 3600          # ein offenes Paar wartet höchstens so lange auf das Gegenkonto
FELDER = ("A_stand", "B_stand", "A_getan", "B_getan", "A_geprueft", "B_geprueft", "A_zurueck", "B_zurueck", "A_gleich", "B_gleich")


def _schluessel(k: dict[str, Any]) -> str:
    """Konto-Schlüssel: uid, sonst der Nick in Kleinbuchstaben (eroNity kennt keine uid)."""
    uid = str(k.get(CONF_UID) or "").strip()
    return uid if uid else "nick:" + str(k.get(CONF_NICK) or "").strip().lower()


class PruefStore:
    """Paare von Prüfläufen, plattformweit über alle Einträge (Personen)."""

    def __init__(self, hass: HomeAssistant | None) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] | None = Store(hass, 1, PRUEF_STORE) if hass is not None else None
        self.paare: dict[str, dict[str, Any]] = {}
        # 0.18.3: Bestätigungen „läuft“ je Schritt bzw. je Aktion und Richtung: { key: { teil: ergebnis, "at": … } }
        self.bestaetigt: dict[str, dict[str, Any]] = {}

    async def async_load(self) -> None:
        if self._store is not None:
            d = await self._store.async_load() or {}
            self.paare = d.get("paare", {})
            self.bestaetigt = d.get("bestaetigt", {})

    def _speichern(self) -> None:
        if len(self.paare) > MAX_PAARE:
            for pid in sorted(self.paare, key=lambda p: self.paare[p]["start"])[: len(self.paare) - MAX_PAARE]:
                del self.paare[pid]
        if self._store is not None:
            self._store.async_delay_save(lambda: {"paare": self.paare, "bestaetigt": self.bestaetigt}, 2)

    def konten(self, platform: str) -> list[dict[str, str]]:
        """Alle in Home Assistant geführten Konten einer Plattform (Geräte unter allen Personen)."""
        out: list[dict[str, str]] = []
        if self.hass is None:
            return out
        for entry in self.hass.config_entries.async_entries(DOMAIN):
            for sub in entry.subentries.values():
                if sub.subentry_type == SUBENTRY_ACCOUNT and sub.data.get(CONF_PLATFORM) == platform:
                    out.append({"uid": str(sub.data.get(CONF_UID) or ""), "nick": str(sub.data.get(CONF_NICK) or "")})
        return out

    def start(self, platform: str, ich: dict[str, Any], partner: dict[str, Any]) -> dict[str, Any]:
        """Offenes Paar mit vertauschten Rollen übernehmen (Rolle B), sonst ein neues anlegen (Rolle A)."""
        jetzt = time.time()
        a, b = _schluessel(ich), _schluessel(partner)
        for pid, p in sorted(self.paare.items(), key=lambda x: -x[1]["start"]):
            if (p["platform"] == platform and p["a"] == b and p["b"] == a and not p.get("b_da")
                    and jetzt - p["start"] < OFFEN_MAX_S and "A_gleich" not in p["felder"]):
                p["b_da"] = jetzt
                self._speichern()
                return {"ok": True, "rolle": "B", "paar": self._aussen(pid, p)}
        pid = secrets.token_hex(6)
        self.paare[pid] = {"platform": platform, "a": a, "b": b, "start": jetzt, "felder": {}}
        self._speichern()
        return {"ok": True, "rolle": "A", "paar": self._aussen(pid, self.paare[pid])}

    def setze(self, pid: str, feld: str, wert: Any) -> dict[str, Any]:
        p = self.paare.get(pid)
        if p is None or feld not in FELDER:
            return {"ok": False, "error": "unbekannt"}
        p["felder"][feld] = wert
        self._speichern()
        return {"ok": True}

    def hole(self, pid: str) -> dict[str, Any]:
        p = self.paare.get(pid)
        return {"ok": True, "paar": self._aussen(pid, p)} if p is not None else {"ok": False, "error": "unbekannt"}

    @staticmethod
    def _aussen(pid: str, p: dict[str, Any]) -> dict[str, Any]:
        return {"id": pid, "platform": p["platform"], "start": int(p["start"] * 1000), "felder": p["felder"]}

    @staticmethod
    def _gilt(teile: dict[str, Any]) -> bool:
        """Lesen: „ok“. Aktion: tun „ok“, Gegenprobe und Rücknahme gelaufen und nicht gescheitert."""
        if "lesen" in teile:
            return teile["lesen"] == "ok"
        return (teile.get("tun") == "ok" and teile.get("gegenprobe") not in (None, "fehler")
                and teile.get("zurueck") not in (None, "fehler"))

    def melden(self, platform: str, eintraege: list[Any]) -> dict[str, Any]:
        jetzt = time.time()
        for e in eintraege:
            if not isinstance(e, dict):
                continue
            key, teil, erg = str(e.get("key") or ""), str(e.get("teil") or ""), str(e.get("ergebnis") or "")
            if not key.startswith(platform + "|") or teil not in ("lesen", "tun", "gegenprobe", "zurueck"):
                continue
            t = self.bestaetigt.setdefault(key, {})
            t[teil] = erg              # jeder Teil kommt von dem Konto, das ihn ausgeführt hat; der neueste zählt
            t["at"] = jetzt
        self._speichern()
        return {"ok": True}

    def keys(self, platform: str) -> list[str]:
        return sorted(k for k, t in self.bestaetigt.items() if k.startswith(platform + "|") and self._gilt(t))

    def handle(self, payload: dict[str, Any]) -> dict[str, Any]:
        op = payload.get("op")
        if op == "melden":
            e = payload.get("eintraege")
            return self.melden(str(payload.get("platform") or ""), e if isinstance(e, list) else [])
        if op == "bestaetigt":
            return {"ok": True, "keys": self.keys(str(payload.get("platform") or ""))}
        if op == "zuruecksetzen":
            self.bestaetigt.clear()
            self._speichern()
            return {"ok": True}
        if op == "konten":
            return {"ok": True, "konten": self.konten(str(payload.get("platform") or ""))}
        if op == "start":
            ich, partner = payload.get("ich"), payload.get("partner")
            if not isinstance(ich, dict) or not isinstance(partner, dict) or _schluessel(ich) == _schluessel(partner):
                return {"ok": False, "error": "konten"}
            return self.start(str(payload.get("platform") or ""), ich, partner)
        if op == "set":
            return self.setze(str(payload.get("id") or ""), str(payload.get("feld") or ""), payload.get("wert"))
        if op == "get":
            return self.hole(str(payload.get("id") or ""))
        return {"ok": False, "error": "op"}
