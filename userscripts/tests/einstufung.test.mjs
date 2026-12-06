// node --test userscripts/tests: gemeinsame Einstufung im Kern (SC.Regeln.einstufen)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser, page, ctx;
before(async () => {
  browser = await launch();
  ({ page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });

const E = (x, src, patch) => page.evaluate(([x, src, patch]) => {
  const R = window.__SC.Regeln; const s = R.merge(R.DEFAULTS, patch || {});
  const r = R.einstufen(x, src, s); return { stage: r.stage, over: r.over, ignore: r.ignore, near: r.near, sugar: r.sugar, lim: r.lim };
}, [x, src, patch]);

test('Einzelperson: Stufen und Grenze (Werkswerte 29/48/50)', async () => {
  assert.deepEqual(await E({ gk: 'm', ages: [25] }, 'suche'), { stage: 1, over: false, ignore: false, near: false, sugar: '', lim: [29, 48, 50] });
  assert.equal((await E({ gk: 'm', ages: [40] }, 'suche')).stage, 2);
  const r = await E({ gk: 'm', ages: [49] }, 'suche');
  assert.equal(r.stage, 3); assert.equal(r.near, true); assert.equal(r.over, false);
  const o = await E({ gk: 'm', ages: [55] }, 'suche', { groups: { m: { ignore: true } } });
  assert.equal(o.over, true); assert.equal(o.ignore, true);
  assert.equal((await E({ gk: 'm', ages: [55] }, 'suche')).ignore, false, 'Ignorieren aus');
});

test('99 = offenes Ende, 100 = aus', async () => {
  const p = { groups: { m: { ignore: true, src: { global: [99, 99, 100] } } } };
  const r = await E({ gk: 'm', ages: [104] }, 'suche', p);
  assert.equal(r.stage, 1); assert.equal(r.over, false);
});

test('Paare: einer/beide, Sugar Daddy, getrennte Grenzen, ein Alter (xHamster)', async () => {
  const any = await E({ gk: 'p', ages: [30, 55], g: ['w', 'm'] }, 'suche', { groups: { p: { ignore: true } } });
  assert.equal(any.stage, 3); assert.equal(any.over, true); assert.equal(any.sugar, 'Sugar Daddy');
  const all = await E({ gk: 'p', ages: [30, 55], g: ['w', 'm'] }, 'suche', { groups: { p: { coupleMode: 'all', sugarDaddy: { on: false } } } });
  assert.equal(all.stage, 2); assert.equal(all.over, false); assert.equal(all.sugar, '');   // beide: die niedrigere Stufe (30 → Stufe 2)
  const sep = { groups: { p: { separate: true, srcW: { global: [20, 30, 40] }, srcM: { global: [40, 50, 60] } } } };
  assert.equal((await E({ gk: 'p', ages: [45] }, 'suche', sep)).lim.join(), [29, 48, 50].join(), 'ein Alter ohne einAlter: gemeinsame Grenzen');
  assert.equal((await E({ gk: 'p', ages: [45], einAlter: true }, 'suche', sep)).lim.join(), [20, 30, 40].join(), 'einer darüber: die niedrigere');
  assert.equal((await E({ gk: 'p', ages: [45], einAlter: true }, 'suche', { groups: { p: { ...sep.groups.p, coupleMode: 'all' } } })).lim.join(), [40, 50, 60].join());
});

test('Quellen: getrennte Grenzen je Quelle', async () => {
  const p = { expert: { sharedLimits: false }, groups: { m: { src: { besucher: [20, 30, 40] } } } };
  assert.equal((await E({ gk: 'm', ages: [35] }, 'besucher', p)).stage, 3);
  assert.equal((await E({ gk: 'm', ages: [35] }, 'suche', p)).stage, 2);
});

test('Fickliste ändern: Wiederholung bei gleichzeitigem Schreiben, Verlauf, nichts zu tun', async () => {
  const r = await page.evaluate(async () => {
    const SC = window.__SC; let rev = 1, versuche = 0;
    const eintrag = () => ({ id: 'x:1', status: 'want', rev, history: [] });
    const o = { seite: 'Test', alle: async () => [eintrag()], finden: (l) => l[0], neu: () => null, was: 'Status „Gefickt“',
      anpassen: (v) => { v.status = 'done'; }, schreiben: async (v, expect) => { versuche++; if (versuche === 1) { rev = 2; return { ok: false, conflict: true }; } return { ok: true, v: Object.assign({}, v, { rev: expect + 1 }) }; } };
    const a = await SC.Fick.aendern(o);
    const b = await SC.Fick.aendern(Object.assign({}, o, { anpassen: () => false }));
    let fehler = ''; try { await SC.Fick.aendern(Object.assign({}, o, { schreiben: async () => ({ ok: false }) })); } catch (e) { fehler = e.message; }
    return { versuche, status: a.v.status, rev: a.v.rev, was: a.v.history[0].what, unv: b.unveraendert, fehler };
  });
  assert.deepEqual(r, { versuche: 2, status: 'done', rev: 3, was: 'Status „Gefickt“ (Test)', unv: true, fehler: 'Fickliste: gleichzeitig geändert, bitte noch einmal' });
});

test('Whitelist je Plattform: ohne Zuordnung überall, mit Zuordnung nur dort, Präfixe überall', async () => {
  const r = await page.evaluate(() => {
    const R = window.__SC.Regeln;
    const s = R.merge(R.DEFAULTS, { whitelist: { names: [{ n: 'Alt' }, 'Text', { n: 'NurPop', pf: 'poppen' }], prefixes: ['MOD-'] } });
    return ['xhamster', 'poppen'].map((pf) => ['alt', 'text', 'nurpop', 'MOD-x', 'fremd'].map((n) => R.aufWhitelist(n, pf, s)));
  });
  assert.deepEqual(r, [['Whitelist', 'Whitelist', '', 'Whitelist (Präfix)', ''], ['Whitelist', 'Whitelist', 'Whitelist', 'Whitelist (Präfix)', '']]);
});
