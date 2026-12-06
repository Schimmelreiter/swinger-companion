// node --test userscripts/tests: einmaliges Aufräumen alter Stände (0.9.0)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const URL_XH = 'https://xhamster.com/';
const META = { umzug_poppen_1: { k: 'umzug_poppen_1' }, poppen_gm: { k: 'poppen_gm' }, joyclub_dbk: { k: 'joyclub_dbk' }, termine_file: { k: 'termine_file', name: 'x' } };

test('Marken und belegte Daten gehen, die gemeinsame Ablage verliert nur Umzugsreste', async () => {
  const gm = {
    xh_poprules: { a: 1 }, vaf2_tpl_joy: 1, vaf2_bk_out: [1], sc_umzug_joyclub: 1, vaf2_rpcq_abc: [], jaf_rpcr_x: [],
    jaf_done: ['/profile/1.a.html'], jaf_dbk: 'k',                                   // belegt → weg
    vaf_done: [1], vaf_birth: {}, vaf2_migrated_v1: true,                           // belegt → weg
    vaf2_bk_base: { keep: 1 }, vaf2_mir_meta: { keep: 1 },                          // noch in Gebrauch → bleiben
    sc_db_meta: META,
  };
  const { page, ctx, store, errors } = await openPage(browser, { url: URL_XH, gm });
  await wait(1500);
  for (const k of ['xh_poprules', 'vaf2_tpl_joy', 'vaf2_bk_out', 'sc_umzug_joyclub', 'vaf2_rpcq_abc', 'jaf_rpcr_x', 'jaf_done', 'vaf_done', 'vaf_birth']) assert.equal(store[k], undefined, k);
  for (const k of ['vaf2_bk_base', 'vaf2_mir_meta', 'jaf_dbk']) assert.ok(store[k] !== undefined, k);
  assert.ok(store.sc_aufgeraeumt_090, 'Marke gesetzt');
  assert.deepEqual(Object.keys(store.sc_db_meta).filter((k) => k !== 'schema').sort(), ['termine_file']);
  const menu = await page.evaluate(() => window.__menu || []);
  assert.ok(!menu.some((m) => /Altdaten/.test(m)), 'kein Menüpunkt ohne offene Altdaten');
  assert.deepEqual(errors.filter((e) => !/Failed to load resource|net::ERR_|status of 404/.test(e)), []);
  await ctx.close();
});

test('Daten ohne belegte Übernahme bleiben, mit Menüpunkt zum Sichern', async () => {
  const gm = { vaf_done: [1, 2], vaf_done_src: {}, jaf_done: ['/profile/1.a.html'], sc_aufgeraeumt_090: 1 };
  const { page, ctx, store } = await openPage(browser, { url: URL_XH, gm });
  await wait(1500);
  assert.deepEqual(store.vaf_done, [1, 2]);
  assert.ok(store.jaf_done);
  const menu = await page.evaluate(() => window.__menu || []);
  assert.ok(menu.some((m) => /Altdaten sichern und löschen/.test(m)));
  await ctx.close();
});
