// node --test userscripts/tests: JOY+-Hintergrundscan (0.14) – Moppel-Vermessung über die Mitgliedersuche (Schnittstelle)
// und Profilaufrufe nur für neue oder veraltete Konten; Bedarf; Sperre des Sichtbar-Schalters
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const HOOK = 'window.__scJoyTest = (x) => { window.__joy = x; }; window.__scTest = (SC) => { window.__SC = SC; };';
const JOY_HTML = '<html><head></head><body data-session-user-id="9000"><main></main></body></html>';
const waitFor = async (page, expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(expr)) return true; await wait(100); } return false; };
const VM = { filter: { base_filter: { country: 'de', province: 'denw', area: 'de00x', zip: '', city: 'Teststadt', lat: null, lon: null, geo_option_id: null, distance: 0, seeking_for_m: true, seeking_for_w: true, seeking_for_p: true }, advanced_filter: { bmi: 0 } }, setup: { user_home: { country: 'de', province: 'denw', area: 'de00x', zip: '52000', city: 'Heimatstadt', lat: 50.7, lon: 6.1, geo_option_id: 'x-1' } } };
const sed = (g, alter, h, w) => `<div class="profile-sed-card"><div class="profile-sed-card__upper-info"><span>${alter} Jahre <j-gender-icon universal-gender="${g}"></j-gender-icon></span></div>
  <div class="profile-sed-card__property"><div class="profile-sed-card__headline">Größe</div><div class="profile-sed-card__content">${h} cm</div></div>
  <div class="profile-sed-card__property"><div class="profile-sed-card__headline">Gewicht</div><div class="profile-sed-card__content">${w} kg</div></div></div>`;

test('JOY+: Moppel-Kandidaten ohne Profilbesuch, vermessen nur Neue, Tatsache und Einstufung im Gedächtnis', async () => {
  const anfragen = [];
  const api = (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (path === '/member/') return { contentType: 'text/html', body: `<html><body><div data-member-search-view-model='${JSON.stringify(VM)}'></div></body></html>` };
    if (req.url.startsWith('https://apiv2.joyclub.com/members')) {
      anfragen.push(req.query);
      const items = req.query.seeking_for_w ? [{ user_id: 101, user_name: 'Frau101', universal_gender: 2, age: 40 }, { user_id: 105, user_name: 'Trans105', universal_gender: 7, age: 30 }]
        : [{ user_id: 202, user_name: 'Paar202', universal_gender: 3, age: 45, age2: 47 }];
      return { json: { items, total_item_count: items.length, next_page: null } };
    }
    if (path === '/profile/get_urls') return { json: { status_code: 200, content: { profile_urls: [{ user_id: 101, profile_url: 'https://www.joyclub.de/profile/101.frau101.html' }, { user_id: 202, profile_url: 'https://www.joyclub.de/profile/202.paar202.html' }] } } };
    // 0.15: Steckbrief aus GraphQL (das HTML des Profils hat ihn nicht mehr)
    if (req.url.startsWith('https://apiv2.joyclub.com/graph') && req.body && req.body.operationName === 'scSedCard') {
      const id = req.body.variables.userId;
      const pp = id === 101 ? { individualProperties: { height: 165, weight: 130 }, individualPropertiesPartner: null } : { individualProperties: { height: 170, weight: 72 }, individualPropertiesPartner: { height: 180, weight: 120 } };
      return { json: { data: { profileDescription: { byUserId: { __typename: 'ProfileDescription', properties: Object.assign({ __typename: 'UserProperties' }, pp) } } } } };
    }
    if (path === '/profile/101.frau101.html') return { contentType: 'text/html', body: '<html><body>ohne Steckbrief</body></html>' };
    if (path === '/profile/202.paar202.html') return { contentType: 'text/html', body: `<html><body>${sed(2, 45, 170, 72)}${sed(1, 47, 180, 120)}</body></html>` };
    return null;
  };
  const jetzt = Date.now();
  // Konto 202 wurde vor zwei Tagen von einem anderen Exemplar vermessen → kein Profilaufruf
  const gm = {
    vaf2_settings: { 'moppel.on': { v: true, src: false } }, jaf_own_type: 'Mann',
    sc_f3_units: {
      'f3/ich/i:a': { ts: 1, by: 't', v: true }, 'f3/ich/i:a/konten': { ts: 1, by: 't', v: ['joyclub:9000'] },
      'f3/konto/joyclub:202': { ts: 1, by: 't', v: true }, 'f3/konto/joyclub:202/pf': { ts: 1, by: 't', v: 'joyclub' },
      'f3/konto/joyclub:202/fig': { ts: 1, by: 't', v: { at: jetzt - 2 * 864e5, p: [{ h: 170, w: 72, g: 'w' }, { h: 180, w: 120, g: 'm' }] } },
    },
    sc_f3_v: 1,
  };
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC), 'Testhaken');
  const r = await page.evaluate(async () => {
    const tief = [];
    const ctx = { ich: 'i:a', stop: () => false, tief: async (l, f) => { for (const x of l) { tief.push(x.uid); await f(x); } } };
    const bedarf = window.__joy.joyBedarf();
    const erg = await window.__joy.joyMoppelScan(ctx);
    const V = window.__SC.F3.view();
    return { bedarf, erg, tief, fig101: V.konto['joyclub:101'] && V.konto['joyclub:101'].fig.p, nick101: V.konto['joyclub:101'] && V.konto['joyclub:101'].nick,
      stufen: Object.fromEntries(Object.entries(V.ich['i:a'].moppel || {}).map(([k, v]) => [k, [v.s, v.bmi]])) };
  });
  assert.deepEqual(r.bedarf, ['Vermessen']);
  assert.deepEqual(await page.evaluate(() => window.__joy.comboOrder().slice(-2)), ['Suche', 'Moppel'], 'Moppel vermessen auch im sichtbaren Scan');
  assert.deepEqual(r.erg, { kandidaten: 2, vermessen: 1 }, 'nur Frau und Paar (Trans aussortiert)');
  assert.deepEqual(r.tief, ['101'], 'nur das neue Konto wird aufgerufen');
  assert.deepEqual(r.fig101, [{ h: 165, w: 130, g: 'w' }]);
  assert.equal(r.nick101, 'Frau101');
  assert.deepEqual(r.stufen, { 'joyclub:202': [0, 24.9], 'joyclub:101': [3, 47.8] }, 'als Mann zählt beim Paar die Frau');
  assert.equal(calls.filter((c) => c.path === '/profile/202.paar202.html').length, 0);
  assert.equal(calls.filter((c) => /^\/profile\/\d+\./.test(c.path)).length, 0, '0.15: kein Profilaufruf mehr – der Steckbrief kommt aus GraphQL');
  // Suche: 150 km, Figur „Eher etwas mehr“, nur das gesuchte Geschlecht, Ort aus der Mitgliedersuche
  assert.equal(anfragen.length, 2);
  // 0.15: Umkreis um den eigenen Wohnort (setup.user_home), nicht um den gespeicherten Suchfilter
  for (const q of anfragen) { assert.equal(q.distance, '150'); assert.equal(q.bmi, '3'); assert.equal(q.city, 'Heimatstadt'); assert.equal(q.zip, '52000'); assert.equal(q.geo_option_id, 'x-1'); assert.equal(q.age_min, '18'); }
  // 0.14.16: age_max höchstens 70; bei 70 und darüber weglassen
  for (const q of anfragen) assert.ok(!('age_max' in q) || Number(q.age_max) < 70, JSON.stringify(q));
  assert.ok(anfragen[0].seeking_for_w && !anfragen[0].seeking_for_m && !anfragen[0].seeking_for_p);
  assert.ok(anfragen[1].seeking_for_p);
  await ctx.close();
});

