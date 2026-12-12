// node --test userscripts/tests: gemeinsamer Aufbau (0.17) – Ring (ein- und zweifarbig), Pillenstapel je Ecke, Geschlechtswort
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const HTML = '<html><head><meta charset="utf-8"></head><body><div id="k" style="width:200px"><div id="bild" style="width:160px;height:160px"><img></div>' +
  '<div id="text">Frau · 56 Jahre · Köln</div></div><div id="z"><div id="av" style="width:48px;height:48px;border-radius:50%;overflow:hidden"><img></div></div></body></html>';

test('Karte: Stapel unten links und rechts getrennt, Ring einfarbig und zweifarbig, Geschlechtswort ersetzt und zurück', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', html: HTML, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__SC))) await wait(100);
  const r = await page.evaluate(() => {
    const K = window.__SC.Karte, bild = document.getElementById('bild'), av = document.getElementById('av'), text = document.getElementById('text');
    K.stapel(bild, [K.fickPille('done')], { ecke: 'ul', klasse: 'sc-st-fick', z: 2 });
    K.stapel(bild, [K.pille('Qualle', '#00c853')], { ecke: 'ur', klasse: 'sc-st-moppel', z: 2 });
    K.stapel(bild, [K.fickPille('want')], { ecke: 'ul', klasse: 'sc-st-fick', z: 2 });   // ersetzt, kein zweiter Stapel
    const st = [...bild.querySelectorAll(':scope > .sc-stapel')].map((b) => [b.dataset.scStapel, b.style.left ? 'l' : 'r', b.style.bottom ? 'u' : 'o', b.style.zIndex, b.textContent]);
    K.ring(av, '#ef6c00');
    const ein = [av.style.outline, av.style.outlineOffset];
    K.ring(av, '#ef6c00', { weiss: true });
    const zwei = [av.style.outline, !!av.parentElement.querySelector('.sc-ring2'), /conic-gradient/.test(av.parentElement.querySelector('.sc-ring2').style.background)];
    K.ring(av, null);
    const weg = [av.style.outline, !!av.parentElement.querySelector('.sc-ring2')];
    K.wortErsetzen(text, 'Oma');
    const mit = text.textContent;
    K.wortErsetzen(text, '');
    return { st, ein, zwei, weg, mit, ohne: text.textContent };
  });
  assert.deepEqual(r.st, [['sc-st-fick', 'l', 'u', '2', 'Will ich'], ['sc-st-moppel', 'r', 'u', '2', 'Qualle']]);
  assert.match(r.ein[0], /solid 3px|3px solid/);
  assert.equal(r.ein[1], '1px');
  assert.deepEqual(r.zwei, ['', true, true]);
  assert.deepEqual(r.weg, ['', false]);
  assert.equal(r.mit, 'Oma · 56 Jahre · Köln');
  assert.equal(r.ohne, 'Frau · 56 Jahre · Köln');
  await ctx.close();
});

test('Aufbau aus einer Beschreibung (Kern): Rahmen, Abstand, Alter im Text, Wort, Stapel; ohne Farbe alles zurück', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', html: HTML, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__SC))) await wait(100);
  const r = await page.evaluate(() => {
    const K = window.__SC.Karte, k = document.getElementById('k'), bild = document.getElementById('bild'), text = document.getElementById('text');
    const d = (farb) => ({ sig: k, farb, w: { moppel: 3, fick: 'want' }, rahmen: { host: k, radius: '12px' }, abstand: text,
      alterText: { host: text, titel: 'Oma' }, wort: { host: text, wort: farb ? 'Oma' : '' },
      stapel: [{ host: bild, ecke: 'ul', klasse: 'sc-st-fick', inhalt: ['fick'] }, { host: bild, ecke: 'ur', klasse: 'sc-st-moppel', inhalt: ['moppel'] }] });
    const erst = K.aufbau(d(K.farbenVon({ stage: 3, white: '', rot: false })));
    const nochmal = K.aufbau(d(K.farbenVon({ stage: 3, white: '', rot: false })));
    const an = { rahmen: !!k.querySelector(':scope > .sc-rahmen'), pl: text.style.paddingLeft, alter: !!text.querySelector('.sc-alter-txt'), text: text.textContent.replace(/\s+/g, ' ').trim(),
      fick: bild.querySelector('.sc-st-fick').textContent, moppel: bild.querySelector('.sc-st-moppel').textContent };
    K.aufbau(d(null));
    const aus = { rahmen: !!k.querySelector(':scope > .sc-rahmen'), pl: text.style.paddingLeft, alter: !!text.querySelector('.sc-alter-txt'), text: text.textContent.replace(/\s+/g, ' ').trim() };
    const weissOhneStufe = K.farbenVon({ stage: 0, white: 'Freund' }, { immerWeiss: true });
    return { erst, nochmal, an, aus, weiss: weissOhneStufe && weissOhneStufe.rahmen, nichts: K.farbenVon({ stage: 2, sichtbar: false }) };
  });
  await ctx.close();
  assert.equal(r.erst, true); assert.equal(r.nochmal, false, 'gleicher Stand → nichts neu zeichnen');
  assert.deepEqual(r.an, { rahmen: true, pl: '9px', alter: true, text: 'Oma · 56 Jahre · Köln', fick: 'Will ich', moppel: 'XXL' });   // Werksbezeichnung der Stufe 3
  assert.deepEqual(r.aus, { rahmen: false, pl: '', alter: false, text: 'Frau · 56 Jahre · Köln' });
  assert.equal(r.weiss, '#ffffff'); assert.equal(r.nichts, null);
});
