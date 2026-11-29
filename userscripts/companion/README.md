# Swinger Companion – ein Skript für alle Seiten

Stand: Version 0.7.2 – Änderungen siehe [changelog.txt](changelog.txt)

Das Gesamtskript fasst die bisherigen Einzelskripte zusammen. Es besteht im Quelltext aus Modulen und wird zu einer
Datei gebaut: [`userscripts/swinger-companion.user.js`](../swinger-companion.user.js)
([installieren](https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/swinger-companion.user.js)).

| Seite | Modul | Stand |
| --- | --- | --- |
| xHamster | `src/seiten/30-xhamster.js` | enthalten (ab 0.6.0; vorher Einzelskript bis 0.5.2) |
| poppen.de | `src/seiten/20-poppen.js` | enthalten (ab 0.7.0; vorher Einzelskript bis 2.55) |
| JOYclub | `src/seiten/10-joyclub.js` | enthalten (ab 0.7.1; vorher Einzelskript bis 2.27) |

## Was der Kern macht

- **Ein Speicher für alle Seiten.** Fickliste, Textvorlagen, eigene Konten und gemeinsame Einstellungen liegen im
  Tampermonkey-Speicher dieses einen Skripts (`sc_db_<Ablage>`), ohne den unsichtbaren Briefkasten-Rahmen.
- **Übergang:** Solange noch Einzelskripte laufen, gleicht der Kern seine Ablagen mit dem alten Briefkasten ab
  (je Eintrag gewinnt der neuere Stand). Dafür bettet er den Briefkasten auf jeder Seite unsichtbar ein.
- **Umzug:** Das alte Einzelskript legt seine Einstellungen im Briefkasten ab (meta `umzug_<Seite>`); das Gesamtskript
  übernimmt sie beim ersten Start des Moduls. Läuft das Gesamtskript, bleibt das alte Skript aus.
- **Schalter je Seite:** Tampermonkey-Menü „Swinger Companion: <Seite> ausschalten / einschalten“.

## Bauen

```
node userscripts/companion/build.mjs          # Version aus VERSION
```

Reihenfolge in der Datei: `src/kopf.txt`, `src/kern/*` (ohne `99-*`), `src/seiten/*`, `src/kern/99-start.js`.
Jedes Seitenmodul meldet sich mit `SC.seite(name, titel, passt(host), start)` an.
