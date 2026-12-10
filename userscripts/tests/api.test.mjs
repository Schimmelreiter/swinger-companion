// node --test userscripts/tests: Schnittstellen-Wege des großen Umbaus (0.9.0) gegen nachgebaute Antworten
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

const ok = (data) => ({ json: { code: 0, data, msg: '' } });
const sessionInfo = (membership, second = false) => ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], geo_location: { city: 'Teststadt' }, membership, secondary_location_status: second } });
const POP_HTML = '<html><head></head><body><header><a href="/inbox">Post</a></header><main></main></body></html>';   // pageKind: „normal“
const POP_GM = { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 } };              // Kontobindung schon erledigt
const HOOK_POP = 'window.__scPopTest = (x) => { window.__pop = x; };';
const HOOK_JOY = 'window.__scJoyTest = (x) => { window.__joy = x; };';
const waitFor = async (page, expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(expr)) return true; await wait(100); } return false; };

// ---------- poppen.de ----------
function poppenApi(over = {}) {
  return (path, req) => {
    const p = path.replace(/^\/v2-api\//, '');
    if (over[p]) return over[p](req);
    for (const [k, fn] of Object.entries(over)) if (k.endsWith('*') && p.startsWith(k.slice(0, -1))) return fn(req, p);
    if (path.startsWith('/v2-api/')) return ok({});
    return null;
  };
}

test('poppen mit Premium: user/info und sofort hidefootprint, ohne Umschalten', async () => {
  const api = poppenApi({
    'user/session/info': () => sessionInfo('premium'),
    'user/info/*': () => ok({ userInfo: { uid: 4242, nickname: 'Jemand', avatar: '' }, user_trait: { gender: ['m'], size: [180], weight: [80] }, hideFootprint: { timeLimit: '60', sessionId: 'hfp_test' } }),
  });
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop), 'poppen-Modul gestartet');
  assert.ok(await waitFor(page, () => window.__pop.Footprint.premium()), 'Premium erkannt');
  const n0 = calls.length;
  const r = await page.evaluate(() => window.__pop.grProbe('Jemand', { photos: 0 }));
  assert.equal(r.uid, '4242');
  const mine = calls.slice(n0).map((c) => `${c.method} ${c.path.replace('/v2-api/', '')}`);
  const iInfo = mine.indexOf('GET user/info/jemand'), iHide = mine.indexOf('POST profile/hidefootprint');
  assert.ok(iInfo >= 0 && iHide === iInfo + 1, 'hidefootprint direkt nach user/info: ' + mine.join(', '));
  assert.deepEqual(calls.slice(n0).find((c) => c.path.endsWith('profile/hidefootprint')).body, { sid: 'hfp_test' });
  assert.ok(!mine.some((x) => x.includes('wio/state') && x.startsWith('POST')), 'nicht unsichtbar geschaltet');
  await ctx.close();
});

test('poppen: Verbergen scheitert → protokolliert, danach wieder unsichtbar (kein Premium-Weg für einen Tag)', async () => {
  const api = poppenApi({
    'user/session/info': () => sessionInfo('premium'),
    'user/info/*': () => ok({ userInfo: { uid: 4243, nickname: 'Ohne' }, user_trait: {} }),          // kein hideFootprint
  });
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop && window.__pop.Footprint.premium()));
  await page.evaluate(() => window.__pop.Footprint.userInfo('Ohne'));
  assert.equal(await page.evaluate(() => window.__pop.Footprint.premium()), false);
  await ctx.close();
});

test('poppen: Beitrittsanfrage per Schnittstelle annehmen, mit Gegenprobe', async () => {
  let open = true;
  const api = poppenApi({
    'user/session/info': () => sessionInfo('free'),
    'group/attendee/specific/pending/list': () => ok({ total: open ? 1 : 0, next_page: 0, users: open ? [{ uid: 777, nickname: 'Anfrager', note: '' }] : [] }),
    'group/attendee/approve': () => { open = false; return ok(null); },
  });
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop));
  const r = await page.evaluate(() => window.__pop.decideRequest('Anfrager', true, '55'));
  assert.equal(r, 'ok');
  const c = calls.find((x) => x.path.endsWith('group/attendee/approve'));
  assert.deepEqual(c.body, { cms_id: '55', nickname: 'Anfrager' });
  assert.equal(c.query._version, '2');
  const r2 = await page.evaluate(() => window.__pop.decideRequest('Anfrager', false, '55'));
  assert.match(r2, /nicht mehr in der Liste/);
  await ctx.close();
});

