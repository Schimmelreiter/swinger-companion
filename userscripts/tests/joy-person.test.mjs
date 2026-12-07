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

// 0.11.2: übernommener Status bei Bezügen
test('Durchsicht 0.11.2: ein Profil mit „folgt der Person“ wird Bezug ohne den übernommenen Status', async () => {
  const gm = { ...GM, jaf_fl: { ...GM.jaf_fl, 102: P('102', 'IhrZweitkonto', 'want', 1000) } };   // 102 folgte (sync), gleicher Status
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const p = page.evaluate(() => window.__joy.flDurchsicht());
  await page.waitForSelector('#jaf-fl-durchsicht select');
  const sels = await page.$$('#jaf-fl-durchsicht select');
  await sels[0].selectOption('bz:paar');      // 102 → Paarkonto
  await sels[1].selectOption('bz:partner');   // 103 → Partner (eigener Status „nein“)
  await page.evaluate(() => [...document.querySelectorAll('#jaf-fl-durchsicht button')].find((b) => b.textContent === 'Übernehmen').click());
  assert.equal(await p, true);
  assert.equal(store.jaf_fl['102'].status, '', 'übernommener Status ist weg');
  assert.ok(store.jaf_fl['102'].hist.some((h) => /übernommen/.test(h.why || '')));
  assert.equal(store.jaf_fl['103'].status, 'nein', 'eigener Status bleibt');
  assert.equal(store.jaf_fl['101'].status, 'want');
  await ctx.close();
});

test('Reparatur 0.11.2: Dialog zeigt Bezug-Einträge mit gleichem Status ohne Treffen, Haken entfernt ihn', async () => {
  const withMeet = { ...P('203', 'MitTreffen', 'gef', 900), meets: [{ id: 'm1', at: 800 }] };
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1, jaf_fl_groups: {},
    jaf_fl: { 201: { ...P('201', 'Echt', 'gef', 1000), xid: 'j:201' }, 202: { ...P('202', 'Paarkonto', 'gef', 1000), xid: 'j:202' }, 203: { ...withMeet, xid: 'j:203' }, 204: { ...P('204', 'Fremd', 'want', 1000), xid: 'j:204' } },
    sc_db_fick: {
      'j:201': { id: 'j:201', main: { pf: 'joyclub', uid: '201' }, rev: 1, bezug: [{ id: 'j:202', art: 'paar', at: 1 }, { id: 'j:203', art: 'partner', at: 1 }] },
      'j:202': { id: 'j:202', main: { pf: 'joyclub', uid: '202' }, rev: 1, bezug: [{ id: 'j:201', art: 'paar', at: 1 }] },
      'j:203': { id: 'j:203', main: { pf: 'joyclub', uid: '203' }, rev: 1, bezug: [{ id: 'j:201', art: 'partner', at: 1 }] },
      'j:204': { id: 'j:204', main: { pf: 'joyclub', uid: '204' }, rev: 1, bezug: [] } } };
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const p = page.evaluate(() => window.__joy.flBezugStatusPruefen());
  await page.waitForSelector('#jaf-fl-bezugstatus input[type=checkbox]');
  const rows = await page.$$eval('#jaf-fl-bezugstatus label', (l) => l.map((x) => x.textContent));
  // 201 und 202 haben beide „gef“ ohne Treffen und sind verbunden; 203 hat ein Treffen, 204 keinen Bezug
  assert.equal(rows.length, 2, rows.join(' | '));
  assert.ok(rows.some((r) => r.includes('Paarkonto')) && !rows.some((r) => r.includes('MitTreffen') || r.includes('Fremd')));
  // 0.12.4: nichts vorbelegt – nur das Paarkonto anhaken
  assert.equal(await page.$$eval('#jaf-fl-bezugstatus input:checked', (l) => l.length), 0);
  await page.evaluate(() => { for (const l of document.querySelectorAll('#jaf-fl-bezugstatus label')) if (l.textContent.trim().startsWith('Paarkonto')) l.querySelector('input').checked = true; });
  await page.evaluate(() => [...document.querySelectorAll('#jaf-fl-bezugstatus button')].find((b) => b.textContent === 'Übernehmen').click());
  assert.equal(await p, true);
  assert.equal(store.jaf_fl['202'].status, '');
  assert.equal(store.jaf_fl['201'].status, 'gef', 'abgewählt: bleibt');
  assert.equal(store.jaf_fl['203'].status, 'gef');
  assert.ok(store.jaf_bezugstatus_0113);
  await ctx.close();
});

