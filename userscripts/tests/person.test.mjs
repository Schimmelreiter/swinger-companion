// node --test userscripts/tests: Personen-Modell 0.11 (Format 2) – Bezug zwischen Einträgen (SC.Person)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

const E = (id, nick, extra = {}) => ({ id, main: { pf: 'joyclub', uid: id.slice(2), nick }, status: 'want', statusAt: 1, rev: 1, updatedAt: 1, ...extra });
const FICK = { 'j:1': E('j:1', 'Erste'), 'j:2': E('j:2', 'Zweiter'), 'j:3': E('j:3', 'BeidePaar', { bezug: [{ id: 'j:1', art: 'paar', text: '', at: 5 }] }) };

let browser, page, ctx, store;
before(async () => {
  browser = await launch();
  ({ page, ctx, store } = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_db_fick: FICK }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });
const get = (id) => page.evaluate((id) => window.__SC.SH.call('get', { s: 'fick', k: id }), id);

test('Bezug setzen schreibt beide Einträge, Status bleibt je Eintrag', async () => {
  await page.evaluate(() => window.__SC.Person.setzen('j:1', 'j:2', 'partner', ' ihr Freund ', 'Test'));
  const a = await get('j:1'), b = await get('j:2');
  assert.equal(a.bezug.length, 1); assert.equal(b.bezug.length, 1);
  assert.deepEqual([a.bezug[0].id, a.bezug[0].art, a.bezug[0].text], ['j:2', 'partner', 'ihr Freund']);
  assert.equal(b.bezug[0].id, 'j:1'); assert.equal(a.bezug[0].at, b.bezug[0].at);
  assert.equal(a.status, 'want'); assert.match(a.history.at(-1).what, /Bezug Partner: Zweiter \(Test\)/);
  const meta = await page.evaluate(() => window.__SC.SH.call('get', { s: 'meta', k: 'schema' }));
  assert.equal(meta.schema, 2);
  // unbekannte Art → sonst; auf sich selbst → Fehler
  await page.evaluate(() => window.__SC.Person.setzen('j:2', 'j:3', 'kumpel', '', 'Test'));
  assert.equal((await get('j:3')).bezug.find((x) => x.id === 'j:2').art, 'sonst');
  const err = await page.evaluate(() => window.__SC.Person.setzen('j:2', 'j:2', 'paar', '', 'Test').then(() => '', (e) => e.message));
  assert.match(err, /zwei verschiedene/);
});

test('Lösen markiert beide Seiten, Mischen nimmt den jüngeren Stand', async () => {
  await page.evaluate(() => window.__SC.Person.loesen('j:2', 'j:1', 'Test'));
  const a = await get('j:1');
  assert.equal(a.bezug.find((x) => x.id === 'j:2').deleted, true);
  assert.deepEqual(await page.evaluate(() => window.__SC.Person.sichtbar({ id: 'j:1', bezug: [{ id: 'j:2', deleted: true }, { id: 'j:9' }] }).map((x) => x.id)), ['j:9']);
  const m = await page.evaluate(() => window.__SC.Person.mischen([{ id: 'x', art: 'paar', at: 5 }, { id: 'y', at: 1 }], [{ id: 'x', deleted: true, at: 9 }, { id: 'y', art: 'stamm', at: 0 }]));
  assert.deepEqual(m.map((x) => [x.id, x.deleted || x.art]), [['x', true], ['y', undefined]]);
});

test('Reparieren ergänzt einseitige Bezüge', async () => {
  // j:3 → j:1 (paar) stand nur bei j:3
  const n = await page.evaluate(() => window.__SC.Person.reparieren('Test'));
  assert.ok(n >= 1);
  const a = await get('j:1');
  assert.equal(a.bezug.find((x) => x.id === 'j:3').art, 'paar');
  assert.equal(await page.evaluate(() => window.__SC.Person.reparieren('Test')), 0, 'beim zweiten Mal nichts mehr');
});

test('Dialog: Eintrag aus der Liste wählen und verknüpfen', async () => {
  const p = page.evaluate(() => window.__SC.Person.dialog('j:1', 'Test'));
  await page.waitForSelector('#sc-bezug-dl', { state: 'attached' });
  const labels = await page.evaluate(() => [...document.querySelectorAll('#sc-bezug-dl option')].map((o) => o.value));
  assert.ok(labels.includes('Zweiter (joyclub)') && !labels.some((l) => l.startsWith('Erste')));
  await page.fill('input[list="sc-bezug-dl"]', 'Zweiter (joyclub)');
  await page.selectOption('select', 'stamm');
  await page.click('text=Verknüpfen');
  assert.equal(await p, true);
  assert.equal((await get('j:2')).bezug.find((x) => x.id === 'j:1').art, 'stamm');
  assert.equal(store.sc_db_fick['j:1'].bezug.find((x) => x.id === 'j:2').deleted, undefined);
});

test('Format 2: Status je Konto wird zum Status des Eintrags (der jüngste) und fällt weg', async () => {
  await page.evaluate(() => window.__SC.SH.call('put', { s: 'fick', v: { id: 'p:7', main: { pf: 'poppen', uid: '7', nick: 'Sieben' }, status: 'want', statusAt: 10,
    profiles: [{ pf: 'joyclub', url: 'https://www.joyclub.de/profile/7.x.html', status: 'done', statusAt: 20, sync: false }, { pf: 'xhamster', name: 'y', status: 'no', statusAt: 5 }] }, expect: null }));
  await page.evaluate(() => window.__SC.Person.reparieren('Test'));
  const v = await get('p:7');
  assert.equal(v.status, 'done'); assert.equal(v.statusAt, 20);
  for (const pr of v.profiles) { assert.equal(pr.status, undefined); assert.equal(pr.sync, undefined); assert.equal(pr.statusAt, undefined); }
});

