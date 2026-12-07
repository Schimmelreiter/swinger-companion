// node --test userscripts/tests: Medien der Fickliste (SC.M, 0.13) – Fingerabdrücke wie Home Assistant, Vorschau, Import
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, openPage, wait } from './harness.mjs';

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