test('poppen: zweiter Wohnort aus dem eigenen user/info', async () => {
  const api = poppenApi({
    'user/session/info': () => sessionInfo('free', true),
    'user/info/testnick': () => ok({ userInfo: { uid: 1001, nickname: 'TestNick', secondary_location_status: 1, secondary_location: { city: 'Zweitstadt' } } }),
  });
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop && (window.__pop.Me.get() || {}).cities && window.__pop.Me.get().cities[1] === 'Zweitstadt'));
  assert.ok(!calls.some((x) => x.path.includes('/setting/profile')), 'keine Einstellungsseite geladen');
  await ctx.close();
});

// ---------- JOYclub ----------
const JOY_HTML = '<html><head></head><body data-session-user-id="9000"><main></main></body></html>';
function joyApi(graph) {
  return (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (req.url.startsWith('https://apiv2.joyclub.com/graph/')) return { json: graph(req.body) };
    return null;
  };
}
const userList = (ids) => ({ data: { userBaseInfo: { byIdList: ids.map((id) => ({ __typename: 'PrivateUser', profile: { __typename: 'ProfileDescription', id, name: 'Nick' + id, age: 60, age2: id === 3 ? 58 : null, gender: id === 3 ? 'COUPLE' : 'MALE', onlineStatus: {} } })) } } });

test('JOYclub: Gästeliste über GraphQL, seitenweise, als Karten für parseGuest', async () => {
  const graph = (b) => {
    if (b.operationName !== 'GetEventGuestListQuery') return { data: null };
    const second = !!b.variables.pagination.after;
    const edges = second
      ? [{ node: { __typename: 'AnonymousEventGuestView', registrationGender: 'COUPLE', age: 57, agePartner: 55 } }]
      : [{ node: { __typename: 'RegularEventGuestView', guestId: 11, name: 'Gast<b>', registrationGender: 'MALE', age: 66 } },
        { node: { __typename: 'ExternalEventGuestView', registrationGender: 'FEMALE', age: 30 } }];
    return { data: { eventAttendeeAdministration: { getEventGuestsByRelevance: { __typename: 'GetEventGuestsByRelevanceResponse', guests: { edges, pageInfo: { hasNextPage: !second, endCursor: second ? 'c2' : 'c1' }, totalCount: 3 } } } } };
  };
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api: joyApi(graph), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const g = await page.evaluate(async () => { const j = window.__joy; return j.htmlToItems(await j.apiGuests('123', 'alle')).map(j.parseGuest).map(({ id, name, ages, type, anon, extern }) => ({ id, name, ages, type, anon, extern })); });
  assert.equal(g.length, 3);
  assert.deepEqual(g[0], { id: '11', name: 'Gast<b>', ages: [66], type: 'Mann', anon: false, extern: false });
  assert.equal(g[1].extern, true); assert.equal(g[1].type, 'Frau');
  assert.equal(g[2].anon, true); assert.equal(g[2].type, 'Paar'); assert.deepEqual(g[2].ages, [57, 55]);
  const q = calls.filter((c) => c.url.startsWith('https://apiv2.joyclub.com/graph/'));
  assert.equal(q.length, 2); assert.equal(q[1].body.variables.pagination.after, 'c1');
  await ctx.close();
});

test('JOYclub: eigene Events für den Kalender über GraphQL (GetEventsOfUserQuery), sonst null', async () => {
  let antwort = { data: { eventAttendeeAdministration: { getProfileEvents: { __typename: 'ProfileEventList', list: [{ eventId: 111, title: 'A' }, { eventId: 222, title: 'B' }] } } } };
  const graph = (b) => (b.operationName === 'GetEventsOfUserQuery' ? antwort : { data: null });
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api: joyApi(graph), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const a = await page.evaluate(async () => [...(await window.__joy.jcEigeneEvents('4711'))].sort());
  assert.deepEqual(a, ['111', '222']);
  const q = calls.filter((c) => c.url.startsWith('https://apiv2.joyclub.com/graph/') && c.body.operationName === 'GetEventsOfUserQuery');
  assert.deepEqual(q[0].body.variables, { userId: 4711, ageRestriction: 'FSK18', timezone: 'Europe/Berlin' });
  antwort = { errors: [{ message: 'nope' }] };
  assert.equal(await page.evaluate(() => window.__joy.jcEigeneEvents('4711')), null, 'unlesbar → null (dann wird nichts gesendet)');
  await ctx.close();
});

