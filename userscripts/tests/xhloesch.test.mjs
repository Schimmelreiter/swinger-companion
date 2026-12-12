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

// 0.15: Profilmenü – Swinger-Companion-Block direkt unter „My Profile“, Creator-Einträge als eigener Abschnitt vor „Edit profile“
const li = (t, href = '#') => `<li class="user-dropdown-item with-icon"><a class="user-dropdown-link" href="${href}"><span class="xh-icon"><svg class="i"></svg></span>${t}</a></li>`;
const sep = '<li class="user-dropdown-item separator"></li>';
const MENU = `<html><head></head><body><div class="user-dropdown"><ul>
  <li class="user-dropdown-item"><a class="user-dropdown-link profile-link" href="/users/ich">My Profile</a></li>
  ${li('Creator Dashboard')}${li('Videos')}${li('Short videos')}${li('Galleries')}${sep}${li('Favorites')}${li('Posts')}${sep}
  ${li('Co-performers')}${li('Content protection')}${li('Referral program')}${sep}${li('Edit profile', '/my/edit/profile')}${li('Log out')}
</ul></div></body></html>`;

test('xHamster 0.15: Profilmenü umsortiert (PC)', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', html: MENU, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  assert.ok(await waitFor(page, () => !!window.__SC));
  // das Menü entsteht bei xHamster erst beim Öffnen: eine Änderung im DOM löst den Umbau aus
  assert.ok(await waitFor(page, () => { document.body.appendChild(document.createElement('i')); return !!document.querySelector('.user-dropdown .xhsc-dd'); }));
  await wait(300);
  const r = await page.evaluate(() => [...document.querySelectorAll('.user-dropdown > ul > li')].map((x) => x.matches('.separator') ? '—' : (x.textContent || '').trim()));
  const i = (t) => r.findIndex((x) => x === t || x.startsWith(t));
  assert.equal(r[0], 'My Profile');
  assert.equal(r[1], '—');
  assert.equal(r[2], 'Swinger Companion');
  assert.ok(i('Fickliste') > 2 && i('Fickliste') < i('Videos'), r.join(' | '));
  assert.ok(i('Creator Dashboard') > i('Posts') && i('Creator Dashboard') < i('Edit profile'), r.join(' | '));
  assert.ok(i('Referral program') < i('Edit profile') && r[i('Edit profile') - 1] === '—', r.join(' | '));
  assert.ok(!r.some((x, k) => x === '—' && r[k + 1] === '—'), 'keine doppelten Trennlinien: ' + r.join(' | '));
  await ctx.close();
});

// 0.15: mobiles Seitenmenü (Kästen statt Trennlinien, Aufbau nach dem Bild vom 09.12.2026)
const zeile = (t, href = '#') => `<a class="row-x" href="${href}"><span class="ic"><svg viewBox="0 0 20 20"><path d="M0 0"/></svg></span><span class="t">${t}</span></a>`;
const kasten = (...z) => `<div class="card-x">${z.join('')}</div>`;
const MOBIL = `<html><head></head><body><nav class="root-62b54 opened-62b54"><div class="kopf"><a href="/users/ich">Ich</a><span>My Profile</span></div>
  <div class="karten">${kasten(zeile('Requests'), zeile('Messages'), zeile('Notifications'))}${kasten(zeile('Upload'))}
  ${kasten(zeile('Creator Dashboard'), zeile('Videos'), zeile('Short videos'), zeile('Galleries'), zeile('GIFs'), zeile('Co-performers'))}
  ${kasten(zeile('Subscriptions'), zeile('Watch History'))}${kasten(zeile('Friends'), zeile('Favorites'))}${kasten(zeile('Edit profile', '/my/edit/profile'), zeile('Log out'))}</div></nav></body></html>`;

test('xHamster 0.15: mobiles Seitenmenü umsortiert', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', html: MOBIL, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  assert.ok(await waitFor(page, () => !!window.__SC));
  assert.ok(await waitFor(page, () => { document.body.appendChild(document.createElement('i')); return !!document.querySelector('nav .xhsc-mm'); }));
  const r = await page.evaluate(() => [...document.querySelectorAll('nav .karten > *')].filter((k) => k.style.display !== 'none').map((k) => [...k.querySelectorAll('a .t, a')].filter((x) => x.matches('.t') || !x.querySelector('.t')).map((x) => x.textContent.trim()).filter(Boolean).join(',')));
  // 0.17 (Hauke 12.12.): Requests/Messages/Notifications oben, dann unser Kasten; Upload unter den Medien
  assert.equal(r[0], 'Requests,Messages,Notifications', r.join(' | '));
  assert.ok(/Fickliste/.test(r[1]), r.join(' | '));
  assert.ok(r.includes('Videos,Short videos,Galleries,GIFs') && r[r.indexOf('Videos,Short videos,Galleries,GIFs') + 1] === 'Upload', r.join(' | '));
  const c = r.indexOf('Creator Dashboard,Co-performers');
  assert.ok(c > 0 && r[c + 1] === 'Edit profile,Log out', r.join(' | '));
  await ctx.close();
});
