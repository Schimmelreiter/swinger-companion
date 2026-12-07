# Swinger Companion – ein Skript für alle Seiten

Stand: Version 0.12.4 – Änderungen siehe [changelog.txt](changelog.txt)

Ein Tampermonkey-Userscript für JOYclub, poppen.de, xHamster und eroNity:
[`swinger-companion.user.js`](swinger-companion.user.js)
([installieren](https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/swinger-companion.user.js)).
Updates holt Tampermonkey automatisch.

| Seite | Anleitung | Verlauf als Einzelskript |
| --- | --- | --- |
| JOYclub | [joyclub/README.md](joyclub/README.md) | bis 2.27 |
| poppen.de | [poppen/README.md](poppen/README.md) | bis 2.55 |
| xHamster | [xhamster/README.md](xhamster/README.md) | bis 0.5.2 |
| eroNity | [eronity/README.md](eronity/README.md) | bis 0.5.1 |

## Was der Kern macht

- **Eine Fickliste für alle Seiten (0.13, Format 3):** [docs/FORMAT3.md](../docs/FORMAT3.md). `SC.F3` hält die Einheiten
  im Tampermonkey-Speicher (`sc_f3_units`) und gleicht nur `f3/…` mit Home Assistant ab; `SC.FL` ist die gemeinsame
  Oberfläche (Statusmenü mit „Bezug zu …“, Eintragsdialog mit Treffen, Konten, Bezügen, Kontakt, Medien und Archiv,
  „Meine Fickliste“); `SC.M` die Medien (Original in der IndexedDB der Seite, Vorschau im Tampermonkey-Speicher,
  Home Assistant). Jede Plattform meldet sich mit `SC.FL.plattform(pf, { ich, profil, profilnotiz?, partys?, nachStatus? })`.
- **Gemeinsame Ablage** für Textvorlagen, eigene Konten, Termin-Datei (`sc_db_<Ablage>`, Format:
  [docs/FORMAT.md](../docs/FORMAT.md)); andere Tabs erfahren Änderungen über `sc_dbv_<Ablage>`.
- **Gastgeber (JOY+):** `window.__scHost = { name, massenScans: false, einstellungen: { <pf>: { label, oeffnen() } } }`
  vor dem Start blendet Massen-Scans aus und ersetzt die Links zu den Einstellungen.
- **Globale Regeln:** eine Einstellung für alle Plattformen (Gruppen, Altersgrenzen je Quelle, Paare, Bezeichnungen,
  Moppel-Liebhaber, AWO-Faktor, Automatik). JOYclub kann wegen der 1000er-Grenze eigene Grenzen haben.
- **Home Assistant:** Fickliste, Einstellungen, interne Ignorierliste und Ausnahmen über `sync_v1`
  ([docs/SYNC.md](../docs/SYNC.md)).
- **Gemeinsame Bausteine (0.10.0):** Grafiken (`SC.Gfx`), Einstufung (`SC.Regeln.einstufen`), Whitelist je Plattform
  (`SC.Regeln.aufWhitelist`: Einträge ohne `pf` gelten überall), Warteschlangen (`SC.Warteliste`) und Besitzprüfung der Ablage (`SC.ablageGehoertMir`).
- **Schalter je Seite:** Tampermonkey-Menü „Swinger Companion: <Seite> ausschalten / einschalten“.
- **Aufräumen (0.9.0, einmalig):** löscht Schlüssel alter Stände. Daten, deren Übernahme nicht belegt ist, bleiben
  stehen; dann gibt es den Menüpunkt „Swinger Companion: Altdaten sichern und löschen“.

Jedes Seitenmodul meldet sich mit `SC.seite(name, titel, passt(host), start)` an.

## Debug-Version

[`swinger-companion_debug.user.js`](swinger-companion_debug.user.js) ist dasselbe Skript mit eingeschaltetem
Debug-Schalter. Name und Namensraum sind gleich, Tampermonkey führt sie also als dasselbe Skript mit demselben Speicher.
Zum Wechseln den Inhalt im Tampermonkey-Editor des installierten Skripts ersetzen und speichern. Danach kommen die
Updates von der Debug-Adresse.

- **Rekorder:** Alle Rekorder laufen immer. Fehler, Warnungen, Schritte der Prüfläufe und Entscheidungen des Skripts
  gehen alle 5 Minuten (bei Fehlern sofort) als Rekorder-Daten an Home Assistant
  (`<Bilderordner>/.rekorder/`).
- **Prüflauf (Nur lesen):** ruft auf jeder Seite die Lesewege des Skripts einmal auf (Schnittstellen, Listen,
  Fickliste) und schickt jeden Schritt mit Ergebnis an Home Assistant. Danach öffnet der Tab die nächste Plattform
  und läuft dort weiter: poppen.de, JOYclub, xHamster, eroNity.
- **Prüflauf (Mit Schreiben):** läuft als Paar zweier eigener Konten derselben Plattform, die in Home Assistant als
  Geräte geführt sind (zwei Browser-Profile). Wer zuerst startet, ist A. Ablauf: beide halten ihren Ausgangsstand fest;
  A handelt, B prüft gegen, A nimmt zurück; dann umgekehrt; am Ende vergleicht jeder seinen Stand mit dem
  Ausgangsstand („alles wieder gleich“). Der Stand des Paars liegt in Home Assistant. Fremde Konten fasst der Lauf
  nicht an, Nachrichten schickt er keine.
  - poppen.de: Sperren mit Notiz (Gegenprobe: „wer blockiert mich“), verborgener Profilbesuch mit Premium
    (Gegenprobe: Besucherliste nach gut 3 Minuten), Prüfgruppe 704: Rauswurf durch die Leitung, Wiederbeitritt,
    Moderator wieder ernennen
  - JOYclub: Ignorieren (Gegenprobe nur beobachtet), Profilnotiz (alte Notiz bleibt nur lokal und wird
    zurückgeschrieben)
  - xHamster, eroNity: Blockieren und Entblocken (die Sperre ist für das andere Konto nicht lesbar: nur beobachtet)
- **Prüfkette abbrechen** im Menü beendet die Kette.
- **Nur Unbestätigtes:** Was einmal gelaufen ist, steht in Home Assistant als bestätigt und wird ausgelassen (Lese-Schritte
  je Konto, Aktionen je Richtung). „Prüflauf: Bestätigungen zurücksetzen“ prüft wieder alles.

Nach jeder Änderung am Skript: `node userscripts/build-debug.mjs` (ein Test prüft, dass beide Dateien zusammenpassen).

## Tests

```
node --test userscripts/tests/*.test.mjs
```

Startet das Skript in Chromium (Playwright) auf nachgebauten Seiten, mit einem nachgebauten Tampermonkey-Speicher.
