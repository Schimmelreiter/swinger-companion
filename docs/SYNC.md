# Abgleich über Home Assistant – „Letzte Änderung gewinnt“

Stand: Entwurf vom 06.12.2026 (Grundsatzentscheidung). Gilt für alles, was Home Assistant zwischen
Userscript-Instanzen, JOY+-Instanzen und dem Userscript und JOY+ abgleicht: Einstellungen, Fickliste,
interne Ignorierliste, AWO-Faktoren, Gedächtnis, Medien, auch für Daten, die künftig dazukommen.

**Ignorierliste** meint hier immer die **interne** Liste von Userscript und JOY+ (wen sie aus welchem Grund
ignorieren, Ausnahmen). Die Ignorierliste der Plattform selbst liest jeder Partner direkt bei der Plattform aus;
sie wird nicht über HA abgeglichen.

## 1. Grundsatz

- **Letzte Änderung gewinnt.** Für jedes abgeglichene Stück Daten gibt es genau einen gültigen Stand: den mit dem
  jüngsten Änderungszeitpunkt. HA hält diesen Stand und verteilt ihn an alle anderen Sync-Partner.
- **Zeitpunkt = tatsächliche Änderungszeit**, nicht der Sendezeitpunkt. Wer etwas ändert, merkt sich die Zeit
  der Änderung und schickt sie mit, auch wenn er erst Stunden später senden kann (offline, Handy im Funkloch).
- **Wer etwas nicht ändern kann, schickt nichts.** Schickt ein Partner einen Wert mit, den er nicht ändern kann
  oder nicht geändert hat, dann mit dem Zeitpunkt seiner letzten bekannten Änderung (also dem Stand, den er
  von HA bekommen hat). Dieser Zeitpunkt ist nie jünger als der Stand in HA, die Meldung wird also abgewiesen.
- **Jeder Partner entscheidet selbst, wie viel er haben will** (z. B. Fickliste mit allen Bildern und Videos,
  nur mit Vorschaubild oder nur die Stammdaten). Das betrifft nur, was HA ihm liefert, nicht, was gilt.

## 2. Zeitstempel

- **Format:** Millisekunden seit 1970 (UTC) als Ganzzahl, Feldname `ts`. In Antworten von HA zusätzlich `by`
  (welcher Partner die gültige Änderung gemacht hat, z. B. `script 0.8.38 SizeQueenAC` oder `joyplus 0.9.23 Note10+`).
- **Feinheit:** Ein Zeitstempel gehört zur **kleinsten Einheit, die unabhängig geändert werden kann**:
  - Einstellungen: je Einstellung (z. B. `GROUPS.m.src.Party`, `AWO.weight`, `SHARED`), nicht je Satz.
  - Fickliste: je Eintrag **und** je Feld (`status`, `note`, `rating`, …); Treffen und Medien je Element.
  - Interne Ignorierliste: je Profil (Zustand, Grund, Ausnahme).
  - AWO: je Event und Person (der Wert eines Events ist eine Einheit).
  - Gedächtnis: je Eintrag (so ist es heute schon: `t` je Eintrag).
  Dadurch kollidieren zwei Änderungen an verschiedenen Feldern desselben Eintrags nicht: beide bleiben.
- **Gleichstand** (gleicher `ts`): HA behält seinen Stand. Das verhindert Hin-und-her bei doppelt gesendeten Meldungen.
- **Uhren der Geräte:** Jede Anfrage enthält `now` (die Uhr des Senders beim Senden). Weicht sie um mehr als
  5 Sekunden von der Uhr von HA ab, rechnet HA alle `ts` dieser Anfrage um die Abweichung um und meldet sie in
  der Antwort (`clock_offset_ms`). So gewinnt kein Gerät nur, weil seine Uhr vorgeht.
- **Löschen** ist eine Änderung wie jede andere: Löschmarke mit `ts`, 90 Tage aufbewahrt. Eine Löschmarke
  verliert gegen eine jüngere Änderung desselben Eintrags (dann lebt er wieder).

## 3. Ablauf

### 3.1 Kleine Änderungen: direkt mitschicken

Die Änderung selbst reist in der Meldung mit. HA antwortet in derselben Antwort.

```
Partner → HA   {"changes": [{"unit": "settings/general/AWO.warn_age", "ts": 1796540000000, "value": 48}], "now": …}
HA → Partner   {"results": [{"unit": "settings/general/AWO.warn_age", "accepted": true,  "ts": 1796540000000}]}
            oder [{"unit": "…", "accepted": false, "ts": 1796540012000, "value": 47, "by": "joyplus …"}]
```

- `accepted: true` – HA hat übernommen und verteilt es weiter.
- `accepted: false` – HA hat einen jüngeren Stand; er kommt gleich mit (`value`, `ts`, `by`), der Partner übernimmt ihn.

### 3.2 Große Änderungen: erst ankündigen

