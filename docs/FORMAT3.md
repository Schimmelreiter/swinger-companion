# Fickliste – Datenmodell Format 3

Stand: 07.12.2026 · festgelegt, Umsetzung: Home-Assistant-Integration 0.20, Userscript 0.13. Ersetzt Format 2 in
`FORMAT.md` (Abschnitt `fick`); die übrigen Ablagen (`meta`, `ich`, `tpl`, `arch`) bleiben dort beschrieben.

## 1. Grundsätze

- **Eine Fickliste je eigener Person** (z. B. zwei Menschen eines Haushalts). Personen und Konten sind gemeinsam; Status,
  eigener Name, Notizen, Medienauswahl und Treffen gehören jeweils einer eigenen Person.
- **Person ≠ Konto.** Eine Person hat 0…n Konten, ein Konto gehört 1…n Personen (Paarprofil; auch mehrere Personen
  mit eigenem Status, z. B. bei Sex mit beiden Teilen eines Paars).
- **Getroffen werden Personen, nicht Konten.** Ein Paarkonto zerfällt für jede Person in einen **Kontoanteil**
  (Konto × Person): Treffen, Status und Medienauswahl beziehen sich auf Personen; nur ein Treffen mit beiden nennt beide.
- **Jede Tatsache steht genau einmal.** Kontozugehörigkeit nur am Konto, ein Bezug als ein Datensatz für beide Seiten,
  ein Treffen als ein Datensatz für alle Beteiligten. Keine gespiegelten Kopien, die auseinanderlaufen können.
- **IDs sind stabil und bedeutungslos** (`p:`, `t:`, `i:` + Zufall). Nur Konten tragen eine sprechende ID
  (`<pf>:<Plattform-ID>`), weil die Plattform sie vergibt. Eine Person bekommt nie die ID eines Kontos.
- **Ablageort ist austauschbar.** Jedes Exemplar (Browser, Home Assistant, Datei) hält denselben Datenbestand; abgeglichen
  wird über Änderungseinheiten mit Zeitstempel (Abschnitt 4). Ohne Abgleichsziel ist der Browser das einzige Exemplar.
- **Jedes änderbare Element trägt seinen eigenen Zeitstempel** (Zeit der letzten Änderung, ms) und wer es geändert
  hat. Element = Einheit des Abgleichs (Abschnitt 4): ein Feld, ein Listenelement (Konto ↔ Person, Medium, Markierung
  eines Mediums, Treffen ↔ Person, Medienauswahl je Konto, Verlaufszeile), ein Datensatz selbst. Eigene Felder wie
  `statusAt` gibt es deshalb nicht mehr; beim Lesen liefert jeder Datensatz `_ts` und `_by` je Element.
- **Löschen** = Löschmarke (`deleted: true` mit Zeit), nie physisch, damit andere Exemplare es mitbekommen.

## 2. Sammlungen

### `ich` – eigene Personen (je eine Fickliste)
| Feld | Bedeutung |
|---|---|
| `id` | `i:<zufall>` |
| `name` | Anzeigename (z. B. „eigene Person 1“) |
| `konten[]` | eigene Konten `<pf>:<uid>` (zur Zuordnung: welches Skript/Konto schreibt für wen) |

### `person` – andere Menschen
| Feld | Bedeutung |
|---|---|
| `id` | `p:<zufall>` |
| `typ` | `frau` · `mann` · `divers` · leer |
| `ich` | ist zugleich eine eigene Person (`i:`), z. B. der Partner in der Fickliste der Partnerin |
| `ext` | Angaben ohne Konto: `{ ort, kurz, texte, bild }` (früher externe Person `x:`) |
| `medien[]` | **manuell zugefügte** Bilder/Videos (ohne Konto, früher `local-…`): wie `konto.medien[]`; ohne `personen[]` gilt diese Person |
| (Löschen) | Löschmarke auf dem Datensatz |

Anzeigename: `eintrag.name` der eigenen Person, sonst Nick des ersten eigenen Kontos der Person (nicht eines
Paarkontos), sonst `ext`.