test('JOYclub: Profilbesucher über GraphQL, Namen über getUserListByIdList, nichts als gelesen markiert', async () => {
  const graph = (b) => {
    if (b.operationName === 'GetMyJoyVisitors') return { data: { profileVisiting: { visitors: { list: { __typename: 'ProfileVisitorList', items: { edges: [
      { node: { visitTime: new Date().toISOString(), visitingUser: { __typename: 'ProfileVisitingUser', id: 3 } } },
      { node: { visitTime: new Date().toISOString(), visitingUser: { __typename: 'AnonymizedPrivateProfileVisitingUser' } } },
      { node: { visitTime: new Date().toISOString(), visitingUser: { __typename: 'ProfileVisitingUser', id: 4 } } }], pageInfo: { hasNextPage: false, endCursor: 'x' } } } } } } };
    if (b.operationName === 'getUserListByIdList') return userList(b.variables.idList);
    return { data: null };
  };
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api: joyApi(graph), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const l = await page.evaluate(() => window.__joy.apiMyJoy('Besucher', 1000, ''));
  assert.deepEqual(l.map((x) => [x.id, x.name, x.gender, x.type, x.ages.join('+')]), [['3', 'Nick3', '3', 'Paar', '60+58'], ['4', 'Nick4', '1', 'Mann', '60']]);
  assert.ok(l.every((x) => /^\/profile\/\d+\.nick\d+\.html$/.test(x.path) && x.day));
  assert.ok(!calls.some((c) => c.body && /Perform|MarkLikesAsRead/.test(c.body.operationName || '')));
  await ctx.close();
});

test('JOYclub: Gruppenmitglieder über GroupMemberIds', async () => {
  const graph = (b) => {
    if (b.operationName === 'GroupMemberIds') return { data: { group: { result: { group_members: { result: { totalCount: 2, pageInfo: { hasNextPage: false, endCursor: 'e' }, edges: [{ node: { profile: { result: { identifier: 3 } } } }, { node: { profile: { result: { identifier: 4 } } } }] } } } } } };
    if (b.operationName === 'getUserListByIdList') return userList(b.variables.idList);
    return { data: null };
  };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api: joyApi(graph), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const r = await page.evaluate(() => window.__joy.readGroupMembers({ gid: '77', name: 'Testgruppe' }, { stop: () => false, say: () => {}, prog: () => {}, beat: () => {} }));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.members.map((m) => [m.name, m.type]).sort(), [['Nick3', 'Paar'], ['Nick4', 'Mann']]);
  const noGid = await page.evaluate(() => window.__joy.readGroupMembers({ name: 'X' }, { stop: () => false, say: () => {}, prog: () => {}, beat: () => {} }));
  assert.match(noGid.error, /Gruppen-ID/);
  await ctx.close();
});

test('JOYclub: Gästekarten mit Bild über guests_scroll_data, seitenweise bis nichts Neues kommt', async () => {
  const card = (id) => `<li class="date_card"><a class="card" href="https://www.joyclub.de/my/${id}.nick${id}.html"><img class="core-img" data-src="https://image-user.example/u${id}.jpg" src="/img/_.gif"><strong>Nick${id}</strong><div class="user_card_footer_line_one">5${id % 10} Jahre <j-gender-icon universal-gender="1"></j-gender-icon></div></a></li>`;
  const html = '<html><head></head><body data-session-user-id="9000"><div data-cache-killer="abcdef0123456789abcdef0123456789abcdef01"></div><main></main></body></html>';
  const api = (path, req) => {
    if (path !== '/event/guests_scroll_data') return null;
    const d = JSON.parse(new URLSearchParams(req.body).get('data'));
    const els = d.page === 1 ? [card(1), card(2)] : d.page === 2 ? [card(3)] : [card(3)];
    return { json: { status_code: 200, content: { elements: els, page: d.page } } };
  };
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/event/123.party.html', html, api, init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const r = await page.evaluate(async () => { const it = window.__joy.htmlToItems(await window.__joy.scrollGuests('123')); return it.map((li) => [window.__joy.parseGuest(li).id, li.querySelector('img').getAttribute('data-src')]); });
  assert.deepEqual(r.map((x) => x[0]), ['1', '2', '3']);
  assert.match(r[0][1], /u1\.jpg/);
  const q = calls.filter((c) => c.path === '/event/guests_scroll_data');
  assert.equal(q.length, 3);
  assert.equal(new URLSearchParams(q[0].body).get('cache_killer'), 'abcdef0123456789abcdef0123456789abcdef01');
  await ctx.close();
});