Die Ankündigung enthält nur Kennung, `ts` und Größe. Daten fließen erst danach, und zwar nur vom neueren zum älteren Stand.

```
Partner → HA   {"announce": [{"unit": "fick/j:123/pics/abc", "ts": 1796540000000, "bytes": 2400000, "sha256": "…"}]}
HA → Partner   {"results": [{"unit": "…", "have": "older", "ts": 1796530000000, "send": true}]}     → Partner lädt hoch
            oder [{"unit": "…", "have": "newer", "ts": 1796545000000, "fetch": "/api/…/media/…"}]  → Partner holt ab (wenn er will)
            oder [{"unit": "…", "have": "same"}]                                                     → nichts zu tun
```

- Bei gleichem `sha256` ist es „same“, auch wenn die Zeitstempel verschieden sind (dieselbe Datei von zwei Geräten).
- Ob der Partner den neueren Stand von HA wirklich abholt, entscheidet er selbst (siehe Grundsatz: Umfang).

### 3.3 Abholen ohne eigene Änderung

Jeder Partner fragt regelmäßig „was ist seit meinem letzten Abgleich neu?“ (`since` = Zeitstempel bzw. laufende
Nummer seines letzten Abgleichs). HA liefert kleine Einheiten direkt, große nur als Ankündigung (wie 3.2, `have: newer`).

## 4. Was direkt, was angekündigt

| Daten | Einheit | Art | Begründung |
|---|---|---|---|
| Einstellungen (alle Grenzen, AWO-Gewichte, Schalter, Warnalter …) | je Einstellung | direkt | wenige Bytes |
| Fickliste: Stammdaten (Status, Notiz, Bewertung, Namen, Links, Treffen) | je Feld / je Treffen | direkt | wenige hundert Bytes je Eintrag |
| Fickliste: Vorschaubild (klein, ~20 KB) | je Eintrag | direkt beim Abholen, wenn gewünscht | klein genug |
| Fickliste: Bilder, Videos, `ext.img` (Data-URL) | je Medium | **ankündigen** | KB bis MB |
| Interne Ignorierliste | je Profil | direkt | ID, Zustand, Grund |
| AWO: Wert eines Events (`value`, `computed_at`, Gäste-Hash, cfg-Hash) | je Event und Person | direkt | wenige Bytes |
| AWO: vollständiger Prüfdatensatz mit Gästeliste | je Event und Person | **ankündigen** | bis 3000 Gäste, mehrere 100 KB |
| Gedächtnis: einzelne Einträge | je Eintrag | direkt, gebündelt bis 256 KB je Antwort | schon heute so |
| Gedächtnis: Erstabgleich / großer Rückstand | gesamt | **ankündigen** (Anzahl, Größe), dann seitenweise | kann viele MB sein |
| Aufnahmen (Rekorder), Video-Teile | je Datei | **ankündigen** | MB |

Faustregel für Neues: **unter 16 KB je Einheit direkt, darüber ankündigen.**

## 5. Stand heute und Umstellung

| Bereich | heute | was fehlt |
|---|---|---|
| Gedächtnis (`mem`) | `t` je Eintrag, neuere gewinnen, `since` | Uhrabgleich (`now`), Ankündigung beim Erstabgleich |
| AWO (`awo_check_v1`/`awo_write_v1`, 0.16) | **umgestellt:** gültig ist je Event und Person der jüngste `computed_at`, gleich aus welcher Quelle; Antwort `accepted`/`current`; Uhrabgleich über `now` | Gästeliste erst nach Ankündigung (heute: Prüfdatensatz komplett, gedrosselt alle 6 h) |
| Einstellungen (`cfg`, `config_v1`, `config_src_v1`) | Stand-Nummer (`rev`/`base_rev`), Abweisen mit 409, Vergleich mit dem gelesenen Stand | `ts` je Einstellung statt `rev` je Satz, Antwort je Einstellung |
| Fickliste (Webhook, `fickliste_v1`/`write_v3`) | `rev` je Eintrag und Feld, Konflikt bei geändertem Feld | `ts` je Feld statt Konflikt-Abweisung, Medien ankündigen |
| Interne Ignorierliste | wird nicht über HA abgeglichen | ganz neu (die der Plattform bleibt außen vor) |

**Reihenfolge (Vorschlag):**
1. AWO (0.16, erledigt): gültig ist der jüngste `computed_at`; Schreiben antwortet mit `accepted` und dem gültigen Stand.
2. Einstellungen: `ts` je Einstellung, alte Aufrufe (`rev`) bleiben bis alle Partner umgestellt sind.
3. Fickliste: `ts` je Feld, Medien mit Ankündigung.
4. Interne Ignorierliste: neu.
5. Gedächtnis: Uhrabgleich und Ankündigung beim Erstabgleich.

Jede Stufe bekommt eine eigene Fähigkeit in `/info` (`caps`), damit Partner erst umstellen, wenn HA sie kann,
und alte Partner weiterlaufen.