### `konto` – Profile auf Plattformen
| Feld | Bedeutung |
|---|---|
| `id` | `<pf>:<uid>` (`joyclub:<AB>`, `poppen:<uid>`, `xhamster:<id>`, `eronity:<name>`); ohne Plattform-ID `<pf>:u:<sha16(Link)>` |
| `pf`, `uid`, `nick`, `url` | Plattform, Plattform-ID, Nick, Link |
| `typ` | wie die Plattform es nennt (Frau, Mann, Paar, …) |
| `personen[]` | IDs der Personen, denen das Konto gehört (Paarprofil: zwei) |
| `tot` | Profil gelöscht/gesperrt, mit Zeit |
| `thumb` | Vorschaubild (klein, data-URL) |
| `medien[]` | Bilder und Videos: `{ k, art: "bild"·"video", src, vid?, at, sha?, dhash?, px?, personen[]? }` – `sha`/`dhash`/`px`: Fingerabdrücke (siehe „Duplikate“) – `k` stabile Kennung wie bisher; `personen[]`: wer zu sehen ist – Personen- oder eigene IDs (`p:`/`i:`), auch Menschen, denen das Konto nicht gehört (z. B. die Partnerin auf einem Bild im eigenen Profil). Fehlt die Angabe, gelten alle Personen des Kontos (Paarkonto: beide). Leere Liste `[]` = **zeigt niemanden** (Dinge, Sprüche als Bild …) |

### `eintrag` – die Fickliste einer eigenen Person
| Feld | Bedeutung |
|---|---|
| `id` | `<ich-id>/<person-id>` |
| `status` | `want` · `done` · `no` · `never` · leer |
| `name` | eigener Name dieser eigenen Person für diese Person (früher `alias`) |
| `notiz` | Anmerkungen dieser eigenen Person zu dieser Person |
| `medien` | je Konto der Person, welche Bilder/Videos im Eintrag erscheinen: `{ "<konto-id>": "alle" · "person" · "keine" }` |
| `fremdMedien` | Medien aus Konten anderer Personen, auf denen diese Person markiert ist: `true` (Standard) · `false` |
| `verlauf[]` | `{ at, was }` |

Nur Personen mit `status` stehen in der Fickliste. Ein Eintrag ohne Status kann trotzdem Name, Notiz und Medienauswahl
tragen. Ohne Status ist eine Person nur über Konto, Treffen oder Bezug sichtbar.

**Zeigt niemanden** (`personen: []`): Ein solches Medium erscheint in keinem Eintrag, auch nicht bei `alle` und nicht
über `fremdMedien` – nur auf der Profilseite, im Profil-Archiv und in der Markier-Ansicht.

**Medienauswahl:** `person` (Standard) – nur Medien, auf denen diese Person zu sehen ist (`personen[]`, ohne Angabe:
alle Personen des Kontos); `alle` – alle Medien des Kontos; `keine` – keine (das Konto bleibt verknüpft).

**Markierungen sind Tatsachen, keine Vorlieben:** Wer auf einem Medium zu sehen ist, hängt am Medium des Kontos und gilt
für alle eigenen Personen. Welche eigene Person was sieht, ergibt sich daraus über ihre Einträge. Beispiel: Anna und
Bernd haben je Bilder von sich und vom anderen in ihren Profilen. Eigene Person 1 hatte Sex mit Anna, eigene Person 2
mit Bernd. Wird ein Bild aus Annas Konto als „zeigt Bernd“ markiert, verschwindet es aus dem Eintrag „Anna“ von
eigener Person 1 und erscheint im Eintrag „Bernd“ von eigener Person 2 (über `fremdMedien`) – eine Markierung, beide
Listen richtig.

Beispiel: Im Eintrag für Anna erscheinen ihre eigenen Bilder und aus dem Paarkonto zunächst alle (ohne Markierung
gelten beide). Ein Bild, das nur Bernd zeigt, wird auf `[Bernd]` gestellt und verschwindet aus ihrem Eintrag.

**Aus fremden Konten:** Ist die Person auf einem Medium eines anderen Kontos markiert (z. B. auf einem Bild aus
Bernds eigenem Konto), erscheint es ebenfalls in ihrem Eintrag; abschaltbar je Eintrag (`fremdMedien: false`).

**Markieren:** an jedem Medium ein Schalter mit den Personen; vorbelegt mit den Personen des Kontos, ergänzbar um jede
andere Person (auch eine eigene: Bilder im eigenen Profil, auf denen die Partnerin zu sehen ist).

### Medien anzeigen