test('JOYclub: Veranstaltungen eines Clubs – AWO und Verteilung nur für bekannte Partys, ohne Abruf', async () => {
  const card = (id) => `<a class="organiser-event-card" href="https://www.joyclub.de/event/${id}.party.html"><j-card><div class="organiser-event-card__header"><span class="organiser-event-card__title">P${id}</span></div>
    <div class="organiser-event-card__info"></div><div class="organiser-event-card__guest-count"><span class="organiser-event-card__text">300 Gäste</span></div></j-card></a>`;
  const html = `<html><head></head><body data-session-user-id="9000"><main><div class="profile_content_main"><div class="organiser-event-list">${card(111)}${card(222)}${card(333)}</div></div></main></body></html>`;
  const gm = { jaf_events: { 111: { awo: 12.5, awoTs: 1, gv: { f: 10, p: 20, m: 70, n: 100, ts: 1 } }, 222: { name: 'bekannt ohne Werte' } } };
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/club/veranstaltungen/2030474-archive.club.html', html, gm, api: joyApi(() => ({ data: null })), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!document.querySelector('.jaf-awo-badge')));
  const r = await page.evaluate(() => [...document.querySelectorAll('a.organiser-event-card')].map((a) => [a.querySelector('.jaf-awo-badge')?.textContent || '', a.querySelector('.jaf-gv-line')?.textContent || '']));
  assert.deepEqual(r[0], ['AWO 12,5 %', '♀ 10 % · ⚤ 20 % · ♂ 70 %']);
  assert.deepEqual(r[1], ['', ''], 'bekannt, aber ohne Werte'); assert.deepEqual(r[2], ['', ''], 'unbekannte Party');
  assert.equal(calls.filter((c) => /\/event\/|graph/.test(c.url)).length, 0, 'kein Abruf von Partys');
  await ctx.close();
});

