# Abgleich über Home Assistant – „Letzte Änderung gewinnt“

Stand: 06.12.2026 (Grundsatzentscheidung), umgesetzt mit Integration 0.17.0 und Userscript 0.8.39. Gilt für alles, was Home Assistant zwischen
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

## 5. Stand heute (Integration 0.17.0, Userscript 0.8.39)

| Bereich | Einheit | Schnittstelle | Stand |
|---|---|---|---|
| AWO (`awo_check_v1`/`awo_write_v1`) | je Event und Person | `/v1/awo_checks`, Webhook `awocheck`/`awoget` | umgestellt (0.16): gültig ist der jüngste `computed_at` |
| Einstellungen | je Einstellung: `cfg/general/<pfad>`, `cfg/joyclub/<pfad>`, `cfg/joyclub_special` | `sync_v1`, Webhook `sync` | umgestellt (0.17) |
| Fickliste | je Feld: `fick/<id>/status`, `…/note`, `…/alias`; Treffen `fick/<id>/meet/<treffen-id>`; neu `fick/<id>/create`; Löschen `fick/<id>` und Treffen | `sync_v1`; Skript wie bisher über die Übertragung der Liste | umgestellt (0.17) |
| Fickliste: Bilder, Videos | je Medium `fick/<id>/media/<sha256>` | `POST /v1/sync/announce`, dann `PUT /v1/media/<sha256>` (`media_upload_v1`) | neu (0.17), nur JOY+ → HA |
| Interne Ignorierliste | je Profil: `ign/<plattform>/<schlüssel>` | `sync_v1`, Webhook `sync` | neu (0.17) |
| Ausnahmen der internen Ignorierliste | je Eintrag: `white/<plattform>/<schlüssel>` | `sync_v1`, Webhook `sync` | neu (0.17) |
| Gedächtnis (`mem`) | je Eintrag (`t`) | Webhook `mem` | Uhrabgleich über `now`, beim ersten Abgleich vorab `gesamt`/`bytes` (0.17) |

Seit 0.18 sind alle Partner umgestellt; die alten Wege `config_v1`/`config_src_v1`/`config_raw_v1`, die Webhook-Art `cfg`
und `fickliste_write_v2`/`v3` (mit `base_rev`, 409) sind entfernt. `fickliste_v1` bleibt zum Lesen (Stammdaten, Medien).

## 6. `sync_v1` im Einzelnen

**Einheiten.** Pfade in `cfg/…` und Schlüssel in `ign/…`/`white/…` wie JSON Pointer: `/` trennt, im Schlüssel steht
`~1` für `/` und `~0` für `~`. Einstellungen werden bis zu den Blättern zerlegt (Objekte zerlegt, Listen und leere
Objekte sind ein Blatt). Ein Blatt behält seinen Typ, eine Liste aus einfachen Werten ihre Länge.

**Schreiben** (`POST /api/swinger_companion/v1/sync`, Webhook-Art `sync`):

```
{"person_id": "…" | "account": "<JOYclub-ID oder Name>", "now": 1796540000123,
 "changes": [{"unit": "cfg/general/awo/weight", "ts": 1796540000000, "value": [50, 10, 40]},
             {"unit": "ign/joyclub/~1profile~1123.x.html", "ts": 1796540000000, "deleted": true}]}
→ {"ok": true, "seq": 812, "clock_offset_ms": 0,
   "results": [{"unit": "…", "accepted": true, "ts": …, "seq": …},
               {"unit": "…", "accepted": false, "ts": 1796540012000, "value": …, "by": "script 0.8.39 …"},
               {"unit": "…", "accepted": false, "error": "…"}]}
```

- Höchstens 2000 Änderungen je Anfrage, je Einheit höchstens 16 KB (größer: ankündigen).
- `accepted: false` mit `value`/`deleted`: HA hat einen jüngeren (oder gleich alten) Stand, der Partner übernimmt ihn.
- `accepted: false` mit `error`: ungültig, nur diese Einheit.