test('Import 0.11.2: keine Rückfrage für Personen, die durch einen Bezug verbunden sind', async () => {
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1, jaf_fl_groups: {},
    jaf_fl: { 301: { ...P('301', 'Sie', 'gef', 1000), xid: 'j:301' }, 302: { ...P('302', 'Paar', '', 1000), xid: 'j:302' } },
    sc_db_fick: {
      'j:301': { id: 'j:301', main: { pf: 'joyclub', uid: '301' }, rev: 1, bezug: [{ id: 'j:302', art: 'paar', at: 1 }] },
      'j:302': { id: 'j:302', main: { pf: 'joyclub', uid: '302' }, rev: 1, bezug: [{ id: 'j:301', art: 'paar', at: 1 }] } } };
  const { page, ctx } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const r = await page.evaluate(async () => {
    let asked = 0;
    const X = { id: 'x:9', main: { pf: 'joyclub', uid: '301', url: 'https://www.joyclub.de/profile/301.Sie.html', nick: 'Sie' },
      profiles: [{ pf: 'joyclub', uid: '302', url: 'https://www.joyclub.de/profile/302.Paar.html', name: 'Paar' }], meets: [] };
    const linked = await window.__joy.flRootsLinked(['301', '302']);
    const st = await window.__joy.flImportRun({ platform: 'poppen', persons: [X] }, () => { asked++; return true; });
    return { asked, linked, st };
  });
  assert.equal(r.linked, true);
  assert.equal(r.asked, 0, JSON.stringify(r.st));
  await ctx.close();
});

test('Reparatur 0.11.3: auch anderer Status als der Partner; 0.11.2-Fehlgriff bei Treffen wird zurückgeholt', async () => {
  const P2 = (id, nick, st, extra = {}) => ({ ...P(id, nick, st, 1000), xid: 'j:' + id, ...extra });
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1, jaf_fl_groups: {},
    jaf_fl: {
      401: P2('401', 'Echt', 'will'),
      402: P2('402', 'Paarkonto', 'gef'),   // anderer Status als 401, kein Treffen → entfernen
      403: P2('403', 'Partner', '', { hist: [{ ts: 5, why: 'Fickstatus: Gefickt → zurückgesetzt (von der Person übernommen, kein eigenes Treffen)' }] }),
    },
    sc_db_fick: {
      'j:401': { id: 'j:401', main: { pf: 'joyclub', uid: '401' }, rev: 1, bezug: [{ id: 'j:402', art: 'paar', at: 1 }, { id: 'j:403', art: 'partner', at: 1 }] },
      'j:402': { id: 'j:402', main: { pf: 'joyclub', uid: '402' }, rev: 1, bezug: [{ id: 'j:401', art: 'paar', at: 1 }] },
      'j:403': { id: 'j:403', main: { pf: 'joyclub', uid: '403' }, rev: 1, meets: [{ id: 'm9', date: '2026-11-01' }], bezug: [{ id: 'j:401', art: 'partner', at: 1 }] } } };
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const p = page.evaluate(() => window.__joy.flBezugStatusPruefen());
  await page.waitForSelector('#jaf-fl-bezugstatus input[type=checkbox]');
  const rows = await page.$$eval('#jaf-fl-bezugstatus label', (l) => l.map((x) => x.textContent.trim()));
  assert.equal(rows.length, 3, rows.join(' | '));   // 401 und 402 entfernen, 403 zurückholen
  await page.evaluate(() => { for (const l of document.querySelectorAll('#jaf-fl-bezugstatus label')) if (l.textContent.trim().startsWith('Paarkonto')) l.querySelector('input').checked = true; });
  await page.evaluate(() => [...document.querySelectorAll('#jaf-fl-bezugstatus button')].find((b) => b.textContent === 'Übernehmen').click());
  assert.equal(await p, true);
  assert.equal(store.jaf_fl['401'].status, 'will');
  assert.equal(store.jaf_fl['402'].status, '');
  assert.equal(store.jaf_fl['403'].status, 'gef', 'zurückgeholt');
  await ctx.close();
});

test('0.12.1: Profil zum Bezug machen, das in der gemeinsamen Ablage unter „Auch als“ steht (zusammengeführt)', async () => {
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1,
    jaf_fl: { 601: { ...P('601', 'Sie', 'gef', 1000), xid: 'j:601' }, 602: { ...P('602', 'PaarProfil', 'gef', 1000) } },
    jaf_fl_groups: { g9: { primary: '601', members: { 601: { sync: false }, 602: { sync: true } } } },
    jaf_sh_ids: { 601: 'j:601' },
    sc_db_fick: { 'j:601': { id: 'j:601', rev: 3, status: 'done', statusAt: 1000, main: { pf: 'joyclub', uid: '601', nick: 'Sie' },
      profiles: [{ pf: 'joyclub', uid: '602', name: 'PaarProfil', url: 'https://www.joyclub.de/profile/602.PaarProfil.html' }], meets: [], bezug: [] } } };
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  const p = page.evaluate(() => window.__joy.flDurchsicht());
  await page.waitForSelector('#jaf-fl-durchsicht select');
  await (await page.$('#jaf-fl-durchsicht select')).selectOption('bz:paar');
  await page.evaluate(() => [...document.querySelectorAll('#jaf-fl-durchsicht button')].find((b) => b.textContent === 'Übernehmen').click());
  assert.equal(await p, true);
  // ein weiterer Abgleich darf das Konto nicht als „dieselbe Person“ zurückholen
  await page.evaluate(() => window.__joy.shFickSync());
  const db = store.sc_db_fick;
  assert.ok(!(db['j:601'].profiles || []).some((x) => x.uid === '602'), JSON.stringify(db['j:601'].profiles));
  assert.ok(db['j:602'] && !db['j:602'].deleted);
  assert.equal(db['j:601'].bezug.find((x) => x.id === 'j:602').art, 'paar');
  assert.ok(!Object.keys(store.jaf_fl_groups).length || !Object.values(store.jaf_fl_groups).some((g) => g.members && g.members['602']), 'keine Gruppe mehr');
  assert.equal(store.jaf_fl['601'].status, 'gef');
  assert.equal(store.jaf_fl['602'].status, '', 'übernommener Status weg');
  await ctx.close();
});

