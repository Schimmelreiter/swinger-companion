// node --test userscripts/tests: Medien der Fickliste (SC.M, 0.13) – Fingerabdrücke wie Home Assistant, Vorschau, Import
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, openPage, wait } from './harness.mjs';
const waitFor = async (pg, expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await pg.evaluate(expr)) return true; await wait(100); } return false; };

const FIX = JSON.parse(readFileSync(new URL('./fixtures/f3.json', import.meta.url), 'utf8'));
const PY = '/home/claude/.venv-sc/bin/python';
let browser, page, ctx;
before(async () => {
  browser = await launch();
  ({ page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_f3_units: FIX.units, sc_f3_v: 1 }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });

test('Bild aufnehmen: SHA-256, Pixel, Differenzhash wie Home Assistant (≤ 6 Bit), Vorschau, lokal, zum Hochladen vorgemerkt', async () => {
  const r = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 48;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 64, 48); gr.addColorStop(0, '#102030'); gr.addColorStop(1, '#f0c080');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 48); g.fillStyle = '#fff'; g.fillRect(20, 10, 12, 20);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const info = await window.__SC.M.aufnehmen(blob);
    const buf = new Uint8Array(await blob.arrayBuffer()); let bin = ''; for (const b of buf) bin += String.fromCharCode(b);
    const lokal = await window.__SC.M.lokal(info.sha);
    return { info, png: btoa(bin), thumb: (await window.__SC.M.vorschauUrl(info.sha)).slice(0, 23), lokal: !!(lokal && lokal.blob), up: window.__SC.gm('sc_m_up', []) };
  });
  assert.match(r.info.sha, /^[0-9a-f]{64}$/); assert.equal(r.info.px, 64 * 48);
  assert.equal(r.thumb, 'data:image/jpeg;base64,'); assert.ok(r.lokal); assert.deepEqual(r.up, [r.info.sha]);
  const dir = mkdtempSync(join(tmpdir(), 'scm-')); const f = join(dir, 'b.png');
  writeFileSync(f, Buffer.from(r.png, 'base64'));
  const py = execFileSync(PY, ['-c', `import hashlib,sys\nsys.path.insert(0,'custom_components/swinger_companion')\nfrom PIL import Image, ImageOps\nim=ImageOps.exif_transpose(Image.open('${f}'))\ng=list(im.convert('L').resize((9,8)).getdata())\nb=0\nfor r in range(8):\n  for c in range(8): b=(b<<1)|(g[r*9+c]>g[r*9+c+1])\nprint(f'{b:016x}', hashlib.sha256(open('${f}','rb').read()).hexdigest())`], { cwd: new URL('../..', import.meta.url).pathname }).toString().trim().split(' ');
  assert.equal(py[1], r.info.sha);
  const dist = [...(BigInt('0x' + py[0]) ^ BigInt('0x' + r.info.dhash)).toString(2)].filter((x) => x === '1').length;
  assert.ok(dist <= 6, `Differenzhash weicht ${dist} Bit ab`);
});

test('Import einer Datei: jüngere Einheiten übernommen und für HA vorgemerkt, ältere bleiben', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3;
    const n = F.empfangen([{ unit: 'f3/person/p:x/kommentar', ts: 99, value: 'aus Datei' }, { unit: 'f3/eintrag/i:anna/p:x/status', ts: 1, value: 'no' }], { senden: true });
    return { n, k: F.view().person['p:x'].kommentar, st: F.eintrag('i:anna', 'p:x').status, offen: F.ausstehend().map((x) => x.unit) };
  });
  assert.equal(r.n, 1); assert.equal(r.k, 'aus Datei'); assert.equal(r.st, 'done');
  assert.ok(r.offen.includes('f3/person/p:x/kommentar'));
});

test('Gastgeber: ohne __scHost gilt alles wie im Userscript', async () => {
  const r = await page.evaluate(() => [window.__SC.hostErlaubt('massenScans'), window.__SC.einstellungenLink('xhamster', 'xHamster+-Einstellungen')]);
  assert.equal(r[0], true); assert.deepEqual(r[1], { label: 'xHamster+-Einstellungen', oeffnen: null });
});