**Lesen** (`GET /api/swinger_companion/v1/sync?since=<seq>[&prefix=cfg/,fick/][&person_id=…|account=…]`):
`{"seq", "more", "items": [{"person_id", "unit", "ts", "by", "seq", "value" | "deleted": true}]}`, aufsteigend nach
`seq`, höchstens 1000 je Antwort (`more`: gleich noch einmal mit dem neuen `seq`).

**Fickliste.** Eine angenommene Änderung geht wie bisher als Änderung aus HA an das Skript – mit ihrem eigenen
Zeitpunkt. Das Skript übernimmt je Feld nur, was jünger ist als sein Stand; ein Löschen nur, wenn der Eintrag seither
nicht geändert wurde, und dann in seinen Papierkorb (Bilder und Archiv bleiben; eine jüngere Änderung holt ihn zurück).
Das Skript meldet seine Felder mit seinen Zeitpunkten (`statusAt`, `notesAt`, `aliasAt`) bei jeder Übertragung;
Einträge, die es nicht mehr meldet, gelten als gelöscht. `/v1/fickliste` liefert je Eintrag `field_ts`.
Seit 0.18.4 erscheint ein gelöschter Eintrag in `/v1/fickliste` sofort als Löschmarke (`deleted: true`, neues `rev`),
auch solange das Skript ihn noch nicht in den Papierkorb gelegt hat. Eine nur in JOY+ angelegte Person, die noch kein
Skript gemeldet hat, ist sofort weg. Eine Feldänderung (`fick/<id>/<feld>`, auch ein Treffen), die nicht jünger ist als
die Löschmarke von `fick/<id>`, lehnt HA ab: `accepted: false`, `error: "Eintrag gelöscht"` und der Stand der
Löschmarke. Das gilt auch für den Stand, den das Skript überträgt.
Ein Feld leert man mit einem leeren Wert (`null` bzw. `""`). Ein Treffen löscht man mit `fick/<id>/meet/<treffen-id>`
und `deleted: true`: Das Skript entfernt es, wenn es dort seither nicht geändert wurde; ein Treffen, das das Skript
nicht mehr meldet, gilt als gelöscht.

**Bezug** (seit 0.19, Format 2): `fick/<id>/bezug/<andere-id>` mit `{art: "paar"|"partner"|"stamm"|"sonst", text?}`,
Lösen mit `deleted: true`. Beide Einträge müssen bekannt sein, ein Bezug auf sich selbst wird abgelehnt. HA trägt jede
angenommene Änderung auch auf der Gegenseite ein (`fick/<andere-id>/bezug/<id>`, gleiche Zeit) und gibt sie an das
Skript weiter. `/v1/fickliste` liefert je Eintrag `bezug: [{id, art, text, name}]`. Seit 0.19.1 (Fähigkeit `nur_bezug_v1`) außerdem
`nur_bezug: true`, wenn der Eintrag keinen Status und kein Treffen hat und nur Ziel eines Bezugs ist (Paarkonto, Partner …):
JOY+ zeigt ihn nur unter dem Bezug, nicht als eigenen Eintrag. Home Assistant legt für ihn kein eigenes Gerät an. Einen Status je Konto gibt es nicht
mehr: Dieselbe Person hat genau einen Status (`fick/<id>/status`).

**Format 3** (seit 0.20, Fähigkeit `f3_v1`, [FORMAT3.md](FORMAT3.md)): Einheiten `f3/<sammlung>/<id>[/<element>]`
für `ich`, `person`, `konto`, `eintrag`, `treffen`, `bezug`. Sie liegen in einem gemeinsamen Bereich für alle eigenen
Personen (gleich, welche `person_id` die Anfrage nennt) und kommen bei `GET /v1/sync` mit `prefix=f3/` für jede eigene
Person mit. Ein Datensatz entsteht mit `f3/<sammlung>/<id>` = `true` und wird mit einer Löschmarke darauf gelöscht;
ältere Änderungen seiner Elemente lehnt HA danach ab. Jedes Element hat seinen eigenen `ts`. `GET /v1/f3` liefert den
ganzen Bestand als Datensätze mit `_ts`/`_by` je Element und `seq` (danach weiter über `/v1/sync`). Das Userscript
bekommt `f3/` bei seinem Abgleich ebenfalls; seit 0.21 schickt es `prefixes: ["f3/"]` und bekommt dann nur diese.
Die Fickliste im Format 2 (`fick/…`, Webhook ohne `kind`, `pic`, `vidpart`) nimmt HA von Skripten seit 0.21 nicht
mehr an (HTTP 410); JOY+ liest sie noch, bis es auf Format 3 umgestellt ist.
Seit 0.22 gehört auch `party` (Event-Historie, nur von HA geschrieben) zu Format 3; `f3/party/…` kommt bei `prefix=f3/` mit.