Gespeichert werden nur Tatsachen (wer ist auf einem Medium zu sehen, am Konto) und die Auswahl je Eintrag. Ausgewertet
wird erst beim Anzeigen, von **einer** Funktion im Kern des Userscripts: `medienFuer(ich, person)`.

0. Ihre manuell zugefügten Medien (`person.medien[]`, ohne Auswahl, außer „zeigt niemanden“).
1. Konten der Person (alle, an denen sie hängt, auch Paarkonten), je Konto nach `eintrag.medien`:
   `person` (Standard) – Medien, deren `personen[]` sie enthält (ohne Angabe: die Personen des Kontos); `alle`; `keine`.
2. Mit `fremdMedien` (Standard an): Medien anderer Konten, auf denen sie ausdrücklich markiert ist.

Ergebnis: zwei Listen – **ihre Medien** (1 + 2) und **Medien verknüpfter Personen** (der Rest aus ihren Konten).

| Ort | Wie |
|---|---|
| Userscript (alle Plattformen) | Eintragung und Galerie zeigen „ihre Medien“; Markieren an jedem Medium (Personen-Schalter) |
| JOY+ | übernimmt die Funktion aus dem Userscript (gleicher Kern) |
| Home Assistant | bekommt beide Listen; die Karte hat den Umschalter **„Auch Bilder von verknüpften Personen“**: blendet die zweite Liste kurzzeitig ein, ändert weder Zuordnungen noch Einstellungen (nicht gespeichert) |

Nicht gefiltert wird: auf der Profilseite selbst, im Profil-Archiv eines Kontos und in der Markier-Ansicht (dort alle
Medien des Kontos, damit jedes zugeordnet werden kann).

### Duplikate

Dasselbe Bild kann in mehreren Konten liegen (z. B. im Paarkonto und in den Einzelkonten) und zusätzlich manuell
zugefügt sein (`person.medien[]`, z. B. das hochaufgelöste Original zur von der Seite komprimierten Fassung). Innerhalb
eines Kontos ist das kein Duplikat – es wird erst eines, wenn ein Eintrag Medien aus mehreren Quellen zusammenstellt.
Deshalb:

- **Gespeichert wird nie zusammengelegt.** Jedes Konto und jede Person behält ihre Medien.
- **Fingerabdrücke** am Medium, gesetzt von dem, der die Datei hat (Home Assistant beim Speichern, das Skript beim
  Laden): `sha` (SHA-256 der Datei), `dhash` (64-Bit-Differenzhash als 16 Hex-Zeichen, nur Bilder), `px` (Pixelzahl).
- **Duplikat** = gleicher `sha`, oder zwei Bilder mit `dhash`-Abstand ≤ 6 Bit, oder Videos mit gleicher `vid`.
- **Beim Anzeigen** (`medienFuer`) werden Duplikate zu einem Bild zusammengefasst: gezeigt wird die beste Kopie – die
  größte (`px`; ein manuell zugefügtes Original schlägt so die komprimierte Fassung), bei gleicher Größe die aus einem
  eigenen Konto der Person, dann die älteste –, mit dem Hinweis „auch in: …“ (Konten bzw. „selbst zugefügt“).
- **Markieren** einer Kopie markiert alle Kopien derselben Gruppe (jede Kopie bekommt ihr eigenes Element, gleicher
  Inhalt), damit alle Konten dieselbe Tatsache tragen.

### `treffen`
| Feld | Bedeutung |
|---|---|
| `id` | `t:<zufall>` |
| `ich` | eigene Person |
| `personen[]` | die Personen, die man tatsächlich getroffen hat (bei einem Paar eine oder beide) |
| `konto` | über welches Konto verabredet (optional, z. B. das Paarkonto) |
| `datum`, `zeit`, `wo`, `club`, `link`, `notiz` | wie bisher |

### `bezug` – Beziehungen zwischen Personen
| Feld | Bedeutung |
|---|---|
| `id` | `b:<p-a>|<p-b>` (IDs sortiert – ein Datensatz für beide Seiten) |
| `art` | `partner` · `stamm` · `sonst` (der frühere Bezug „paar“ entfällt: gemeinsames Konto) |
| `text` | freier Zusatz, bis 60 Zeichen |