test('Gastgeber JOY+: Massen-Scans aus, eigene Einstellungs-Links', async () => {
  const b2 = await openPage(browser, { url: 'https://xhamster.com/', gm: {}, init: "window.__scHost = { name: 'JOY+', massenScans: false, einstellungen: { joyclub: { label: 'JOY+-Einstellungen', oeffnen() { window.__auf = 1; } } } }; window.__scTest = (SC) => { window.__SC = SC; };" });
  for (let i = 0; i < 50 && !(await b2.page.evaluate(() => !!window.__SC)); i++) await wait(100);
  const r = await b2.page.evaluate(() => { const e = window.__SC.einstellungenLink('joyclub', 'JOYclub+-Einstellungen'); e.oeffnen(); return [window.__SC.hostErlaubt('massenScans'), e.label, window.__auf, window.__SC.einstellungenLink('poppen', 'poppen+-Einstellungen').label]; });
  assert.deepEqual(r, [false, 'JOY+-Einstellungen', 1, 'poppen+-Einstellungen']);
  // 0.14.2: Schnittstelle für die App (Scans starten, Stand, Hauptschalter je Exemplar)
  const api = await b2.page.evaluate(async () => {
    const a = window.__scApi;
    if (!a) return null;
    const start = await a.scanStarten('joyclub');
    return { version: a.version, start, stand: typeof a.scanStand('xhamster').stand, aus: a.opaSchutz(false), an: a.opaSchutz(true) };
  });
  assert.deepEqual(api, { version: 1, start: { fehler: 'Plattform nicht geöffnet oder nicht angemeldet' }, stand: 'string', aus: false, an: true });
  await b2.ctx.close();
});

