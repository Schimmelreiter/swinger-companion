// node --test userscripts/tests: Fickliste Format 3 im Skript (SC.F3, 0.13) – gleiche Sicht wie Home Assistant (f3.py)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, openPage, wait } from './harness.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/f3.json', import.meta.url), 'utf8'));

let browser, page, ctx;
before(async () => {
  browser = await launch();
  ({ page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_f3_units: FIX.units, sc_f3_v: 1 }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });

const ordne = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x)));

test('Sicht wie in Home Assistant (f3.view), mit Zeit und Urheber je Element', async () => {
  const v = await page.evaluate(() => window.__SC.F3.view());
  assert.deepEqual(ordne(v), ordne(FIX.view));
  assert.equal(v.person['p:weg'], undefined, 'gelöschter Datensatz fehlt, auch mit späterem Feld');
  assert.equal(v.eintrag['i:anna/p:x']._ts.status, 20);
  assert.deepEqual(v.eintrag['i:anna/p:x'].verlauf.map((x) => x.at), [12, 15]);
});

test('Abfragen: Fickliste je eigener Person, Name, Bezüge, Treffen', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3;
    return {
      anna: F.fickliste('i:anna').map((e) => [e.person, e.status]).sort(),
      bernd: F.fickliste('i:bernd').map((e) => [e.person, e.status]),
      name: F.anzeigename('i:anna', 'p:x'), nameY: F.anzeigename('i:anna', 'p:y'),
      bez: F.bezuegeVon('p:y'), tr: F.treffenVon('i:anna', 'p:x').map((t) => t.datum),
    };
  });
  assert.deepEqual(r.anna, [['p:x', 'done'], ['p:y', 'want']]);
  assert.deepEqual(r.bernd, [['p:x', 'never']]);
  assert.equal(r.name, 'Xsolo', 'Einzelkonto vor Paarkonto');
  assert.equal(r.nameY, 'PaarXY');
  assert.deepEqual(r.bez, [{ id: 'p:x|p:y', art: 'partner', text: '', mit: 'p:x' }]);
  assert.deepEqual(r.tr, ['2026-11-01']);
});

test('Medien: Auswahl je Konto, „zeigt niemanden“, fremde Medien, Duplikate', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3;
    const s = (m) => ({ ihre: m.ihre.map((x) => [x.k, x.auch]).sort(), verkn: m.verknuepft.map((x) => x.k).sort() });
    return { ax: s(F.medienFuer('i:anna', 'p:x')), ay: s(F.medienFuer('i:anna', 'p:y')), bx: s(F.medienFuer('i:bernd', 'p:x')) };
  });
  // p:x: a (getaggt) ist Duplikat von d (größer, Einzelkonto) → d mit „auch in PaarXY“; b ungetaggt → zeigt beide Personen des Paarkontos;
  // c zeigt niemanden; e aus einem fremden Konto zeigt auch p:x
  assert.deepEqual(r.ax, { ihre: [['b', []], ['d', ['PaarXY']], ['e', []]], verkn: [] });
  // p:y: Paarkonto auf „alle“ → auch a (für p:x getaggt), c bleibt verborgen
  assert.deepEqual(r.ay.ihre.map((x) => x[0]), ['a', 'b']);
  // Bernd: fremde Medien aus → e fehlt
  assert.deepEqual(r.bx.ihre.map((x) => x[0]), ['b', 'd']);
});

