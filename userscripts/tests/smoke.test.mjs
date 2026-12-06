// node --test userscripts/tests: Start des Skripts auf jeder Plattform ohne Fehler (nachgebaute Seiten)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const ok = (json) => ({ json: { code: 0, data: json, msg: '' } });
const ME = { account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], geo_location: { city: 'Teststadt' }, membership: 'premium' } };

function poppenApi(path) {
  if (path === '/v2-api/user/session/info') return ok(ME);
  if (path.startsWith('/v2-api/')) return ok({});
  return null;
}

// Erwartete Meldungen, die nichts mit dem Skript zu tun haben (fehlende Mocks der Seite selbst)
const ignorable = (e) => /Failed to load resource|net::ERR_|status of 404/.test(e);

for (const [name, url, api] of [
  ['poppen.de Startseite', 'https://www.poppen.de/', poppenApi],
  ['poppen.de Profil', 'https://www.poppen.de/p/jemand', poppenApi],
  ['JOYclub Startseite', 'https://www.joyclub.de/', () => null],
  ['xHamster Startseite', 'https://xhamster.com/', () => null],
  ['eroNity Startseite', 'https://www.eronity.com/', () => null],
]) {
  test(`${name}: Skript startet ohne Fehler`, async () => {
    const { page, errors, ctx } = await openPage(browser, { url, api });
    await wait(1500);
    const menu = await page.evaluate(() => window.__menu || []);
    assert.ok(menu.some((m) => / ausschalten$/.test(m)), 'Seitenmodul hat übernommen');
    assert.deepEqual(errors.filter((e) => !ignorable(e)), []);
    await ctx.close();
  });
}