test('Archivkopie: ohne Skripte und eigene Knöpfe, mit Basisadresse und Hinweis; Bilder ohne Datei behalten ihre Adresse', async () => {
  const r = await page.evaluate(async () => {
    const html = `<html><head><title>T</title><script>alert(1)</script><link rel="stylesheet" href="/s.css"></head><body onload="x()">
      <div id="sc-fl-host">X</div><div class="a jaf-fl-wrap">J</div><div class="pattern-box">bleibt</div>
      <a href="/profile/1.html">P</a><picture><source srcset="/b1.webp 1x, /b2.webp 2x"><img src="/k.jpg" loading="lazy"></picture><p>Hallo</p></body></html>`;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sha = await window.__SC.FL.seitenKopie(doc, 'https://xhamster.com/users/anna', 'Anna');
    const l = await window.__SC.M.lokal(sha);
    return { sha, type: l.type, text: await l.blob.text() };
  });
  assert.match(r.sha, /^[0-9a-f]{64}$/); assert.equal(r.type, 'text/html');
  assert.doesNotMatch(r.text, /<script|alert\(|onload=|sc-fl-host|jaf-fl-wrap/);
  assert.match(r.text, /<base href="https:\/\/xhamster\.com\/users\/anna" target="_blank">/);
  assert.match(r.text, /Archivkopie von Anna/); assert.match(r.text, /pattern-box/);
  assert.match(r.text, /href="https:\/\/xhamster\.com\/profile\/1\.html"/);
  assert.match(r.text, /<img src="https:\/\/xhamster\.com\/b2\.webp">/, 'größtes Bild aus srcset, ohne <source>');
  assert.match(r.text, /href="https:\/\/xhamster\.com\/s\.css"/, 'Stylesheet nicht ladbar: absolute Adresse');
});

test('Archivstand nur bei Änderung; flüchtige Felder (warum, Bild) zählen nicht', async () => {
  const r = await page.evaluate(() => {
    const FL = window.__SC.FL, F = window.__SC.F3;
    const kid = 'xhamster:20';
    const a = FL.standAblegen('xhamster', kid, { nick: 'Xsolo', warum: 'Profilaufruf', ort: 'Aachen', daten: { about: 'eins' } });
    F.aendern(a, 'Test');
    const b = FL.standAblegen('xhamster', kid, { nick: 'Xsolo', warum: 'Lebendprüfung', ort: 'Aachen', bildUrl: 'https://xhamster.com/x.jpg', daten: { about: 'eins' } });
    const c = FL.standAblegen('xhamster', kid, { nick: 'Xsolo', warum: 'Lebendprüfung', ort: 'Aachen', daten: { about: 'zwei' } });
    return { a: a.map((x) => x.unit.replace(/\d+$/, 'T')), av: a[0].value, b: b.length, c: c.length };
  });
  assert.deepEqual(r.a, ['f3/konto/xhamster:20/stand/T']);
  assert.equal(r.av.warum, 'Profilaufruf'); assert.equal(r.av.bildUrl, undefined);
  assert.equal(r.b, 0); assert.equal(r.c, 1);
});

test('Profil-Links: aktuelle Plattform als Hauptlink, dann JOYclub, poppen, eroNity, xHamster; erst eigene, dann verknüpfte', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3, FL = window.__SC.FL;
    F.aendern([
      { unit: 'f3/konto/poppen:55', value: true }, { unit: 'f3/konto/poppen:55/nick', value: 'Xpop' }, { unit: 'f3/konto/poppen:55/person/p:x', value: true },
      { unit: 'f3/konto/eronity:xero', value: true }, { unit: 'f3/konto/eronity:xero/nick', value: 'Xero' }, { unit: 'f3/konto/eronity:xero/person/p:x', value: true },
      { unit: 'f3/konto/xhamster:77', value: true }, { unit: 'f3/konto/xhamster:77/nick', value: 'Ysolo' }, { unit: 'f3/konto/xhamster:77/person/p:y', value: true },
      { unit: 'f3/konto/sdc:u:abc', value: true }, { unit: 'f3/konto/sdc:u:abc/url', value: 'https://www.sdc.com/profile/abc' }, { unit: 'f3/konto/sdc:u:abc/person/p:y', value: true },
    ], 'Test');
    const ids = (l) => ({ haupt: l.haupt && l.haupt.id, eigene: l.eigene.map((k) => k.id), verkn: l.verknuepft.map((k) => k.id) });
    return { poppen: ids(FL.profilLinks('p:x', 'poppen')), xh: ids(FL.profilLinks('p:x', 'xhamster')),
      url: [FL.kontoUrl(F.view().konto['poppen:55']), FL.kontoUrl(F.view().konto['eronity:xero']), FL.kontoUrl(F.view().konto['joyclub:10'])] };
  });
  // joyclub:10 ist ein Paarkonto (p:x und p:y): verknüpft, nicht „selbe Person“
  assert.deepEqual(r.poppen, { haupt: 'poppen:55', eigene: ['eronity:xero', 'xhamster:20'], verkn: ['joyclub:10', 'xhamster:77', 'sdc:u:abc'] });
  assert.equal(r.xh.haupt, 'xhamster:20');
  assert.deepEqual(r.xh.eigene, ['poppen:55', 'eronity:xero']);
  assert.deepEqual(r.url, ['https://www.poppen.de/p/Xpop', 'https://www.eronity.com/profil.php?n=Xero', 'https://www.joyclub.de/profile/10.html']);
});