test('JOYclub: Geschlechterverteilung als Kreise wie in der JOYCE-App (Größe, Überlappung, Stapel, Farben)', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html: JOY_HTML, api: joyApi(() => ({ data: null })), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const r = await page.evaluate(() => {
    const box = document.createElement('div'); document.body.append(box);
    box.innerHTML = window.__joy.gvKreiseHtml({ f: 10, p: 40, m: 50, n: 100 });
    const k = [...box.querySelectorAll('.jaf-gv-kreise > div')].map((d) => { const b = d.getBoundingClientRect(); const cs = getComputedStyle(d); return { w: +b.width.toFixed(1), x: +b.left.toFixed(1), z: +cs.zIndex, bg: cs.backgroundColor, t: d.textContent }; });
    const svg = [...box.querySelectorAll('.jaf-gv-kreise svg')].map((x) => [+x.getAttribute('width').replace('px', ''), +x.getAttribute('height').replace('px', '')]);
    box.innerHTML = window.__joy.gvKreiseHtml({ f: 10, p: 40, m: 50, n: 100 }, 0, 'https://www.joyclub.de/event/5.x.html');
    const links = [...box.querySelectorAll('.jaf-gv-kreise > a')].map((x) => x.href);
    box.innerHTML = window.__joy.gvKreiseHtml({ f: 0, p: 0, m: 100, n: 1 });
    const eins = box.querySelectorAll('.jaf-gv-kreise > div').length;
    box.innerHTML = window.__joy.gvKreiseHtml({ f: 10, p: 40, m: 50, n: 100 }, 150);
    const ks = [...box.querySelectorAll('.jaf-gv-kreise > div')].map((d) => d.getBoundingClientRect());
    const klein = ks[ks.length - 1].right - ks[0].left;
    return { k, svg, links, eins, leer: window.__joy.gvKreiseHtml({ f: 0, p: 0, m: 0, n: 0 }), klein };
  });
  assert.deepEqual(r.k.map((x) => x.w), [78.5, 119, 132.5], '65 + 1,35 je Prozentpunkt');
  assert.equal(+(r.k[1].x - (r.k[0].x + r.k[0].w)).toFixed(1), -20, '20 px Überlappung');
  assert.ok(r.k[0].z > r.k[1].z && r.k[1].z > r.k[2].z, 'kleinster Wert oben');
  assert.deepEqual(r.k.map((x) => x.bg), ['rgba(161, 26, 23, 0.64)', 'rgba(197, 26, 27, 0.64)', 'rgba(255, 133, 51, 0.64)']);
  assert.deepEqual(r.k.map((x) => x.t), ['10%', '40%', '50%']);
  assert.deepEqual(r.svg, [[9.1, 14], [16, 16], [14, 14]], 'Symbole der App in ihren Maßen (auf 0,1 px)');
  assert.deepEqual(r.links, ['https://www.joyclub.de/event/5.x.html#jaf-gaeste=w', 'https://www.joyclub.de/event/5.x.html#jaf-gaeste=p', 'https://www.joyclub.de/event/5.x.html#jaf-gaeste=m']);
  assert.equal(r.eins, 1, '0 % = kein Kreis'); assert.equal(r.leer, '');
  assert.ok(Math.abs(r.klein - 150) < 1, 'auf verfügbare Breite verkleinert');
  await page.evaluate(() => { document.body.style.background = '#1b1c1f'; document.body.innerHTML = '<div id="b" style="padding:20px;display:inline-block"></div>'; document.getElementById('b').innerHTML = window.__joy.gvKreiseHtml({ f: 10, p: 40, m: 50, n: 100 }); });
  await page.locator('#b').screenshot({ path: process.env.GV_SHOT || '/tmp/gv.png' });
  await ctx.close();
});

test('JOYclub: Party-Seite mit #jaf-gaeste=p öffnet den Reiter „Paare“ der Gästeliste', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><main><div id="guest_list"><ul class="nav-pills"><li><a href="#guest_alle">Alle (3)</a></li><li><a href="#guest_p" onclick="window.__geklickt=this.getAttribute(\'href\');return false">Paare (1)</a></li></ul></div></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/event/5.x.html#jaf-gaeste=p', html, api: joyApi(() => ({ data: null })), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => window.__geklickt === '#guest_p'), 'Reiter angeklickt');
  assert.equal(await page.evaluate(() => location.hash), '');
  await ctx.close();
});

test('poppen in der App (kontobindung: false): fremder Besitzer wird still ersetzt, keine Sperre', async () => {
  const api = poppenApi({ 'user/session/info': () => sessionInfo('premium') });
  const gm = { vaf2_owner: { uid: '999', nick: 'Alt', seit: 1 } };
  const host = "window.__scHost = { name: 'JOY+', massenScans: false, kontobindung: false };";
  const { page, ctx, store } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm, api, init: host + HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop && window.__pop.Owner.state !== 'unknown'), 'Kontobindung geprüft');
  assert.equal(await page.evaluate(() => window.__pop.Owner.state), 'ok');
  assert.ok(await waitFor(page, () => true) && store.vaf2_owner && store.vaf2_owner.uid === '1001' && store.vaf2_owner.nick === 'TestNick', JSON.stringify(store.vaf2_owner));
  assert.equal(await page.evaluate(() => !!document.getElementById('vaf-owner-off')), false, 'kein roter Hinweis');
  await ctx.close();
});

test('poppen im Browser (ohne Schalter): fremder Besitzer sperrt wie bisher', async () => {
  const api = poppenApi({ 'user/session/info': () => sessionInfo('premium') });
  const { page, ctx, store } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: { vaf2_owner: { uid: '999', nick: 'Alt', seit: 1 } }, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!document.getElementById('vaf-owner-off')), 'roter Hinweis');
  assert.equal(await page.evaluate(() => !!window.__pop), false, 'Skript bleibt aus');
  assert.equal(store.vaf2_owner.uid, '999');
  await ctx.close();
});

