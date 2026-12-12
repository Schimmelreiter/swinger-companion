# Sammler 0.17.0

Gesammelte Wünsche für 0.17.0. Umsetzung erst nach Haukes „Leg los“.

1. Poppen: gemeinsamer Aufbau von Rahmen und Pillen auf allen Seiten, siehe `poppen-layout-0.17.md`.
2. EroNity mobil: Leiste unten wie bei Popcorn statt zwei Menüs, siehe `eronity-mobil-0.17.md`.
   - Mit dem App-Chat ein neues Merkmal „Skript aktiv“ statt `#ern-me` vereinbaren.
3. Haushalt ohne Sonderbehandlung (Hauke 11.12.: „Keine Sonderbehandlung für Haushaltsmitglieder!“):
   - Sie werden normal eingestuft: Alterspille, Opa/Oma-Bezeichnung, Ring und Pille in Stufenfarbe, rot, wenn das Alter
     über „Ignorieren ab“ liegt.
   - Gekennzeichnet werden sie nur wie jede Whitelist: äußerer Rahmen weiß.
   - Das betrifft alle Plattformen. Bisher war die ClubMail die Ausnahme: dort seit 0.16.0 weißer Ring und keine Alterspille
     (`clubMailZeichnen` mit `eigen`, `c.eigen` in der Schleife).
   - Prüfen, wo sonst „Haushalt“ als Sonderfall gezeichnet wird, z. B. das EroNity-Schild „Haushalt“ und `guestStyle`.
   - Bleibt: nie ignorieren, nie blockieren, eine Sperre beim Abgleich aufheben (das ist Schutz, kein Aussehen).
4. Fire TV (Nachtrag zur Abnahme 0.16.0, auch A2 aus 0.15.3):
   - Quallen-Liste: Steuerkreuz ↓ ab „Schließen“ springt in die Seite daneben statt in die Karten (breite Ansicht, z. B. auf `/clubmail/`).
   - Fickliste: Nach Zurück aus einem Profil steht der Fokus wieder oben auf der Konto-Auswahl statt auf der zuletzt geöffneten Zeile.
   - ClubMail breit: SizeQueenAC mit Alterspille und Ring in Stufenfarbe. Das ist mit Punkt 3 jetzt gewollt.
5. Offene Punkte aus der Planung:
   - Poppen Kontaktanzeigen: Woher kommt der Autor?
   - Poppen Gruppen und Startseite: Ring wird abgeschnitten?
   - Poppen Events: Liste „Interessiert“ an einem Event mit Interessierten prüfen.
   - Poppen: Overlays bleiben unter der unteren Navigationsleiste (z-index).

## Grundsätze vom 12.12.2026 (dauerhaft, siehe `Grundsatzentscheidungen.md` im Arbeitsordner)

Die offenen Folgen kommen in 0.18 (Hauke, 12.12.2026).

- Gleiche Seiten einer Plattform werden gleich bearbeitet (z. B. Poppen: Top 100, Favoriten, Freunde, Besucher, Suche, Quallen-Seite, Fickliste).
  - Offen: Quallen-Seite und Fickliste bauen eigene Karten, statt Poppens Karte nachzubilden.
- Bedienelemente sehen aus wie die der Plattform.
  - Offen: Die gemeinsamen Dialoge (Fickliste-Eintrag, Auswahl) sind auf allen Plattformen gleich dunkel gestaltet.
  - Offen: Statusknöpfe und Sortierung der Fickliste brauchen je Plattform Vorbilder.

## Umbau: eine Routine je Funktion, Adapter je Plattform (Grundsatz vom 12.12.2026)

Stand 0.17: Das Skript hat 36.900 Zeilen.
- Gemeinsamer Kern: rund 3.600 Zeilen (Regeln, Karte, Medien, Fickliste, Scans, Scan-Dialog, Ausblenden).
- JOYclub: rund 14.600 Zeilen
- Poppen: rund 11.000 Zeilen
- xHamster: rund 4.000 Zeilen
- EroNity: rund 3.400 Zeilen

Die Plattformteile enthalten jeweils eigene Fassungen von Blockieren, Warteschlangen, Einstellungen, Moppel-Vermessung, Scans und Whitelist-Pflege.

Ziel: Je Funktion eine plattformunabhängige Routine im Kern, je Plattform ein schmaler Adapter. Der Adapter
- liefert Daten (Profil, Alter, Geschlecht, Figur, Freunde/Favoriten)
- führt Aktionen aus (sperren, entsperren, Anfrage ablehnen)
- meldet Fähigkeiten, z. B. `vermessbar: false` bei xHamster mit nur „Large“
- fügt Fremddaten ein (Fickliste, Vermessungen anderer Plattformen)

Vorschlag zur Reihenfolge: je Version ein Teilgebiet, jeweils mit Tests vorher und nachher.
1. Moppel-Vermessung
2. Blockieren samt Warteschlange und Whitelist
3. Alterseinstufung und Kartenaufbau (ist schon größtenteils im Kern)
4. Scans
5. Einstellungsseiten

### Umbau-Stand 0.17: Alterseinstufung und Kartenaufbau (begonnen 12.12.2026)

- **Einstufung:** Es gibt eine Routine im Kern, `SC.Regeln.einstufen`. Sie hat den größten Umfang aller Plattformen:
  - Männer- und Frauen-Paare
  - Paar mit einer Angabe (unklar bzw. geschätzt)
  - Sugar Daddy/Mom, wahlweise als Stufe 3
  - Art (opa/oma/geronto/sd/sm)
  - Bezeichnung, auch die Ruhrgebiet-Fassung

  JOYclub (`judge`, `guestStage`), Poppen, xHamster und EroNity rechnen darüber.
- **JOYclub-Adapter:** `joyRegeln(cfg)` übersetzt die JOYclub-Einstellungen. Bei „Eigene Einstellungen für JOYclub“ sind das genau diese. `SC.Regeln.fuer(pf)` liefert die auf einer Plattform geltenden Regeln.
- **Vergleichstest:** `tests/judge.test.mjs` prüft die alte gegen die neue Rechnung auf über 500 Fällen je Funktion.
- **Kartenaufbau:** `SC.Karte.aufbau(beschreibung)` macht Rahmen, Textabstand, Alter im Text bzw. Alter-Element als Pille, Wort, Ring, Stapel und Pillen hinter dem Nick, samt Vergleichsstempel.
  - Bereits umgestellt:
    - Poppen: Karten und Quallen-Seite
    - JOYclub: Mitgliederkarten und Partygäste
    - xHamster: Karten
    - EroNity: Fans
  - Noch offen, mit eigenem Aufbau:
    - JOYclub: ClubMail
    - Poppen: Posteingang, Benachrichtigungen, Chat-Spalte, Beiträge, runde Bilder, Profil
    - xHamster: Messenger und Benachrichtigungen, Profil
    - EroNity: Kästen