test('Fickliste in der Seite: alle Status an, Schalter blenden einzeln aus, Stift öffnet den Eintrag, Schließen stellt die Seite wieder her', async () => {
  const r = await page.evaluate(async () => {
    const FL = window.__SC.FL;
    const main = document.querySelector('main'); main.append(Object.assign(document.createElement('p'), { id: 'orig', textContent: 'Seite' }));
    window.__SC.gs('sc_fl_ich', 'i:anna');
    const zu = FL.liste('xhamster');
    const sr = document.querySelector('#sc-fl-liste').shadowRoot;
    const zeilen = () => [...sr.querySelectorAll('.zeile .name span')].map((x) => x.textContent);
    const namen = { x: window.__SC.F3.anzeigename('i:anna', 'p:x'), y: window.__SC.F3.anzeigename('i:anna', 'p:y') };
    const a = { namen, zeilen: zeilen(), chips: [...sr.querySelectorAll('.chips button')].map((b) => [b.textContent.trim(), b.classList.contains('an')]), versteckt: document.getElementById('orig').style.display, hash: location.hash };
    [...sr.querySelectorAll('.chips button')].find((b) => /Gefickt/.test(b.textContent)).click();
    const b = { zeilen: zeilen() };
    [...sr.querySelectorAll('.chips button')].find((b2) => /Gefickt/.test(b2.textContent)).click();
    const links = [...sr.querySelectorAll('.zeile')].map((z) => [z.querySelector('.name span').textContent, [...z.querySelectorAll('.links [title]')].map((x) => x.getAttribute('title'))]);
    sr.querySelector('.stift').click();
    const dialog = !!document.querySelector('#sc-fl-host') && !!document.querySelector('#sc-fl-host').shadowRoot.querySelector('.ov');
    document.querySelector('#sc-fl-host').shadowRoot.querySelector('.ov').remove();
    zu();
    return { a, b, links, dialog, nachher: document.getElementById('orig').style.display, weg: !document.querySelector('#sc-fl-liste') };
  });
  assert.deepEqual(r.a.zeilen.sort(), [r.a.namen.x, r.a.namen.y].sort());
  assert.ok(r.a.chips.every(([, an]) => an), 'alle Schalter an');
  assert.equal(r.a.versteckt, 'none'); assert.equal(r.a.hash, '#sc-fickliste');
  assert.deepEqual(r.b.zeilen, [r.a.namen.y], 'Gefickt (p:x) ausgeblendet, „Will ich“ (p:y) bleibt');
  const x = r.links.find(([n]) => n === r.a.namen.x)[1];
  // Hauptlink xHamster (Xsolo, Bild/Name), danach eigene: poppen, eroNity; dann verknüpft: Paarkonto JOYclub, p:y xHamster, SDC
  assert.deepEqual(x.map((t) => t.replace(/ \(.*/, '')), ['Xpop', 'Xero', 'PaarXY', 'Ysolo', 'SDC']);
  assert.ok(r.dialog); assert.equal(r.nachher, ''); assert.ok(r.weg);
});

test('Schreibweise: ein Profilbesuch ersetzt einen Nick in gemischter Schreibweise nicht durch die kleingeschriebene', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3, FL = window.__SC.FL;
    F.aendern([{ unit: 'f3/konto/eronity:xsolo', value: true }, { unit: 'f3/konto/eronity:xsolo/nick', value: 'XSolo' }, { unit: 'f3/konto/eronity:xsolo/person/p:x', value: true },
      { unit: 'f3/konto/eronity:ysolo', value: true }, { unit: 'f3/konto/eronity:ysolo/nick', value: 'ysolo' }, { unit: 'f3/konto/eronity:ysolo/person/p:y', value: true }], 'Test');
    FL.plattform('eronity', { name: 'eroNity', aktiv: () => false, profil: () => window.__p, ich: () => null });
    window.__p = { uid: 'xsolo', nick: 'xsolo' }; FL.profilBesucht('eronity');
    window.__p = { uid: 'ysolo', nick: 'YSolo' }; FL.profilBesucht('eronity');
    const V = F.view();
    return [V.konto['eronity:xsolo'].nick, V.konto['eronity:ysolo'].nick];
  });
  assert.deepEqual(r, ['XSolo', 'YSolo'], 'Schreibweise bleibt; Kleinschreibung wird korrigiert');
});