test('JOYclub: von GraphQL gesperrte Party → Gästeliste über die Webseite (guests_scroll_data)', async () => {
  const graph = (b) => (b.operationName === 'GetEventGuestListQuery'
    ? { data: { eventAttendeeAdministration: { getEventGuestsByRelevance: { __typename: 'EventAccessRestrictedByAge', message: 'gesperrt' } } } } : { data: null });
  const karte = (id, name, alter, g) => `<li class="date_card"><a class="card normal" href="https://www.joyclub.de/my/${id}.${name.toLowerCase()}.html"><strong>${name}</strong><div class="user_card_footer_line_one"><span>${alter} Jahre <j-gender-icon universal-gender="${g}"></j-gender-icon></span></div></a></li>`;
  const seiten = { 1: [karte(11, 'Anna', 40, 2), karte(12, 'Bert', 50, 1)], 2: [karte(13, 'Cara', 30, 2)], 3: [] };
  const base = joyApi(graph);
  const api = (path, req) => {
    if (path === '/event/guests_scroll_data') {
      const d = JSON.parse(new URLSearchParams(req.body).get('data'));
      return { json: { status_code: 200, content: { elements: seiten[d.page] || [], page: d.page } } };
    }
    return base(path, req);
  };
  const html = JOY_HTML.replace('<main>', '<main><div data-cache-killer="ck1"></div>');
  const { page, ctx, calls } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, init: HOOK_JOY });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const g = await page.evaluate(async () => { const j = window.__joy; return j.htmlToItems(await j.apiGuests('123', 'alle')).map(j.parseGuest).map(({ id, name, ages, type }) => ({ id, name, ages, type })); });
  assert.deepEqual(g.map((x) => x.name), ['Anna', 'Bert', 'Cara']);
  assert.deepEqual(g[0], { id: '11', name: 'Anna', ages: [40], type: 'Frau' });
  assert.ok(calls.some((c) => c.path === '/event/guests_scroll_data'));
  await ctx.close();
});

test('poppen mobil: Nick in richtiger Schreibweise, Typ und Alter aus der Überschrift (nicht aus der eigenen Kopfzeile)', async () => {
  const api = poppenApi({ 'user/session/info': () => sessionInfo('premium') });
  const html = '<html><head></head><body><header><a href="/inbox">Post</a><div><span>TestNick</span><div>Mann &middot; 51 Jahre &middot; 1 km</div></div></header>'
    + '<main><h1><div class="S9U2mZ"><span>SizeQueenAC</span><span class="l1a5kH"><svg></svg></span><div class="wP3kQ4"><span class="ggpmlG">Frau &middot; 48 Jahre &middot; Teststadt, 1 km</span></div></div></h1><div class="MUCgIb"><div>Suche nach …</div><button>Nachricht senden</button></div></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/p/sizequeenac', html, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop));
  const pi = await page.evaluate(() => { const x = window.__pop.profileHeaderInfo(); return { nick: x.nick, desc: x.desc }; });
  assert.equal(pi.nick, 'SizeQueenAC');
  assert.match(pi.desc, /Frau · 48 Jahre/);
  await ctx.close();
});

test('poppen mobil (/me): Fickliste, Scan und Einstellungen in der Liste um „Profil bearbeiten“', async () => {
  const api = poppenApi({ 'user/session/info': () => sessionInfo('premium') });
  const html = '<html><head></head><body><main><ul class="ant-list-items">'
    + '<li class="ant-list-item"><a class="df-link-inherit" href="/setting/profile"><div class="ant-list-item-meta"><h4 class="ant-list-item-meta-title">Profil bearbeiten</h4></div></a></li>'
    + '<li class="ant-list-item"><a class="df-link-inherit" href="/setting/account"><div class="ant-list-item-meta"><h4 class="ant-list-item-meta-title">Konto</h4></div></a></li>'
    + '</ul></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/me', html, gm: POP_GM, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!document.getElementById('vaf-pm-fick') && !!document.getElementById('vaf-pm-conf')), 'Einträge auf /me');
  const texte = await page.evaluate(() => [...document.querySelectorAll('ul.ant-list-items > *')].map((x) => x.textContent.trim()));
  assert.ok(texte.indexOf('Fickliste') < texte.indexOf('Profil bearbeiten') && texte.indexOf('Poppen+-Einstellungen') === texte.indexOf('Profil bearbeiten') + 1, texte.join(' | '));
  await ctx.close();
});