test('Ändern: jede Einheit mit eigener Zeit, wartet auf den Abgleich; jüngerer Stand gewinnt', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3;
    const ts = F.aendern([{ unit: 'f3/eintrag/i:bernd/p:x/status', value: 'want' }, { unit: 'f3/eintrag/i:bernd/p:x/fremdMedien', deleted: true }], 'Test');
    const nachher = F.view().eintrag['i:bernd/p:x'];
    const offen = F.ausstehend().map((x) => x.unit).sort();
    let fehler = '';
    try { F.aendern([{ unit: 'fick/j:1/status', value: 'want' }]); } catch (e) { fehler = e.message; }
    // älterer Stand aus HA wird ignoriert, jüngerer übernommen und quittiert die eigene Änderung
    const n1 = F.empfangen([{ unit: 'f3/eintrag/i:bernd/p:x/status', ts: 5, value: 'no' }]);
    const n2 = F.empfangen([{ unit: 'f3/eintrag/i:bernd/p:x/status', ts: ts + 10, by: 'JOY+', value: 'no' }]);
    return { st: nachher.status, fm: nachher.fremdMedien, by: nachher._by.status, offen, fehler, n1, n2, jetzt: F.view().eintrag['i:bernd/p:x'].status, offen2: F.ausstehend().map((x) => x.unit) };
  });
  assert.equal(r.st, 'want'); assert.equal(r.fm, undefined); assert.equal(r.by, 'Test');
  assert.deepEqual(r.offen, ['f3/eintrag/i:bernd/p:x/fremdMedien', 'f3/eintrag/i:bernd/p:x/status']);
  assert.match(r.fehler, /unbekannte Einheit/, 'Format 2 wird nicht geschrieben');
  assert.equal(r.n1, 0); assert.equal(r.n2, 1); assert.equal(r.jetzt, 'no');
  assert.deepEqual(r.offen2, ['f3/eintrag/i:bernd/p:x/fremdMedien']);
});

test('Markieren gilt für alle Kopien eines Duplikats', async () => {
  const r = await page.evaluate(() => {
    const F = window.__SC.F3;
    F.markieren({ col: 'konto', id: 'xhamster:20' }, 'd', ['p:x', 'p:y'], 'Test');
    const v = F.view();
    return [v.konto['xhamster:20'].medien[0].personen, v.konto['joyclub:10'].medien.find((m) => m.k === 'a').personen, v.konto['joyclub:10'].medien.find((m) => m.k === 'b').personen];
  });
  assert.deepEqual(r, [['p:x', 'p:y'], ['p:x', 'p:y'], undefined]);
});

test('Angaben einer Person: Paarprofil verseucht kein Einzelprofil, liefert nur die eigene Hälfte', async () => {
  const r = await page.evaluate(() => {
    const A = window.__SC.FL.personAngaben;
    const frau = { id: 'joyclub:1', pf: 'joyclub', personen: ['p:s'], staende: [{ typ: 'Frau', alter: [48] }] };
    const frauOhne = { id: 'joyclub:1', pf: 'joyclub', personen: ['p:s'], staende: [{ typ: 'Frau', alter: [] }] };
    const paar = { id: 'joyclub:2', pf: 'joyclub', personen: ['p:s', 'p:t'], staende: [{ typ: 'Paar', alter: [55, 50], daten: { sed: [{ g: '1', age: 55 }, { g: '2', age: 50 }] } }] };
    const paarFF = { id: 'joyclub:3', pf: 'joyclub', personen: ['p:s', 'p:u'], staende: [{ typ: 'Paar', alter: [40, 50], daten: { sed: [{ g: '2', age: 40 }, { g: '2', age: 50 }] } }] };
    const k = (x) => ({ typ: x.typ, alt: x.alterText });
    return {
      vorn: k(A([paar, frau], 'poppen')), hinten: k(A([frau, paar], 'poppen')),
      popPaar: k(A([{ id: 'poppen:9', pf: 'poppen', personen: ['p:s', 'p:t'], staende: [{ typ: 'Paar', alter: [50] }] }, frauOhne], 'poppen')),
      haelfte: k(A([paar, frauOhne], 'poppen')), gleich: k(A([paarFF, frauOhne], 'poppen')), nurPaar: k(A([paar], 'poppen')),
    };
  });
  assert.equal(r.vorn.typ, 'Frau'); assert.match(r.vorn.alt, /^48\b/);
  assert.deepEqual(r.hinten, r.vorn);
  assert.equal(r.haelfte.typ, 'Frau'); assert.match(r.haelfte.alt, /^50\b/, 'nur ihre Hälfte');
  assert.equal(r.popPaar.alt, '', 'Poppen-Paar mit einem Alter: unklar, wessen');
  assert.equal(r.gleich.alt, '', 'zwei Frauen im Paar: unklar, kein Alter');
  assert.equal(r.nurPaar.typ, ''); assert.equal(r.nurPaar.alt, '');
});