test('0.12.2: Eintrag trägt die id des abzutrennenden Kontos – Person zieht um, Bezüge werden umgehängt', async () => {
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1, jaf_fl_groups: {},
    jaf_fl: { 701: { ...P('701', 'Sie', 'gef', 1000) }, 702: { ...P('702', 'PaarProfil', '', 1000) }, 703: { ...P('703', 'Stecher', '', 1000), xid: 'j:703' } },
    jaf_sh_ids: { 701: 'j:702', 703: 'j:703' },
    sc_db_fick: {
      'j:702': { id: 'j:702', rev: 5, status: 'done', statusAt: 1000, main: { pf: 'joyclub', uid: '701', nick: 'Sie' },
        profiles: [{ pf: 'joyclub', uid: '702', name: 'PaarProfil', url: 'https://www.joyclub.de/profile/702.PaarProfil.html' }],
        meets: [{ id: 'm1', date: '2026-10-01' }], bezug: [{ id: 'j:703', art: 'stamm', at: 5 }] },
      'j:703': { id: 'j:703', rev: 2, status: null, main: { pf: 'joyclub', uid: '703', nick: 'Stecher' }, bezug: [{ id: 'j:702', art: 'stamm', at: 5 }] } } };
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  // Dialog über den Kern (wie „+ Bezug …“ in der Eintragung von „Sie“)
  const p = page.evaluate(() => window.__joy.personDialog('j:702'));
  await page.waitForSelector('input[list="sc-bezug-dl"]');
  await page.fill('input[list="sc-bezug-dl"]', 'https://www.joyclub.de/profile/702.PaarProfil.html');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Verknüpfen').click());
  const ok = await p;
  assert.deepEqual(ok, { umgezogen: 'j:701' });
  const db = store.sc_db_fick;
  assert.equal(db['j:701'].main.uid, '701'); assert.equal(db['j:701'].status, 'done'); assert.equal(db['j:701'].meets.length, 1);
  assert.equal((db['j:701'].profiles || []).length, 0);
  assert.deepEqual(db['j:701'].bezug.filter((b) => !b.deleted).map((b) => [b.id, b.art]).sort(), [['j:702', 'paar'], ['j:703', 'stamm']]);
  assert.equal(db['j:702'].main.uid, '702'); assert.ok(!db['j:702'].status);
  assert.deepEqual(db['j:702'].bezug.filter((b) => !b.deleted).map((b) => [b.id, b.art]), [['j:701', 'paar']]);
  assert.deepEqual(db['j:703'].bezug.filter((b) => !b.deleted).map((b) => [b.id, b.art]), [['j:701', 'stamm']]);
  assert.equal(store.jaf_sh_ids['701'], 'j:701');
  // Abgleich danach: nichts wird zurückgemischt
  await page.evaluate(() => window.__joy.shFickSync());
  assert.equal(store.sc_db_fick['j:702'].main.uid, '702');
  assert.ok(!(store.sc_db_fick['j:701'].profiles || []).some((x) => x.uid === '702'));
  assert.equal(store.jaf_fl['701'].status, 'gef');
  await ctx.close();
});

test('0.12.3: zwei lokale Personen auf derselben id der Ablage – die andere bekommt ihre eigene', async () => {
  const gm = { jaf_durchsicht_011: 1, jaf_bezugstatus_0113: 1, jaf_fl_groups: {},
    jaf_fl: { 801: { ...P('801', 'Sie', 'gef', 1000) }, 802: { ...P('802', 'PaarProfil', '', 1000) } },
    jaf_sh_ids: { 801: 'j:802' },
    sc_db_fick: { 'j:802': { id: 'j:802', rev: 4, status: null, main: { pf: 'joyclub', uid: '802', nick: 'PaarProfil' }, bezug: [] } } };
  const { page, ctx, store } = await joy(gm);
  await page.evaluate(() => window.__joy.shCheckOwner([]));
  await page.evaluate(() => window.__joy.shFickSync());
  const db = store.sc_db_fick;
  assert.equal(store.jaf_sh_ids['801'], 'j:801');
  assert.equal(db['j:801'].main.uid, '801'); assert.equal(db['j:801'].status, 'done');
  assert.equal(db['j:802'].main.uid, '802'); assert.ok(!db['j:802'].status);
  await ctx.close();
});