### Ergänzungen (Integration 0.21, Userscript 0.13)
| Einheit | Wert |
|---|---|
| `person/<p>/tel` | `[{ nr, art }]` – mehrere Telefonnummern (bis 10), z. B. `art` „privat“, „WhatsApp“ |
| `person/<p>/anschrift` | `{ strasse, plz, ort, land }` |
| `person/<p>/kommentar` | gemeinsamer Kommentar zur Person (die Anmerkung im Eintrag bleibt je eigener Person) |
| `konto/<k>/stand/<ts>` | **Profil-Archiv:** `{ nick, typ, ort, alter, warum, stufe, bild, seite, daten }`, höchstens 32 KB; `bild`/`seite` = SHA-256 einer Datei (Profilbild, gespeicherte Seite); ein neuer Stand nur, wenn sich die Angaben geändert haben (`warum`: Profilaufruf oder Lebendprüfung). `seite` ist eine Archivkopie (`text/html`, ohne Skripte, Stylesheets eingebettet), ihre Bilder stehen als `sc-medium:<sha>` darin und sind eigene Dateien |

Konten ohne Plattform-ID: Telefon `tel:<Ziffern>`, sonst `<pf>:u:<sha16(Link)>`; besucht man das Profil später auf der
Plattform, zieht das Konto auf `<pf>:<uid>` um (Personen, Medien, Auswahl und Treffen gehen mit).

Die **Profilnotiz** einer Plattform (JOYclub, poppen.de) wird nicht gespeichert, nur auf ihrer Seite angezeigt.

### Dateien (Medien, Archiv)
- Jede Datei ist durch ihren SHA-256 bestimmt. In Home Assistant liegen alle in einem gemeinsamen Ordner
  (`<config>/swinger_companion/_f3/`, Verzeichnis `.storage/swinger_companion.f3media`); `/v1/media/<sha>` liefert sie
  (auch die Bilder der alten Fickliste).
- Webhook des Userscripts: `f3have` (welche fehlen), `f3put` (Stück einer Datei, `off`/`size`, bis 4 MB; HA prüft
  den SHA-256 und berechnet `dhash`/`px`), `f3get` (Stück oder Vorschaubild `w`), `f3vid` (Video aus HLS-Stücken,
  SHA-256 erst am Ende).
- Im Browser: das Original in der IndexedDB der Seite, auf der es gesammelt wurde; eine kleine Vorschau (≈160 px) im
  Tampermonkey-Speicher, damit jede Plattform alle Bilder zeigen kann. Ohne Home Assistant holt „Original laden“ die
  Datei über ein kleines Fenster der Herkunftsseite.

### Sicherung
Tampermonkey-Menü „Fickliste exportieren“: alle Einheiten als Datei (`format: swinger-companion-f3`), wahlweise mit
Passwort (AES-GCM, PBKDF2). „Fickliste importieren“: je Einheit gewinnt der jüngere Stand; übernommene gehen an HA.

### Event-Historie (`party`, ab HA 0.22)
Gemeinsam für alle eigenen Konten, geschrieben von Home Assistant, in der Seite nirgends angezeigt; sie dient zum
Vervollständigen von Treffen („Party wählen …“, Vorschlag bei leeren Treffen: Ende höchstens zwei Tage her).

| Einheit | Wert |
|---|---|
| `party/<pf>:<event-id>` | `true` |
| `party/<id>/name`, `club`, `wo`, `start`, `ende` | Text (Beginn/Ende ISO; Ende unbekannt: Beginn + 8 h) |
| `party/<id>/link` | Link zur Party (`https://…`), bleibt auch nach dem Löschen der Party |
| `party/<id>/konto/<k>` | eigener Stand des Kontos: `registered` \| `waitlist` \| `bookmarked` |
| `party/<id>/gaeste` | Gästeliste `[{ n?, t, a, l?, anon?, b? }]` (Name, Typ, Alter, Link zum Profil, Vorschaubild), höchstens 256 KB |

Ablauf (`partys.py`, alle 10 Minuten): ab 24 h vor Beginn bis zum Ende aus den Terminen der Konten (Push und Pull).
Verschwindet eine Party vor ihrem Ende aus einem vollständigen Stand eines Kontos, fällt dessen Stand weg; steht nach
dem Ende kein Konto mehr darauf, wird die Party gelöscht. Gästeliste: JOYclub fragt Home Assistant selbst ab
(Pull, `GetEventGuestListQuery`, höchstens alle 30 Minuten; ab 0.23 bei einer von GraphQL gesperrten Party über die
Webseite, `guests_scroll_data`), poppen.de schickt das Skript mit den Terminen
(`gaeste`, Teilnehmer der Event-Gruppe). Vor Beginn wird sie ersetzt, zwischen Beginn und Ende nur ergänzt, danach
nicht mehr geändert.