**Hintergrundscans und Moppel-Gedächtnis** (seit 0.24, Fähigkeit `scans_v1`). Neue Format-3-Einheiten
`f3/ich/<i>/scan/<pf>` (letzter Scan je eigener Person und Plattform: `{beginn, ende?, von?, stat?}`, `stat` ab 0.24.1), `f3/konto/<k>/fig`
(Größe/Gewicht als Tatsache mit Abrufzeit) und `f3/ich/<i>/moppel/<k>` (Einstufung je eigener Person). Ein Exemplar
startet den Hintergrundscan erst `Intervall` nach dem jüngsten `ende`; ein `beginn` ohne `ende`, höchstens 30 Minuten
alt, heißt: läuft woanders (Einzelheiten in `FORMAT3.md`). Die Einstellungen je Plattform stehen in den globalen
Regeln (`scans.<pf>.intervall` 6/12/24/0 Stunden, `scans.<pf>.sichtbar`).

**Webhook-Adresse des Userscripts** (seit 0.22.2, Fähigkeit `skript_adresse_v1`). `GET /v1/skript_adresse` →
`{adressen: [{person_id, person_label, konten, adresse}]}` für alle eigenen Personen, mit `?person_id=…` oder
`?account=…` nur die eine (`{person_id, person_label, konten, adresse}`; unbekannt → 422). `adresse` hat die Form, die
die Einstellungen des Skripts erwarten: `https://…/api/webhook/<id>#<Schlüssel>`, Basis wie in der Konfiguration
(extern bevorzugt). Jede Person hat ihre eigene Adresse. Nur für gekoppelte Geräte (sonst 401), `Cache-Control: no-store`.

**Medien aus JOY+.** `POST /v1/sync/announce` mit `{person_id|account, items: [{unit: "fick/<id>/media/<sha256>", ts,
bytes, sha256, mime}]}` → je Eintrag `have: "same"` oder `have: "older", send: true, upload: "<adresse>"`. Hochladen mit
`PUT <adresse>` (Rohdaten im Body, Bild bis 8 MB, Video bis 4 GB); HA prüft den SHA-256. Die Bilder erscheinen in HA und
in `/v1/fickliste` (`media`), nicht im Userscript.
Entfernen (`media_delete_v1`, seit 0.18.4): `{unit: "fick/<id>/media/<sha256>", ts, deleted: true}` über `sync_v1`.
Das geht nur bei Medien, die JOY+ hochgeladen hat (in `media` ohne `origin`). HA löscht dann Eintrag und Datei. Ein Bild
aus der Fickliste des Skripts lehnt HA ab (`error: "Bild aus dem Skript: dort entfernen"`), unbekannte mit
`"Medium unbekannt"`.

**Gerät.** `by` bei Änderungen aus JOY+ ist `joyplus <version> <gerät>`. Seit 0.18.4 frischt der Kopf
`User-Agent: JOYplus/<version> (<hersteller> <modell>)` Version und Gerät bei jeder Anfrage auf; ohne ihn gilt der Stand
der Kopplung.

**Userscript (0.8.39).** Gleicht alle 5 Minuten und 3 s nach jeder eigenen Änderung ab. Es merkt sich je Einheit einen
Fingerabdruck und den Zeitpunkt der letzten Änderung und schickt nur Geändertes. Beim ersten Abgleich gelten seine
Einstellungen als alt (`ts` 1): Was HA schon hat, bleibt. Einträge der Ignorierliste haben ihren eigenen Zeitpunkt.
Antwortet HA nicht auf `sync` (vor 0.17.0), schickt es die Einstellungen wie bisher als Ganzes.
