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