test('JOYclub „Meine Events“ mobil: AWO auf der sichtbaren Karte, eigene Zeile unter Teilnehmern und Verteilung', async () => {
  const karte = (id) => `<div class="card-list-ui-list-item event-card-ui" data-element-id="${id}"><a class="card-ui-link" href="https://www.joyclub.de/event/${id}.party.html"></a>
    <div class="card-ui-information"><div class="line-one ellipsis"><div class="event-card-clubname ellipsis">Club</div><span title="Personen">59 Teilnehmer</span></div><div class="line-two"></div></div></div>
    <div class="card-list-ui-list-item event-card-ui card-ui-detail-container" data-element-id="${id}" style="display:none"><a class="guest_list_link" href="https://www.joyclub.de/event/${id}.party.html"><span class="mivi_attending_persons">59 Personen angemeldet.</span></a></div>`;
  const html = `<html><head></head><body data-session-user-id="9000"><main><div><div class="btn-group"><button class="button_past_events">Vergangene</button></div></div><section data-date="20.12.2026">${karte(111)}${karte(222)}</section></main></body></html>`;
  const gm = { jaf_owner: { uid: '9000', nick: 'Ich', seit: 1 }, jaf_events: { 111: { awo: 12.3, awoTs: Date.UTC(2026, 11, 7, 12), gv: { f: 10, p: 20, m: 70, n: 100, ts: 1 } } } };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/dates_partys/events/registrations/', html, gm, api: joyApi(() => ({ data: null })), init: HOOK_JOY });
  assert.ok(await waitFor(page, () => document.querySelectorAll('.jaf-reg-awo-zeile').length === 2));
  const r = await page.evaluate(() => [...document.querySelectorAll('.event-card-ui:not(.card-ui-detail-container)')].map((it) => {
    const info = it.querySelector('.card-ui-information');
    return [[...info.children].map((c) => c.className.split(' ')[0]), it.querySelector('.jaf-reg-awo-zeile .jaf-reg-awo').textContent];
  }));
  assert.deepEqual(r[0][0], ['line-one', 'jaf-gv-line', 'jaf-reg-awo-zeile', 'line-two']);
  assert.equal(r[0][1], 'AWO 12,3 %', '0.14.12: ohne Zeitpunkt');
  assert.deepEqual(r[1], [['line-one', 'jaf-reg-awo-zeile', 'line-two'], 'AWO –']);
  assert.equal(await page.evaluate(() => document.querySelector('.line-one').textContent.includes('59 Teilnehmer') && !document.querySelector('.line-one .jaf-reg-awo')), true, 'Teilnehmerzeile unverändert');
  await ctx.close();
});

test('poppen: böse Popsters – fehlende Nicks ersetzen eine Nick-Liste nicht durch IDs', async () => {
  const api = poppenApi({ 'user/session/info': () => sessionInfo('free') });
  const gm = { ...POP_GM, vaf2_evil_ids: ['11', '22'], vaf2_evil_names: {} };
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm, api, init: HOOK_POP });
  assert.ok(await waitFor(page, () => !!window.__pop));
  const r = await page.evaluate(() => {
    const p = window.__pop, s = JSON.parse(JSON.stringify(p.S()));
    s.expert.evil = ['Anna', 'Bert']; p.saveSettings(s);
    p.buildEvilList();
    const blieb = p.S().expert.evil.slice();
    p.G.set('evil_names', { 11: 'Anna', 22: 'Bert' }); p.buildEvilList();
    const mitNamen = p.S().expert.evil.slice();
    const t = JSON.parse(JSON.stringify(p.S())); t.expert.evil = []; p.saveSettings(t);
    p.G.set('evil_names', {}); p.buildEvilList();
    return { blieb, mitNamen, leer: p.S().expert.evil.slice() };
  });
  assert.deepEqual(r.blieb, ['Anna', 'Bert'], 'Nick-Liste bleibt ohne bekannte Nicks');
  assert.deepEqual(r.mitNamen, ['Anna', 'Bert']);
  assert.deepEqual(r.leer, ['11', '22'], 'leere Liste darf mit IDs gefüllt werden');
  await ctx.close();
});