test('Dialog „Bezug hinzufügen“ liegt über einem Popup mit höchstem z-index (JOYclub-Eintragung)', async () => {
  await page.evaluate(() => { const o = document.createElement('div'); o.id = 'popup-test'; o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000'; document.body.append(o); });
  const p = page.evaluate(() => window.__SC.Person.dialog('j:1', 'Test'));
  await page.waitForSelector('input[list="sc-bezug-dl"]');
  const oben = await page.evaluate(() => { const i = document.querySelector('input[list="sc-bezug-dl"]'); const r = i.getBoundingClientRect(); return document.elementFromPoint(r.x + 5, r.y + 5) === i; });
  assert.equal(oben, true, 'Eingabefeld ist sichtbar und anklickbar');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Abbrechen').click());
  assert.equal(await p, false);
  await page.evaluate(() => document.getElementById('popup-test').remove());
});

// 0.12: Bezug auf Personen, die nicht in der Fickliste stehen („nur Bezug“)
async function bezugPer(text, art = 'paar') {
  const p = page.evaluate(() => window.__SC.Person.dialog('j:2', 'Test'));
  await page.waitForSelector('input[list="sc-bezug-dl"]');
  await page.fill('input[list="sc-bezug-dl"]', text);
  await page.evaluate((a) => { const s = [...document.querySelectorAll('select')].pop(); s.value = a; }, art);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Verknüpfen').click());
  return p;
}

test('Link aus JOYclub: neuer Eintrag nur als Bezug (j:<ID>, ohne Status), beidseitig verknüpft', async () => {
  assert.equal(await bezugPer('https://www.joyclub.de/profile/4711.PaarKonto.html'), true);
  const z = await get('j:4711');
  assert.ok(z && !z.status);
  assert.deepEqual([z.main.pf, z.main.uid, z.main.nick], ['joyclub', '4711', 'PaarKonto']);
  assert.equal(z.bezug.find((x) => x.id === 'j:2').art, 'paar');
  assert.ok((await get('j:2')).bezug.some((x) => x.id === 'j:4711' && !x.deleted));
  assert.equal(await page.evaluate((v) => window.__SC.Person.nurBezug(v), z), true);
  assert.equal(await page.evaluate((v) => window.__SC.Person.nurBezug(v), await get('j:2')), false, 'hat einen Status');
});

test('Derselbe Link noch einmal: kein zweiter Eintrag; nur ein Name: Eintrag mit ext.name', async () => {
  const vorher = (await page.evaluate(() => window.__SC.SH.call('all', { s: 'fick' }))).length;
  assert.equal(await bezugPer('joyclub.de/profile/4711.PaarKonto.html', 'partner'), true);
  assert.equal((await page.evaluate(() => window.__SC.SH.call('all', { s: 'fick' }))).length, vorher);
  assert.equal(await bezugPer('Ihr Mann Klaus', 'partner'), true);
  const alle = await page.evaluate(() => window.__SC.SH.call('all', { s: 'fick' }));
  const k = alle.find((x) => x.ext && x.ext.name === 'Ihr Mann Klaus');
  assert.ok(k && /^x:/.test(k.id) && !k.status && k.bezug[0].id === 'j:2' && k.bezug[0].art === 'partner');
});

test('Profil-Links anderer Seiten werden erkannt', async () => {
  const r = await page.evaluate(() => ['https://www.poppen.de/p/Maus77', 'https://xhamster.com/users/abc-def', 'https://example.org/u/zz', 'kein link'].map((t) => window.__SC.Person.linkProfil(t)));
  assert.deepEqual([r[0].pf, r[0].nick], ['poppen', 'Maus77']);
  assert.deepEqual([r[1].pf, r[1].nick], ['xhamster', 'abc-def']);
  assert.deepEqual([r[2].pf, r[2].pfName], ['other', 'example.org']);
  assert.equal(r[3], null);
});

test('0.12.1: Konto unter „Auch als …“ des Eintrags selbst wird abgetrennt und als Bezug verknüpft', async () => {
  await page.evaluate(() => window.__SC.SH.call('put', { s: 'fick', expect: null, v: { id: 'j:500', status: 'done', statusAt: 1, main: { pf: 'joyclub', uid: '500', nick: 'Sie' },
    profiles: [{ pf: 'joyclub', uid: '501', name: 'IhrPaar', url: 'https://www.joyclub.de/profile/501.IhrPaar.html' }], meets: [], bezug: [] } }));
  const p = page.evaluate(() => window.__SC.Person.dialog('j:500', 'Test'));
  await page.waitForSelector('input[list="sc-bezug-dl"]');
  await page.fill('input[list="sc-bezug-dl"]', 'https://www.joyclub.de/profile/501.IhrPaar.html');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Verknüpfen').click());
  assert.equal(await p, true);
  const a = await get('j:500'), b = await get('j:501');
  assert.equal((a.profiles || []).length, 0, 'nicht mehr „Auch als“');
  assert.equal(a.status, 'done', 'Status des Eintrags bleibt');
  assert.ok(b && !b.status && b.main.uid === '501' && b.main.nick === 'IhrPaar');
  assert.equal(a.bezug.find((x) => x.id === 'j:501').art, 'paar');
  assert.equal(b.bezug.find((x) => x.id === 'j:500').art, 'paar');
  assert.ok(a.history.some((h) => /Konto abgetrennt: IhrPaar/.test(h.what)));
});