Nachtragen (Dienst `swinger_companion.partys_nachtragen`, ab 0.22.1): je Zeile `Link [Konto] [Datum] [Club]`.
JOYclub-Links liest Home Assistant über den Abruf eines JOYclub-Kontos (Angaben und Gästeliste); der eigene Stand kommt
aus der Gästeliste (Nick eines eigenen Kontos) oder vom angegebenen Konto. Andere Links brauchen ein Datum. Nachgetragene
Partys ohne erkanntes Konto bleiben stehen (gelöscht werden nur gerade beendete Partys ohne Konto).

Seit 0.22.2 nimmt der Dienst auch eine Gesamtliste: eine Kopfzeile `# … | KontoA | KontoB | KontoC` nennt die Konten der
Spalten, jede Zeile `Link Datum [Uhrzeit] | Stand | Stand | Stand` mit `angemeldet`, `warteliste` oder `gemerkt`. Die
Liste entscheidet über den Stand (nicht die Gästeliste); eine Uhrzeit ersetzt 20:00 als Beginn, wenn JOYclub nichts
liefert. Vorhandenes bleibt: nur fehlende Angaben und Konten kommen dazu, die Gästeliste wird ergänzt; ein abweichender
Stand steht als Hinweis im Ergebnis. `probelauf: true` schreibt nichts. Zwischen zwei JOYclub-Abrufen wartet HA 1 s.
Ab 0.22.3 fragt HA eine Party der Reihe nach über die eigenen JOYclub-Konten ab, zuerst über die laut Liste
angemeldeten; scheitert ein Konto (Veranstalter ignoriert es, Altersgrenze, gesperrte Inhalte), versucht es das nächste
(`abgerufen_von` im Ergebnis).
Ab 0.22.4: sperrt GraphQL eine Party für alle Konten (`EventAccessRestrictedByAge`, `OrganiserContentRestricted` –
ein Merkmal der Party, nicht des Kontos oder des FSK-Werts), holt HA Angaben (Event-Seite, iCal) und Gästeliste
(`POST /event/guests_scroll_data`, Karten wie auf der Seite) über die Webseite (`abgerufen_von`: „Web <Konto>“).
Ab 0.22.5 hat jeder Gast mit Profilbild `b`: den SHA-256 eines Vorschaubilds (JPEG, 120 px), das HA einmal vom
Bildserver lädt und in `_f3/` ablegt (`/v1/media/<sha>`) – es bleibt, wenn das Profil gelöscht wird. Dieselbe
Bildadresse wird nur einmal geladen (Speicher `swinger_companion.gastbilder`).

### Scans und Moppel-Gedächtnis (ab HA 0.24, Userscript 0.14)
| Einheit | Wert |
|---|---|
| `ich/<i>/scan/<pf>` | letzter Scan dieser eigenen Person auf der Plattform (Hintergrund oder von Hand): `{ beginn, ende?, von?, stat? }` (ms; `ende` fehlt, solange er läuft; `von` = Exemplar, z. B. „Browser“; ab HA 0.24.1 `stat` = `{ ignoriert, whitelist, vermessen, inaktiv?, abgebrochen? }`: neu ignoriert/blockiert, neu auf der Whitelist, Moppel neu vermessen, Opa-Schutz war inaktiv, Lauf abgebrochen). Jedes Exemplar mit derselben eigenen Person richtet seinen nächsten Scan danach (siehe unten) |
| `konto/<k>/fig` | **Tatsache:** Größe und Gewicht laut Profil, `{ at, p: [{ h, w, wmax?, g? }], kb? }` – `at` Abrufzeit, `p` je Person des Profils (bis 4; `h` cm, `w` kg, `wmax` obere Grenze, wenn das Gewicht nur als Band bekannt ist (Poppen: über die Suchfilter vermessen), `g` Geschlecht), `kb` Körperbau-Angabe der Plattform. Gilt 14 Tage (bis Skript 0.15.1: eine Woche): erst danach ruft ein Scan das Profil wieder auf |
| `ich/<i>/moppel/<k>` | **Bewertung:** Moppel-Einstufung des Kontos durch diese eigene Person: `{ s, bmi?, at }` – `s` 0 (keine) … 3 (höchste Stufe), `bmi` der Einstufung zugrunde gelegt, `at` Zeit der Einstufung |