test('JOY+: während des Hintergrundscans ist der Sichtbar-Schalter gesperrt', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><main><form id="f_user_profile_online_save"><select name="user_online_type"><option value="1">sichtbar</option><option value="3" selected>unsichtbar</option></select><button type="submit">Speichern</button></form></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/edit/invisible/', html, api: () => null, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC));
  const r = await page.evaluate(async () => {
    window.__SC.Scans.sperre('joyclub', true);
    window.__joy.sichtSperreZeigen();
    const an = { sel: document.querySelector('select').disabled, hinweis: !!document.querySelector('.jaf-sicht-sperre') };
    window.__SC.Scans.sperre('joyclub', false);
    window.__joy.sichtSperreZeigen();
    return { an, aus: { sel: document.querySelector('select').disabled, hinweis: !!document.querySelector('.jaf-sicht-sperre') } };
  });
  assert.deepEqual(r.an, { sel: true, hinweis: true });
  assert.deepEqual(r.aus, { sel: false, hinweis: false });
  await ctx.close();
});

test('0.15.3: Quallen-Liste als Karten in der Seite – Bild, Alter, Ort, Entfernung aus den Profildaten, ganze Karte verlinkt', async () => {
  const jetzt = Date.now();
  const avatar = (n) => ({ __typename: 'ImageUIData', system_image: false, fallback_image_source_set: { source_list: [{ width: 1920, resource_path: `https://image-user.example.de/${n}/orig/a.jpg?cache=1` }, { width: 480, resource_path: `https://image-user.example.de/${n}/480/a.jpg?cache=1` }] } });
  const api = (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (req.url.startsWith('https://apiv2.joyclub.com/graph') && req.body && req.body.operationName === 'getUserListByIdList') {
      return { json: { data: { userBaseInfo: { byIdList: [
        { __typename: 'PrivateUser', profile: { __typename: 'ProfileDescription', id: 301, name: 'Frau301', verifyStatus: 'VERIFIED', age: 44, age2: null, area: 'Teststadt', distance: 12.4, gender: 'FEMALE', avatar: avatar(301) } },
        { __typename: 'PrivateUser', profile: { __typename: 'ProfileDescription', id: 302, name: 'Frau302', verifyStatus: 'NONE', age: 61, age2: null, area: 'Anderswo', distance: 80, gender: 'FEMALE', avatar: { __typename: 'ImageUIData', system_image: true } } },
      ] } } } };
    }
    return null;
  };
  const fakt = (id, w) => ({
    [`f3/konto/joyclub:${id}`]: { ts: 1, by: 't', v: true }, [`f3/konto/joyclub:${id}/pf`]: { ts: 1, by: 't', v: 'joyclub' },
    [`f3/konto/joyclub:${id}/uid`]: { ts: 1, by: 't', v: String(id) }, [`f3/konto/joyclub:${id}/nick`]: { ts: 1, by: 't', v: `Frau${id}` },
    [`f3/konto/joyclub:${id}/typ`]: { ts: 1, by: 't', v: 'Frau' }, [`f3/konto/joyclub:${id}/url`]: { ts: 1, by: 't', v: `https://www.joyclub.de/profile/${id}.frau${id}.html` },
    [`f3/konto/joyclub:${id}/fig`]: { ts: 1, by: 't', v: { at: jetzt, p: [{ h: 165, w, g: 'w' }] } },
  });
  const gm = { vaf2_settings: { 'moppel.on': { v: true, src: false } }, jaf_own_type: 'Mann', sc_f3_v: 1, sc_f3_units: { ...fakt(301, 160), ...fakt(302, 140) } };
  const html = '<html><head></head><body data-session-user-id="9000"><main><div id="seite">Inhalt der Seite</div></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/member/', html, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC), 'Testhaken');
  await page.evaluate(() => window.__joy.quallenListe());
  assert.ok(await waitFor(page, () => { const h = document.getElementById('jaf-qu-liste'); return h && h.shadowRoot.querySelectorAll('.bild[data-src]').length === 1; }), 'Profildaten nachgeladen');
  const r = await page.evaluate(() => {
    const sr = document.getElementById('jaf-qu-liste').shadowRoot;
    const k = [...sr.querySelectorAll('.karte')].map((a) => ({ href: a.getAttribute('href'), nick: a.querySelector('.nick').textContent, info: a.querySelector('.info').textContent,
      ort: a.querySelector('.ort').textContent, img: a.querySelector('.bild').dataset.src || '', alter: a.querySelector('.alter').hidden ? '' : a.querySelector('.alter').textContent, bmi: a.querySelector('.bmi').textContent }));
    return { k, seite: document.getElementById('seite').style.display, inMain: document.querySelector('main').firstElementChild.id, hash: location.hash,
      klein: sr.querySelector('.klein').textContent, kopfPos: getComputedStyle(sr.querySelector('.kopf')).position,
      ortMobil: (() => { const cs = getComputedStyle(sr.querySelector('.ort')); return [cs.whiteSpace, cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp')]; })() };
  });
  assert.equal(r.inMain, 'jaf-qu-liste', 'in der Seite, nicht als Popup');
  assert.equal(r.hash, '#sc-quallen', 'eigener Verlaufseintrag, damit „Zurück“ aus dem Profil auf die Liste führt');
  assert.match(r.klein, /^vermessen \d\d\.\d\d\.$/, 'kurzes Datum, BMI steht schon oben rechts');
  assert.equal(r.kopfPos, 'sticky');
  await page.setViewportSize({ width: 400, height: 800 });
  const ort = await page.evaluate(() => { const cs = getComputedStyle(document.getElementById('jaf-qu-liste').shadowRoot.querySelector('.ort')); return [cs.whiteSpace, cs.getPropertyValue('-webkit-line-clamp')]; });
  assert.deepEqual(ort, ['normal', '2'], 'Ort mobil zweizeilig');
  assert.equal(r.seite, 'none', 'Seiteninhalt versteckt, solange die Liste offen ist');
  assert.equal(r.k.length, 2);
  assert.deepEqual(r.k.map((x) => x.nick), ['Frau301', 'Frau302'], 'höherer BMI zuerst');
  assert.equal(r.k[0].href, 'https://www.joyclub.de/profile/301.frau301.html');
  assert.match(r.k[0].info, /^44 Jahre ♀ ✔$/);
  assert.equal(r.k[0].ort, 'Teststadt · 12 km');
  assert.equal(r.k[0].img, 'https://image-user.example.de/301/480/a.jpg?cache=1', 'kleinste Fassung ab 480 px');
  assert.equal(r.k[1].img, '', 'Systembild = kein Foto, Platzhalter bleibt');
  assert.match(r.k[0].bmi, /58,8/);
  await page.evaluate(() => document.getElementById('jaf-qu-liste').shadowRoot.querySelector('.zu').click());
  assert.equal(await page.evaluate(() => [!!document.getElementById('jaf-qu-liste'), document.getElementById('seite').style.display]).then((x) => JSON.stringify(x)), '[false,""]', 'Schließen stellt die Seite wieder her');
  assert.equal(await page.evaluate(() => location.hash), '', 'Marke im Hash wieder weg');
  await ctx.close();
});
