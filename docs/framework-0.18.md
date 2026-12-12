# Framework JOYclub + Poppen (Plan 0.18, Hauke 12.12.2026)

## Ziel

JOYclub (14.619 Zeilen, 39 %) und Poppen (11.171 Zeilen, 30 %) decken zusammen praktisch alle Funktionen ab, die eine
Plattform haben kann. Beide laufen künftig über **ein gemeinsames Framework** mit dem vollen Funktionsumfang
(Superset). Je Plattform übersetzt ein **Adapter** (platform abstraction layer) zwischen Framework und Plattform, im
Rahmen dessen, was die Plattform kann. xHamster und EroNity bekommen später denselben Adapter-Zuschnitt.

## Schichten

1. **Framework (Kern):** Regeln, Einstufung, Whitelist, Gedächtnis aller Kandidaten, Geburtszeiträume/Sternzeichen,
   Typwechsel, Vormerkliste, „Grenzen altern mit mir“, Warteliste und Hintergrundblockieren, Scans (Quellen:
   Interaktionen, Besucher, Party/Event, Gruppen, Suche), Ignorierliste (Füllstand, Limit, Verdrängung, Abgleich),
   Fickliste, Moppel-Vermessung, Kartenaufbau und Markierung, Menüs und Einstellungsseite, Textvorlagen, Termine,
   Rekorder, Prüflauf/Selbsttest, Sicherung/Import, Kontobindung, Tab-Sperre, Sonderseiten (Wartung, Abmeldung, Login).
2. **Adapter je Plattform** (nur Übersetzen, keine Regeln):
   - Fähigkeiten (`kann`): z. B. Vermessen über Suchfilter (Poppen ja), Ignorierlimit (JOYclub 1000), Gruppen-Leitung,
     Beitrittsanfragen, Unsichtbar-Modus, Premium-Funktionen, Sternzeichen.
   - Lesen: eigenes Profil/Region, Profilangaben (user/info bzw. getUserListBy…), Listen (Besucher, Likes, Freunde,
     Favoriten, Gruppen, Event-Gäste, Suche, Posteingang, Benachrichtigungen), Ignorierliste.
   - Schreiben: ignorieren/entsperren, Notiz, Gruppenanfragen annehmen/ablehnen.
   - Seiten: Erkennen der Seitenart, Anker für Menü, Karten, Profilkopf; Bedienelemente im Stil der Plattform.
   - Typen und Geschlechter: Codes der Plattform → Gruppen m/w/p (inkl. Trans-Typen nach Haukes Zuordnung).
3. **Plattformeigenes**, das kein Gegenstück hat, bleibt im Adapter-Modul (z. B. JOYclub „Partys synchronisieren“,
   Poppen „Du hast die Regie!“), soweit es nicht ins Framework gehört.

## Feste Vorgaben

- **Eigene Einstellungen für JOYclub bleiben:** Ist „Eigene Grenzen und Blockiereinstellungen“ (`jaf_own`) an, liefert
  der JOYclub-Adapter genau diese Grenzen und Blockiereinstellungen, nicht die gemeinsamen (Grund: JOYclub behält nur
  1000 Sperren). Ein eigener Test sichert das.
- Alle Grundsatzentscheidungen gelten weiter (Einstufung nach den Regeln der Plattform, kein Hauptkonto, Paarkonten,
  Darstellung, Haushalt).

## Vorgehen

Schrittweise, je Funktion ein Schritt, jeder Schritt einzeln testbar:

1. Bestandsaufnahme: Funktionsliste beider Module nebeneinander (Funktion, JOYclub-Stelle, Poppen-Stelle, Unterschiede).
2. Je Funktion: Framework-Routine mit dem Superset beider Verhalten, Adapter-Methoden für beide, alte Stellen ersetzen.
   Reihenfolge nach Nutzen und Risiko: Einstufung/Whitelist/Regeln → Gedächtnis und Geburtszeiträume → Warteliste und
   Blockieren → Ignorierliste → Scans je Quelle → Moppel → Menüs/Einstellungen → Textvorlagen/Termine → Rest.
3. Nach jedem Schritt: alle Tests, Anzeige-Modus im eingebauten Browser, Fehlerkatalog; erst dann Testfassung an JOY+.

## Testen beim Zusammenlegen

- **Vorher/nachher je Plattform** mit denselben Eingaben (Testseiten, Fixtures aus dem Rekorder).
- **Code Drift:** Weichen JOYclub und Poppen vor dem Umbau voneinander ab, ist nicht automatisch das alte Verhalten
  richtig. Jede Abweichung wird gegen die Grundsatzentscheidungen geprüft: offenkundig falsches Altverhalten wird
  korrigiert und im Fehlerkatalog vermerkt; nur echte Zweifelsfälle gehen an Hauke (gesammelt, ohne die übrige Arbeit
  aufzuhalten).
- Jede gefundene Abweichung bekommt einen Test, der das gewollte Verhalten für beide Plattformen festhält.