test('Event-Historie: Einheiten werden angenommen; Party wählen und Vorschlag für leere Treffen', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3, FL = window.__SC.FL;
    const iso = (h) => new Date(Date.now() + h * 3600000).toISOString();
    const n = F.empfangen([
      { unit: 'f3/party/joyclub:111', ts: 1, value: true }, { unit: 'f3/party/joyclub:111/name', ts: 1, value: 'BIG LOVER' },
      { unit: 'f3/party/joyclub:111/club', ts: 1, value: 'Club A' }, { unit: 'f3/party/joyclub:111/start', ts: 1, value: iso(-20) },
      { unit: 'f3/party/joyclub:111/ende', ts: 1, value: iso(-14) }, { unit: 'f3/party/joyclub:111/link', ts: 1, value: 'https://www.joyclub.de/event/111.html' },
      { unit: 'f3/party/joyclub:111/konto/joyclub:1', ts: 1, value: 'registered' },
      { unit: 'f3/party/joyclub:111/gaeste', ts: 1, value: [{ n: 'Anna', t: 'Frau', a: [40], l: 'https://www.joyclub.de/profile/1.anna.html' }] },
      { unit: 'f3/party/poppen:7', ts: 1, value: true }, { unit: 'f3/party/poppen:7/name', ts: 1, value: 'Alt' },
      { unit: 'f3/party/poppen:7/start', ts: 1, value: iso(-24 * 10) }, { unit: 'f3/party/poppen:7/konto/poppen:9', ts: 1, value: 'bookmarked' },
      { unit: 'f3/party/joyclub:999', ts: 1, value: true }, { unit: 'f3/party/joyclub:999/name', ts: 1, value: 'Zukunft' }, { unit: 'f3/party/joyclub:999/start', ts: 1, value: iso(48) },
    ]);
    const v = F.view().party['joyclub:111'];
    return { n, konten: v.konten, gaeste: v.gaeste.length, hist: FL.historie().map((x) => x.wo), such: FL.historie('club a').map((x) => x.wo),
      vor: FL.partyVorschlag('i:anna'), link: FL.historie()[0].link };
  });
  assert.equal(r.n, 15);
  assert.deepEqual(r.konten, { 'joyclub:1': 'registered' }); assert.equal(r.gaeste, 1);
  assert.deepEqual(r.hist, ['BIG LOVER', 'Alt'], 'nur begonnene, jüngste zuerst');
  assert.deepEqual(r.such, ['BIG LOVER']);
  assert.equal(r.vor.wo, 'BIG LOVER', 'Ende vor 14 h → Vorschlag'); assert.equal(r.vor.club, 'Club A');
  assert.equal(r.link, 'https://www.joyclub.de/event/111.html');
});

test('Event-Historie: kein Vorschlag aus Partys fremder Konten oder älter als zwei Tage', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3, FL = window.__SC.FL;
    F.empfangen([{ unit: 'f3/party/joyclub:111/konto/joyclub:1', ts: 5, deleted: true }, { unit: 'f3/party/joyclub:111/konto/joyclub:5', ts: 5, value: 'registered' }]);
    return FL.partyVorschlag('i:anna');
  });
  assert.equal(r, null);
});

test('xHamster mobil: Seitenleiste bekommt „Fickliste“ und „xHamster+-Einstellungen“ hinter „Edit profile“', async () => {
  const html = '<html><head></head><body><div class="sidebar-d2dcf"><nav class="root-62b54"><div class="block-3f91c">'
    + '<a class="link-0322f" href="https://xhamster.com/my/profile"><i></i><span>My Profile</span></a>'
    + '<a class="link-0322f" href="https://xhamster.com/my/edit/profile"><i></i><span>Edit profile</span></a>'
    + '<a class="link-0322f" href="https://xhamster.com/logout"><i></i><span>Log out</span></a></div></nav></div></body></html>';
  const { page: p, ctx } = await openPage(browser, { url: 'https://xhamster.com/', html });
  assert.ok(await waitFor(p, () => document.querySelectorAll('.xhsc-side').length === 2), 'zwei Einträge');
  const t = await p.evaluate(() => [...document.querySelectorAll('.block-3f91c > a')].map((a) => a.textContent.trim()));
  assert.deepEqual(t, ['My Profile', 'Edit profile', 'Fickliste', 'xHamster+-Einstellungen', 'Log out']);
  await ctx.close();
});

test('Vorschauen: Videos und zu große Daten bleiben nicht im Tampermonkey-Speicher (0.14.18)', async () => {
  const gross = 'data:image/jpeg;base64,' + 'A'.repeat(90000);
  const b2 = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_m_t_aaa: 'data:image/jpeg;base64,AAAA', sc_m_t_bbb: 'data:video/mp4;base64,AAAA', sc_m_t_ccc: gross, sc_m_vorschau_check: 0 }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  for (let i = 0; i < 50 && !(await b2.page.evaluate(() => !!window.__SC)); i++) await wait(100);
  const r = await b2.page.evaluate(() => { window.__SC.gs('sc_m_vorschau_check', 0); const n = window.__SC.M.vorschauAufraeumen(); return [n, ['aaa', 'bbb', 'ccc'].map((k) => !!window.__SC.gm('sc_m_t_' + k, ''))]; });
  assert.deepEqual(r, [2, [true, false, false]]);
  await b2.ctx.close();
});
