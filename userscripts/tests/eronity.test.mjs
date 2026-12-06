// node --test userscripts/tests: eroNity – Ignorierliste lesen (Aufbau der Seite vom 06.12.2026, Namen erfunden)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const eintrag = (nick, id) => `<div class="UniversialBox UniversialBox_ty"><a href="profil.php?n=${nick}"><img src="x.jpg"></a><a href="profil.php?n=${nick}">${nick}</a><a href="city.php?cn=k">Ort</a></div>
  <div class="space"></div><div class="userbox"><div class="right buttonbox"><a href="ignore.php?job=igdel&ignored_user=${id}">x</a></div><div class="space"></div><strong>Grund:</strong></div>`;
const LISTE = `<div class="content_box container-fluid"><h1>Ignorierte Mitglieder</h1>${eintrag('Erster', 111)}${eintrag('Zweiter', 222)}${eintrag('Dritter', 333)}</div>`;

test('eroNity: jeder Eintrag der Ignorierliste mit seinem eigenen Namen', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/', init: 'window.__scEroTest = (x) => { window.__ero = x; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero))) await wait(100);
  const r = await page.evaluate((html) => window.__ero.ignoreEintraege(new DOMParser().parseFromString(html, 'text/html')).map(({ nick, id }) => [nick, id]), LISTE);
  assert.deepEqual(r, [['Erster', '111'], ['Zweiter', '222'], ['Dritter', '333']]);
  await ctx.close();
});

// 0.10.1: lange Ignorierliste (10 je Seite, ?start=10,20,…) und eigener Nick im mobilen Layout
const seite = (start, gesamt) => {
  const n = Math.min(10, gesamt - start);
  const rows = Array.from({ length: n }, (_, i) => eintrag('Name' + (start + i), 1000 + start + i)).join('');
  const nav = Array.from({ length: Math.ceil(gesamt / 10) }, (_, i) => i * 10).filter((x) => Math.abs(x - start) <= 30)
    .map((x) => `<a href="ignore.php?start=${x}">${x / 10 + 1}</a>`).join(' ');
  return `<html><body><div class="content_box container-fluid"><h1>Ignorierte Mitglieder</h1>${rows}<div>${nav}</div></div></body></html>`;
};

test('eroNity: alle Seiten der Ignorierliste, Suche hält beim Treffer an', async () => {
  const { page, ctx, calls } = await openPage(browser, {
    url: 'https://www.eronity.com/start.php',
    init: 'window.__scEroTest = (x) => { window.__ero = x; };',
    api: (path, { query }) => (path === '/ignore.php' ? { contentType: 'text/html', body: seite(+(query.start || 0), 621) } : null),
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero))) await wait(100);
  const alle = await page.evaluate(async () => (await window.__ero.ignoreAlle()).liste.length);
  assert.equal(alle, 621);
  const n0 = calls.filter((c) => c.path === '/ignore.php').length;
  const r = await page.evaluate(async () => { const x = await window.__ero.ignoreAlle((e) => e.nick === 'Name512'); return [x.treffer && x.treffer.id, x.start]; });
  assert.deepEqual(r, ['1512', 510]);
  assert.equal(calls.filter((c) => c.path === '/ignore.php').length - n0, 52);
  await ctx.close();
});

test('eroNity: eigener Nick aus dem mobilen Menü', async () => {
  const html = '<html><body><nav class="mobmenu"><a href="profil.php?n=Mein%20Name">Mein Profil</a><a href="mails.php">Post</a><a href="logout.php">Logout</a></nav>' +
    '<div class="content_box"><a href="profil.php?n=Fremd">Fremd</a></div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', html, init: 'window.__scEroTest = (x) => { window.__ero = x; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero))) await wait(100);
  assert.equal(await page.evaluate(() => window.__ero.ernIchNick()), 'Mein Name');
  await ctx.close();
});
