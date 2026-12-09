// node --test userscripts/tests: xHamster „Remove conversation“ / „Clear all messages“ (0.14.15) – eigene Rückfrage,
// danach xHamsters Dialog mit „hide“ bzw. „everyone“ unsichtbar bestätigt
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });
const waitFor = async (page, expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(expr)) return true; await wait(100); } return false; };

const SEITE = `<html><head></head><body><main><ul class="menu"><li><button id="rm">Remove conversation</button></li><li><button id="cl">Clear all messages</button></li></ul></main>
<script>
  window.__erg = [];
  const dlg = (titel, werte) => {
    const d = document.createElement('div'); d.className = 'container-7d20f dialog-291a7';
    d.innerHTML = '<div class="header-7d20f"><h3 class="title-7d20f">' + titel + '</h3></div><div class="body-7d20f">' +
      werte.map((v, i) => '<div class="main-89673"><label class="label-89673"><input type="radio" name="delete-scope" value="' + v + '"' + (i === 0 ? ' checked' : '') + '><span>' + v + '</span></label></div>').join('') +
      '</div><div class="footer-7d20f"><button class="ghost">Cancel</button><button class="brand">Confirm</button></div>';
    d.querySelector('.brand').onclick = () => { window.__erg.push([titel, d.querySelector('input:checked').value]); d.remove(); };
    d.querySelector('.ghost').onclick = () => d.remove();
    setTimeout(() => document.body.appendChild(d), 100);
  };
  document.getElementById('rm').onclick = () => dlg('Remove conversation', ['self', 'everyone', 'hide']);
  document.getElementById('cl').onclick = () => dlg('Clear all messages', ['self', 'everyone']);
</script></body></html>`;

test('xHamster: Remove conversation → eigene Rückfrage, dann nur ausblenden (hide); Clear → für alle (everyone); Cancel → nichts', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/my/messages', html: SEITE, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  assert.ok(await waitFor(page, () => !!window.__SC));
  await wait(1500);
  const frage = async (sel) => { await page.click(sel); assert.ok(await waitFor(page, () => !!document.querySelector('.xhsc-loesch')), 'eigene Rückfrage'); return page.evaluate(() => [document.querySelector('.xhsc-loesch h3').textContent, document.querySelector('.xhsc-loesch p').textContent, !!document.querySelector('.dialog-291a7')]); };
  assert.deepEqual(await frage('#rm'), ['Remove conversation', 'Removes the conversation from the list', false]);
  await page.click('.xhsc-loesch button[data-a="0"]');
  await wait(400);
  assert.deepEqual(await page.evaluate(() => [window.__erg, !!document.querySelector('.dialog-291a7')]), [[], false], 'Cancel: xHamster wird gar nicht gefragt');
  await frage('#rm');
  await page.click('.xhsc-loesch button[data-a="1"]');
  assert.ok(await waitFor(page, () => window.__erg.length === 1));
  assert.deepEqual(await frage('#cl'), ['Clear conversation', 'Delete for everyone', false]);
  await page.click('.xhsc-loesch button[data-a="1"]');
  assert.ok(await waitFor(page, () => window.__erg.length === 2));
  assert.deepEqual(await page.evaluate(() => window.__erg), [['Remove conversation', 'hide'], ['Clear all messages', 'everyone']]);
  await ctx.close();
});
