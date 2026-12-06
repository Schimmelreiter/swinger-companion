# Swinger Companion – ein Skript für alle Seiten

Stand: Version 0.9.0 – Änderungen siehe [changelog.txt](changelog.txt)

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

- **Ein Speicher für alle Seiten.** Fickliste, Textvorlagen, eigene Konten, Termin-Datei und gemeinsame Einstellungen
  liegen im Tampermonkey-Speicher des Skripts (`sc_db_<Ablage>`, Format: [docs/FORMAT.md](../docs/FORMAT.md)).
  Andere Tabs erfahren Änderungen über den Versionszähler `sc_dbv_<Ablage>`.
- **Globale Regeln:** eine Einstellung für alle Plattformen (Gruppen, Altersgrenzen je Quelle, Paare, Bezeichnungen,
  Moppel-Liebhaber, AWO-Faktor, Automatik). JOYclub kann wegen der 1000er-Grenze eigene Grenzen haben.
- **Home Assistant:** Fickliste, Einstellungen, interne Ignorierliste und Ausnahmen über `sync_v1`
  ([docs/SYNC.md](../docs/SYNC.md)).
- **Schalter je Seite:** Tampermonkey-Menü „Swinger Companion: <Seite> ausschalten / einschalten“.
- **Aufräumen (0.9.0, einmalig):** löscht Schlüssel alter Stände. Daten, deren Übernahme nicht belegt ist, bleiben
  stehen; dann gibt es den Menüpunkt „Swinger Companion: Altdaten sichern und löschen“.

Jedes Seitenmodul meldet sich mit `SC.seite(name, titel, passt(host), start)` an.

## Tests

```
node --test userscripts/tests/*.test.mjs
```

Startet das Skript in Chromium (Playwright) auf nachgebauten Seiten, mit einem nachgebauten Tampermonkey-Speicher.