Tatsachen (`fig`) gehören allen eigenen Personen, Bewertungen (Fickstatus im `eintrag`, Moppel-Einstufung) je eigener
Person. So können mehrere eigene Konten auf derselben Plattform ein Profil verschieden bewerten und teilen trotzdem ein
Gedächtnis. Ein vermessenes Konto wird mit `konto/<k>` (und `pf`, `uid`, `nick`, `url`) angelegt, auch ohne Person.

**Zeitplan:** Ein Exemplar startet den Hintergrundscan einer Plattform frühestens `Intervall` nach dem jüngsten `ende` in
`ich/<i>/scan/<pf>` (eigene oder synchronisierte). Steht dort ein `beginn` ohne `ende`, der höchstens 30 Minuten alt ist,
läuft der Scan woanders: das Exemplar wartet; danach gilt er als abgebrochen.

### Home Assistant: Geräte und Sensoren (ab 0.23)
Die Fickliste-Geräte, ihre Entitäten (Status, Notiz, eigener Name, letztes Treffen) und die Listen-Sensoren lesen Format 3:
der Eintrag gehört zu der eigenen Person `i:…`, deren `konten[]` ein Konto des Eintrags enthalten; ein Gerät je Person mit
Status. Änderungen in Home Assistant werden Format-3-Einheiten (`eintrag/…/status|notiz|name`, neues `treffen`), `by` „HA“.
Bilder kommen aus `_f3/` über signierte Adressen (`/api/swinger_companion/f3m/<entry>/<sha>`). Beim ersten Start ziehen
Geräte und Entitäten der Format-2-Personen auf die Format-3-Person um, wo das über die Konten eindeutig ist (Verlauf bleibt).
„Dateien einlesen“ legt die Dateien zusätzlich als selbst zugefügte Medien der Person ab (`person/<p>/medium/…`).

### Nicht Teil der Fickliste
- Einstellungen, Ignorier-/Whitelist: wie bisher (`cfg/`, `ign/`, `white/`).

## 3. Beispiel

Anna (Fick), Bernd (ihr Stammstecher), AnnaUndBernd (Paarprofil der beiden):

```
person p:s1  (Anna)        person p:g1  (Bernd)
konto joyclub:<S>  personen [p:s1]
konto joyclub:<G>  personen [p:g1]
konto joyclub:<AB> (AnnaUndBernd, typ Paar)  personen [p:s1, p:g1]
bezug b:p:g1|p:s1  art stamm
eintrag i:wild/p:s1  status done  medien { joyclub:<S>: alle, joyclub:<AB>: person }
treffen t:x1  ich i:wild  personen [p:s1]  konto joyclub:<AB>   (nur Anna getroffen, über das Paarkonto)
```

## 4. Abgleich

- Einheit = ein Feld eines Datensatzes: `<sammlung>/<id>/<feld>`; Listen mit Identität als eigene Einheiten
  (`konto/<id>/person/<p-id>`, `treffen/<id>/person/<p-id>`, `konto/<id>/medium/<k>`), Wert oder Löschmarke.
- Jede Einheit trägt `ts` (Zeit der Änderung) und `by` (Exemplar). Der jüngere Stand gewinnt je Einheit.
- Abgleichsziele, austauschbar:
  - **keins** – nur der Browser;
  - **Home Assistant** – `sync_v1` (bestehend, um die neuen Sammlungen erweitert); JOY+ liest und schreibt dort;
  - **Datei** (später) – dieselben Einheiten als Änderungsprotokoll in einer Datei (z. B. Google Drive), für mehrere
    PCs ohne Home Assistant.

## 5. Umzug aus Format 2

Erledigt (07.12.2026): Claude hat die Daten in Home Assistant umsortiert (Fragen je unklarem Fall) und Archiv und
Bilder aus den Browsern übernommen. Seit Userscript 0.13 liest und schreibt kein Skript mehr Format 2, und Home
Assistant nimmt von Skripten keine Fickliste in Format 2 mehr an (HTTP 410). Die alten Daten im Browser bleiben in
0.13 liegen; eine spätere Version löscht sie.
