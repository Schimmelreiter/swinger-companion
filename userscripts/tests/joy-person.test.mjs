// node --test userscripts/tests: JOYclub-Fickliste und Personen-Modell 0.11 (Gruppen = dieselbe Person, Bezug, Durchsicht)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const JOY_HTML = '<html><head></head><body data-session-user-id="9000"><main></main></body></html>';
const HOOK = 'window.__scJoyTest = (x) => { window.__joy = x; };';
const P = (id, nick, status, statusAt) => ({ id, nick, path: `/profile/${id}.${nick}.html`, type: 'Frau', status, statusAt, meets: [], hist: [], created: 1, updated: statusAt });
const GM = {
  jaf_fl: { 101: P('101', 'Frau', 'want', 1000), 102: P('102', 'IhrZweitkonto', 'gef', 3000), 103: P('103', 'IhrFreund', 'nein', 2000) },
  jaf_fl_groups: { g1: { primary: '101', members: { 101: { sync: false }, 102: { sync: true }, 103: { sync: false } } } },
  jaf_durchsicht_011: 1,   // nicht von selbst öffnen
};
async function joy(gm = GM) {
  const o = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, gm, init: HOOK, api: () => null });
  for (let i = 0; i < 80 && !(await o.page.evaluate(() => !!window.__joy)); i++) await wait(100);
  return o;
}

test('Export: ein Status je Person (der jüngste), kein Status je Konto', async () => {
  const { page, ctx } = await joy();
  const ex = await page.evaluate(() => window.__joy.flExportPersons());
  assert.equal(ex.length, 1);
  assert.equal(ex[0].status, 'done');              // 102 „gef“ ist am jüngsten
  assert.equal(ex[0].statusAt, 3000);
  assert.ok(ex[0].profiles.length >= 2);
  for (const pr of ex[0].profiles) { assert.equal(pr.status, undefined); assert.equal(pr.sync, undefined); }
  await ctx.close();
});

test('Durchsicht: ein Profil wird Bezug (eigener Eintrag), der Rest bleibt dieselbe Person mit einem Status', async () => {
  const { page, ctx, store } = await joy();
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const p = page.evaluate(() => window.__joy.flDurchsicht());
  await page.waitForSelector('#jaf-fl-durchsicht select');
  const sels = await page.$$('#jaf-fl-durchsicht select');
  assert.equal(sels.length, 2);
  // Reihenfolge der Mitglieder: 102, 103 → 103 wird „Partner“
  await sels[1].selectOption('bz:partner');
  await page.evaluate(() => [...document.querySelectorAll('#jaf-fl-durchsicht button')].find((b) => b.textContent === 'Übernehmen').click());
  assert.equal(await p, true);
  const G = store.jaf_fl_groups;
  assert.deepEqual(Object.keys(G.g1.members).sort(), ['101', '102']);
  assert.equal(store.jaf_fl['101'].status, 'gef', 'gemeinsamer Status: der jüngste');
  assert.equal(store.jaf_fl['103'].status, 'nein', 'Bezug behält seinen Status');
  const db = store.sc_db_fick || {};
  const a = Object.values(db).find((v) => v.main && v.main.uid === '101'), b = Object.values(db).find((v) => v.main && v.main.uid === '103');
  assert.ok(a && b, 'beide als eigene Einträge in der gemeinsamen Ablage');
  assert.equal(a.bezug.find((x) => x.id === b.id).art, 'partner');
  assert.equal(b.bezug.find((x) => x.id === a.id).art, 'partner');
  assert.ok(!(a.profiles || []).some((pr) => String(pr.url || '').includes('/profile/103.')), '103 nicht mehr unter „Auch als“');
  assert.ok(store.jaf_durchsicht_011);
  await ctx.close();
});

test('Export an Home Assistant: Bezug aus der gemeinsamen Ablage, nicht aus der alten Kopie', async () => {
  const gm = { ...GM, jaf_fl_groups: {}, jaf_fl: { 101: { ...P('101', 'Frau', 'want', 1000), xid: 'j:101', xfer: { bezug: [] } } },
    sc_db_fick: { 'j:101': { id: 'j:101', main: { pf: 'joyclub', uid: '101' }, rev: 2, bezug: [{ id: 'j:7', art: 'stamm', text: '', at: 5 }] } } };
  const { page, ctx } = await joy(gm);
  const ex = await page.evaluate(() => window.__joy.flExportPersons());
  assert.deepEqual(ex[0].bezug.map((b) => [b.id, b.art]), [['j:7', 'stamm']]);
  await ctx.close();
});
