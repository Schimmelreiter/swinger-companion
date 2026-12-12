// node --test userscripts/tests: Ausblenden (SC.Ausblenden, 0.14.1) – Regeln, Aktionen je Plattform, Leiste, Einklappen,
// Umstellung der visuellen Einstufung, ClubMail-Aufräumen im Hintergrund
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });
const HOOK = 'window.__scTest = (SC) => { window.__SC = SC; }; window.__scJoyTest = (x) => { window.__joy = x; };';
const waitFor = async (page, expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(expr)) return true; await wait(100); } return false; };
const VISUELL = { 'groups.m.visual': { v: true, src: false }, 'groups.w.visual': { v: true, src: false }, 'groups.p.visual': { v: true, src: false } };

test('Werkswerte: visuelle Einstufung aus, Ausblenden an (Gästelisten aus); bestehende Installation behält „an“', async () => {
  const neu = await openPage(browser, { url: 'https://xhamster.com/', init: HOOK });
  assert.ok(await waitFor(neu.page, () => !!window.__SC));
  const r1 = await neu.page.evaluate(() => { const s = window.__SC.Regeln.load(); return { v: ['m', 'w', 'p'].map((g) => s.groups[g].visual), e: window.__SC.Ausblenden.einstellung('joyclub') }; });
  assert.deepEqual(r1.v, [false, false, false]);
  assert.deepEqual(r1.e, { besucher: true, likes: true, suche: true, gaeste: false, gruppen: true, nachrichten: 'ausblenden', kommentare: 'ausblenden', sonst: true });
  await neu.ctx.close();
  // bestehend: alte Daten, visuelle Einstufung nie geändert (Werkswert war „an“); Frauen selbst ausgeschaltet
  const alt = await openPage(browser, { url: 'https://xhamster.com/', init: HOOK, gm: { jaf_accounts: {}, vaf2_settings: { 'groups.w.visual': { v: false, src: true } } } });
  assert.ok(await waitFor(alt.page, () => !!window.__SC));
  const r2 = await alt.page.evaluate(() => { const s = window.__SC.Regeln.load(); return ['m', 'w', 'p'].map((g) => s.groups[g].visual); });
  assert.deepEqual(r2, [true, false, true]);
  await alt.ctx.close();
});

test('Urteil, Aktionen je Plattform, Leiste und Einklappen', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', init: HOOK, gm: { sc_umst_visuell: 1, vaf2_settings: { 'groups.m.visual': { v: true, src: false } } } });
  assert.ok(await waitFor(page, () => !!window.__SC));
  const r = await page.evaluate(() => {
    const A = window.__SC.Ausblenden;
    const u = {
      opa: A.urteil({ gk: 'm', ages: [60] }, 'xhamster'), jung: A.urteil({ gk: 'm', ages: [40] }, 'xhamster'),
      frauOhneVisuell: A.urteil({ gk: 'w', ages: [70] }, 'xhamster'), geschuetzt: A.urteil({ gk: 'm', ages: [60] }, 'xhamster', 'suche', undefined, true),
      unbekannt: A.urteil({ gk: 'm', ages: [] }, 'xhamster'),
    };
    const ak = {
      joyPk: A.aktion('joyclub', 'lesen_papierkorb'), ernPk: A.aktion('eronity', 'papierkorb'), popLoesch: A.aktion('poppen', 'lesen_loeschen'),
      xhLoesch: A.aktion('xhamster', 'loeschen'), nur: A.aktion('joyclub', 'ausblenden'),
    };
    document.body.innerHTML = '<main><ul id="l"><li>a</li><li>b</li><li>c</li></ul><ul id="g"><li>x</li></ul><ol id="k"><li id="c1">alt</li><li id="c2">Antwort</li></ol></main>';
    const lis = [...document.querySelectorAll('#l li')];
    const ein = [{ el: lis[0], gk: 'm', weg: true }, { el: lis[1], gk: null, weg: false }, { el: lis[2], gk: 'p', weg: true }];
    const n = A.liste('xhamster', 'suche', ein, { ort: document.getElementById('l') });
    const leiste = document.getElementById('sc-ab-suche');
    const vorher = { n, text: leiste.textContent, disp: lis.map((x) => x.style.display) };
    leiste.querySelector('button').click();
    const offen = { text: leiste.textContent, disp: lis.map((x) => x.style.display), mark: lis[0].classList.contains('sc-ab-zeig') };
    // Gästelisten: Werkswert aus → nichts ausgeblendet, keine Leiste
    const g = document.querySelector('#g li');
    const ng = A.liste('xhamster', 'gaeste', [{ el: g, gk: 'm', weg: true }], { ort: document.getElementById('g') });
    // Kommentarbaum: einzeln einklappen, Antwort bleibt
    A.einklappen(document.getElementById('c1'), 'm');
    const k = { zeile: document.querySelector('.sc-ab-zu span').textContent, c1: document.getElementById('c1').style.display, c2: document.getElementById('c2').style.display };
    document.querySelector('.sc-ab-zu button').click();
    k.auf = document.getElementById('c1').style.display;
    return { u, ak, vorher, offen, gaeste: { n: ng, disp: g.style.display, leiste: !!document.getElementById('sc-ab-gaeste') }, k };
  });
  assert.deepEqual(r.u, { opa: true, jung: false, frauOhneVisuell: false, geschuetzt: false, unbekannt: false });
  assert.deepEqual(r.ak.joyPk, { lesen: true, weg: 'papierkorb' });
  assert.deepEqual(r.ak.ernPk, { lesen: false, weg: 'loeschen' }, 'EroNity: Papierkorb wie Löschen');
  assert.deepEqual(r.ak.popLoesch, { lesen: true, weg: 'loeschen' }, 'Poppen: Löschen entfernt die ganze Unterhaltung');
  assert.deepEqual(r.ak.xhLoesch, { lesen: false, weg: 'loeschen' });
  assert.deepEqual(r.ak.nur, { lesen: false, weg: '' });
  assert.equal(r.vorher.n, 2);
  assert.equal(r.vorher.text, 'xHamster+: 1 Opa, 1 Geronto-Paar ausgeblendetEinblenden');
  assert.deepEqual(r.vorher.disp, ['none', '', 'none']);
  assert.deepEqual(r.offen.disp, ['', '', '']);
  assert.equal(r.offen.mark, true);
  assert.match(r.offen.text, /eingeblendetAusblenden$/);
  assert.deepEqual(r.gaeste, { n: 0, disp: '', leiste: false });
  assert.deepEqual([r.k.zeile, r.k.c1, r.k.c2, r.k.auf], ['Kommentar von einem Opa eingeklappt', 'none', '', '']);
  await ctx.close();
});

test('JOY+: ClubMails von Opas im Hintergrund lesen und in den Papierkorb; mit eigener Nachricht, Kontakt oder jung bleibt alles', async () => {
  const aufrufe = [], latest = [];
  const ich = 9000;
  const nutzer = (id, alter, extra = {}) => ({ id, age: alter, age2: null, gender: { universal_gender: 1 }, name: 'N' + id, profile_url: `https://www.joyclub.de/profile/${id}.n${id}.html`, is_contact: false, is_deleted: false, ...extra });
  const konv = (cid, u, extra = {}) => ({ conversation_id: cid, conversation_type: 'P', is_archive: false, sort_time: Math.floor(Date.now() / 1000), unread_message_count: 1, last_message_id: 'm-' + cid, user_list: [u], ...extra });
  const liste = [konv('c1', nutzer(11, 62)), konv('c2', nutzer(12, 64)), konv('c3', nutzer(13, 30)), konv('c4', nutzer(14, 66, { is_contact: true }))];
  const api = (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    const roh = req.body && typeof req.body === 'object' ? req.body.data : typeof req.body === 'string' ? new URLSearchParams(req.body).get('data') : null;
    const data = roh ? JSON.parse(roh) : {};
    if (path.startsWith('/clubmailv3/') || path.startsWith('/users/') || req.url.startsWith('https://apiv2.joyclub.com/')) aufrufe.push([req.method, path, data.conversation_id || '', data.archive]);
    if (path === '/clubmailv3/get_latest_message_list_of_conversation') latest.push([data.conversation_id, data.offset_message_id, data.inclusive]);
    if (path === '/clubmailv3/get_conversation_list') return { json: { status_code: 200, content: { conversation_list: liste, page_down_parameter: null } } };
    if (path === '/clubmailv3/get_latest_message_list_of_conversation') return { json: { status_code: 200, content: { message_list: data.conversation_id === 'c2' ? [{ from_user_id: 12 }, { from_user_id: ich }] : [{ from_user_id: 11 }] } } };
    if (path.startsWith('/clubmailv3/')) return { json: { status_code: 200, content: {} } };
    return null;
  };
  const html = `<html><head></head><body data-session-user-id="${ich}"><div data-cache-killer="ck1"></div><main></main></body></html>`;
  const gm = { vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.joyclub.nachrichten': { v: 'lesen_papierkorb', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC));
  const r = await page.evaluate(async () => ({ bedarf: window.__joy.joyBedarf(), erg: await window.__joy.joyAufraeumen({ stop: () => false }) }));
  assert.ok(r.bedarf.includes('Aufräumen'));
  assert.deepEqual(r.erg, { n: 1 });
  const aktionen = aufrufe.filter(([, p]) => /read_conversation|switch_archive|clubmail-conversations/.test(p));
  assert.deepEqual(aktionen, [['POST', '/clubmailv3/read_conversation', 'c1', undefined], ['POST', '/clubmailv3/switch_archive_conversation', 'c1', true]]);
  // 0.14.6: ab der letzten Nachricht lesen (sonst liefert JOYclub bei ungelesenen nichts)
  assert.deepEqual(latest.find((x) => x[0] === 'c1'), ['c1', 'm-c1', true]);
  await ctx.close();
});

test('JOY+: Direkt Löschen über die Schnittstelle apiv2', async () => {
  const aufrufe = [];
  const api = (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (req.url.startsWith('https://apiv2.joyclub.com/')) { aufrufe.push([req.method, path]); return { json: {} }; }
    if (path === '/clubmailv3/get_conversation_list') return { json: { status_code: 200, content: { conversation_list: [{ conversation_id: 'cm-1', conversation_type: 'P', is_archive: true, sort_time: 1, unread_message_count: 0, last_message_id: 'x', user_list: [{ id: 21, age: 70, gender: { universal_gender: 1 }, name: 'N21', profile_url: 'https://www.joyclub.de/profile/21.n21.html' }] }] } } };
    if (path === '/clubmailv3/get_latest_message_list_of_conversation') return { json: { status_code: 200, content: { message_list: [] } } };
    if (path.startsWith('/clubmailv3/')) { aufrufe.push(['POST', path]); return { json: { status_code: 200, content: {} } }; }
    return null;
  };
  const html = '<html><head></head><body data-session-user-id="9000"><div data-cache-killer="ck1"></div><main></main></body></html>';
  const gm = { vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.joyclub.nachrichten': { v: 'loeschen', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy));
  await page.evaluate(() => window.__joy.joyAufraeumen({ stop: () => false }));
  assert.deepEqual(aufrufe.filter(([m]) => m === 'DELETE'), [['DELETE', '/users/9000/clubmail-conversations/cm-1']], 'auch aus dem Papierkorb löschen');
  assert.equal(aufrufe.some(([, p]) => /read_conversation|switch_archive/.test(p)), false);
  await ctx.close();
});

test('JOY+: Profilbesucher – Opas ausgeblendet, Leiste über dem Raster, Zählkarte bleibt erste Karte, Fickliste bleibt', async () => {
  const karte = (id, g, a, a2 = '') => `<li><a href="https://www.joyclub.de/profile/${id}.n${id}.html"><j-member-card universal-gender="${g}" user-name="N${id}" age="${a}"${a2 ? ` age2="${a2}"` : ''}></j-member-card></a></li>`;
  const html = '<html><head></head><body data-session-user-id="9000"><main><div class="card-grid-container" style="display:grid"><aside>Zähler</aside><ul class="card-grid-container-list">' +
    karte(1, 1, 25) + karte(2, 1, 61) + karte(3, 3, 55, 58) + karte(4, 1, 70) + karte(5, 2, 45) + '</ul></div></main></body></html>';
  const gm = { sc_umst_visuell: 1, vaf2_settings: VISUELL,
    sc_f3_units: { 'f3/ich/i:a': { ts: 1, by: 't', v: true }, 'f3/person/p:x': { ts: 1, by: 't', v: true }, 'f3/konto/joyclub:4': { ts: 1, by: 't', v: true },
      'f3/konto/joyclub:4/person/p:x': { ts: 1, by: 't', v: true }, 'f3/eintrag/i:a/p:x': { ts: 1, by: 't', v: true }, 'f3/eintrag/i:a/p:x/status': { ts: 1, by: 't', v: 'want' } }, sc_f3_v: 1 };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/my_joy/visitors/', html, gm, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!document.getElementById('sc-ab-besucher')), 'Leiste erscheint');
  const r = await page.evaluate(() => ({
    weg: [...document.querySelectorAll('ul li')].map((li) => li.style.display === 'none'),
    leisteVorRaster: document.getElementById('sc-ab-besucher').nextElementSibling.className,
    ersteKarte: document.querySelector('.card-grid-container').firstElementChild.tagName,
    text: document.getElementById('sc-ab-besucher').querySelector('span').textContent,
  }));
  assert.deepEqual(r.weg, [false, true, true, false, false], 'Konto 4 steht in der Fickliste');
  assert.equal(r.leisteVorRaster, 'card-grid-container');
  assert.equal(r.ersteKarte, 'ASIDE');
  assert.equal(r.text, 'JOYclub+: 1 Opa, 1 Geronto-Paar ausgeblendet');
  await ctx.close();
});

test('Poppen: Unterhaltungen von Opas löschen (ganze Unterhaltung, auch schon ausgeblendete); gelöschte, eigene und junge bleiben', async () => {
  const aufrufe = [];
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const gr = (id, uid, alter, extra = {}) => ({ group_id: id, group_type: 1, unread_count: 1, last_updated: Math.floor(Date.now() / 1000), mine_status: 4, group_data: { uid, nickname: 'N' + uid, gender: ['m'], age: [alter] }, ...extra });
  const liste = [gr('g1', 11, 62), gr('g2', 12, 64), gr('g3', 13, 30), gr('g4', 14, 66, { mine_status: 1 }), gr('g5', 15, 67, { mine_status: 2 })];
  const api = (path, req) => {
    const p = path.replace(/^\/v2-api\//, '');
    if (!path.startsWith('/v2-api/')) return null;
    if (p.startsWith('messenger/')) aufrufe.push([p, req.body && req.body.group_id]);
    if (p === 'user/session/info') return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } });
    if (p === 'messenger/group/list') return ok({ list: liste, next: 0 });
    if (p === 'messenger/message/list') return ok({ list: req.body.group_id === 'g2' ? [{ author: 12 }, { author: 1001 }] : [{ author: 11 }] });
    return ok({});
  };
  const html = '<html><head></head><body><header><a href="/inbox">Post</a></header><main></main></body></html>';
  const gm = { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 }, vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.poppen.nachrichten': { v: 'lesen_loeschen', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html, api, gm, init: 'window.__scPopTest = (x) => { window.__pop = x; };' });
  assert.ok(await waitFor(page, () => !!window.__pop));
  await wait(500);
  aufrufe.length = 0;
  const r = await page.evaluate(() => window.__pop.popAufraeumen({ stop: () => false }));
  assert.deepEqual(r, { n: 2 });
  const aktionen = aufrufe.filter(([p]) => /read\/toggle|hide\/toggle|group\/delete/.test(p));
  assert.deepEqual(aktionen, [['messenger/group/read/toggle', 'g1'], ['messenger/group/delete', 'g1'], ['messenger/group/read/toggle', 'g5'], ['messenger/group/delete', 'g5']]);
  assert.equal(aufrufe.some(([p, g]) => p === 'messenger/message/list' && g === 'g4'), false, 'schon gelöscht: nicht einmal den Verlauf abrufen');
  await ctx.close();
});

test('Push der App (pushPruefen): JOYclub – höchste Stufe unterdrückt, Kontakt/jung/ohne Alter/Kategorie aus/Opa-Schutz aus nicht', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><div data-cache-killer="ck1"></div><main></main></body></html>';
  const api = (path) => (path === '/webauth/access_token' ? { json: { status_code: 200, content: { access_token: 'tok' } } } : null);
  const gm = { vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.joyclub.besucher': { v: false, src: true } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC && !!window.__SC.Push.pruefer.joyclub));
  const r = await page.evaluate(async () => {
    const P = (kat, a) => window.__SC.Push.pruefen('joyclub', kat, a);
    const opa = { id: 11, nick: 'N11', alter: 66, alter2: null, geschlecht: 1, kontakt: false, url: 'https://www.joyclub.de/profile/11.n11.html' };
    const out = {
      opa: await P('nachrichten', opa),
      kontakt: await P('nachrichten', Object.assign({}, opa, { kontakt: true })),
      jung: await P('nachrichten', Object.assign({}, opa, { alter: 30 })),
      ohneAlter: await P('likes', Object.assign({}, opa, { alter: null })),
      besucherAus: await P('besucher', opa),
      ohneAbsender: await P('nachrichten', null),
    };
    window.__SC.Regeln.setOn(false);
    out.inaktiv = await P('nachrichten', opa);
    window.__SC.Regeln.setOn(true);
    return out;
  });
  assert.deepEqual(r.opa, { unterdruecken: true, grund: 'höchste Stufe' });
  assert.deepEqual(r.kontakt, { unterdruecken: false, grund: 'geschützt' });
  assert.equal(r.jung.unterdruecken, false);
  assert.deepEqual(r.ohneAlter, { unterdruecken: false, grund: 'Alter unbekannt' });
  assert.deepEqual(r.besucherAus, { unterdruecken: false, grund: 'Kategorie aus' });
  assert.equal(r.ohneAbsender.unterdruecken, false);
  assert.deepEqual(r.inaktiv, { unterdruecken: false, grund: 'Opa-Schutz inaktiv' });
  await ctx.close();
});

test('Push der App (pushPruefen): Poppen – höchste Stufe unterdrückt, Whitelist/ohne Alter nicht; __scApi in der App', async () => {
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const api = (path) => {
    if (!path.startsWith('/v2-api/')) return null;
    if (path.endsWith('user/session/info')) return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } });
    return ok({});
  };
  const html = '<html><head></head><body><header><a href="/inbox">Post</a></header><main></main></body></html>';
  const gm = { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 }, vaf2_settings: Object.assign({}, VISUELL, { 'whitelist.names': { v: [{ n: 'Geschuetzt', pf: 'poppen' }], src: [] } }) };
  const init = "window.__scHost = { name: 'JOY+', kontobindung: false }; " + HOOK + ' window.__scPopTest = (x) => { window.__pop = x; };';
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html, api, gm, init });
  assert.ok(await waitFor(page, () => !!window.__pop && !!window.__scApi && !!window.__SC.Push.pruefer.poppen));
  const r = await page.evaluate(async () => {
    const P = (a, kat = 'nachrichten') => window.__scApi.pushPruefen('poppen', kat, a);
    const opa = { id: '4711', nick: 'Alt', alter: [64], geschlecht: ['m'], url: 'https://www.poppen.de/p/alt' };
    return {
      opa: await P(opa), besucher: await P(opa, 'besucher'),
      white: await P(Object.assign({}, opa, { id: '4712', nick: 'Geschuetzt' })),
      ohneAlter: await P(Object.assign({}, opa, { id: '4713', alter: [] })),
      jung: await P(Object.assign({}, opa, { id: '4714', alter: [33] })),
      ohneGruppe: await P(Object.assign({}, opa, { id: '4715', geschlecht: ['ts'] })),
      ohneVisuell: await (() => { window.__SC.Regeln.patch({ 'groups.m.visual': false }); return P(Object.assign({}, opa, { id: '4716' })); })(),
    };
  });
  assert.deepEqual(r.opa, { unterdruecken: true, grund: 'höchste Stufe' });
  assert.equal(r.besucher.unterdruecken, true);
  assert.deepEqual(r.white, { unterdruecken: false, grund: 'geschützt' });
  assert.deepEqual(r.ohneAlter, { unterdruecken: false, grund: 'Alter unbekannt' });
  assert.equal(r.jung.unterdruecken, false);
  assert.deepEqual(r.ohneGruppe, { unterdruecken: false, grund: 'nicht eingestuft' });
  assert.deepEqual(r.ohneVisuell, { unterdruecken: false, grund: 'nicht eingestuft' });
  await ctx.close();
});

test('Leiste: dasselbe Element zweimal übergeben zählt einmal', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', init: HOOK, gm: { sc_umst_visuell: 1, vaf2_settings: { 'groups.p.visual': { v: true, src: false } } } });
  assert.ok(await waitFor(page, () => !!window.__SC));
  const t = await page.evaluate(() => {
    document.body.innerHTML = '<main><ul id="l"><li>a</li><li>b</li><li>c</li></ul></main>';
    const lis = [...document.querySelectorAll('#l li')];
    const ein = [...lis.map((el) => ({ el, gk: 'p', weg: true })), ...lis.map((el) => ({ el, gk: 'p', weg: true }))];
    const n = window.__SC.Ausblenden.liste('xhamster', 'gaeste', ein, { ort: document.getElementById('l') });
    const n2 = window.__SC.Ausblenden.liste('xhamster', 'suche', ein, { ort: document.getElementById('l') });
    return [n, n2, document.getElementById('sc-ab-suche').textContent];
  });
  assert.equal(t[1], 3);
  assert.match(t[2], /3 Geronto-Paare ausgeblendet/);
  await ctx.close();
});


test('Poppen: Kommentar löschen mit der Art des Kommentars (Bild = 1), mit Antworten einklappen', async () => {
  const geloescht = [];
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const kom = (id, uid, alter, extra = {}) => ({ comment_id: id, item_type: 1, item_id: 77, children_amount: 0, content: 'x', creator: { uid, nickname: 'N' + uid, gender: ['m'], age: [alter] }, ...extra });
  const api = (path, req) => {
    const p = path.replace(/^\/v2-api\//, '');
    if (!path.startsWith('/v2-api/')) return null;
    if (p === 'user/session/info') return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } });
    if (p === 'v2/comment/list') return ok([kom(501, 11, 66), kom(502, 12, 30), kom(503, 13, 70, { children_amount: 2 })]);
    if (p === 'v2/comment/delete' || p === 'comment/delete') { geloescht.push([p, req.body]); return ok({}); }
    return ok({});
  };
  const html = '<html><head></head><body><header><a href="/inbox">Post</a></header><main></main></body></html>';
  const gm = { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 }, vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.poppen.kommentare': { v: 'loeschen', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html, api, gm, init: 'window.__scPopTest = (x) => { window.__pop = x; };' });
  assert.ok(await waitFor(page, () => !!window.__pop));
  await wait(500);
  const liste = await page.evaluate(async () => {
    const r = await fetch('/v2-api/v2/comment/list?_version=2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item_id: 77, item_type: 1, startId: 0, limit: 20 }) });
    return (await r.json()).data.map((c) => c.comment_id);
  });
  for (let i = 0; i < 30 && geloescht.length < 2; i++) await wait(100);
  assert.deepEqual(liste, [502, 503], 'ohne Antworten entfernt, mit Antworten eingeklappt');
  assert.deepEqual(geloescht.map(([p, b]) => [p, b.item_type, b.id]).sort((a, b) => a[2] - b[2]), [['v2/comment/delete', 1, 501], ['v2/comment/delete', 1, 503]]);
  await ctx.close();
});

test('JOY+: ClubMail – Leiste über der ersten Unterhaltung, auch wenn diese nicht eingestuft wird', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><main><section id="liste">' +
    [0, 1, 2].map((i) => `<div class="wrap" id="w${i}"><div><div data-e2e="conversation-list-entry">${i}</div></div></div>`).join('') + '</section></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!window.__joy));
  const r = await page.evaluate(() => {
    const alle = [...document.querySelectorAll('[data-e2e="conversation-list-entry"]')];
    return [window.__joy.listenAnfang(alle).id, window.__joy.listenAnfang(alle.slice(1)).id, window.__joy.listenAnfang(alle.slice(2)).tagName];
  });
  assert.deepEqual(r, ['w0', 'w1', 'DIV']);
  await ctx.close();
});

test('JOY+: ClubMail-Zähler steigt → sofort prüfen; ohne Anstieg oder bei inaktivem Opa-Schutz nichts', async () => {
  let zaehler = 2, listen = 0;
  const api = (path, req) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (path === '/clubmailv3/clubmail_auto_update') return { json: { status_code: 200, content: { unread_conversation_count: zaehler } } };
    if (path === '/clubmailv3/get_conversation_list') { listen++; return { json: { status_code: 200, content: { conversation_list: [], page_down_parameter: null } } }; }
    if (path.startsWith('/clubmailv3/')) return { json: { status_code: 200, content: {} } };
    return null;
  };
  const html = '<html><head></head><body data-session-user-id="9000"><div data-cache-killer="ck1"></div><main></main></body></html>';
  const gm = { vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.joyclub.nachrichten': { v: 'lesen_papierkorb', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, gm, init: HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__SC));
  const p = () => page.evaluate(() => window.__joy.clubmailZaehlerPruefen());
  assert.equal(await p(), 'unveraendert', 'erster Stand ist nur die Grundlage');
  assert.equal(await p(), 'unveraendert');
  zaehler = 3;
  assert.equal(await p(), 'geprueft');
  assert.ok(listen >= 1, 'Unterhaltungen wurden geholt');
  zaehler = 1;
  assert.equal(await p(), 'unveraendert', 'gelesen → Zähler sinkt, nichts zu tun');
  await page.evaluate(() => window.__SC.Regeln.setOn(false));
  zaehler = 5; const vorher = listen;
  assert.equal(await p(), null, 'Opa-Schutz inaktiv');
  assert.deepEqual(await page.evaluate(() => window.__joy.joyAufraeumen({ stop: () => false })), { n: 0 });
  assert.equal(listen, vorher);
  await ctx.close();
});

test('App: __scApi.clubmailZaehler(n) wertet wie die eigene Abfrage aus und pausiert diese', async () => {
  let abfragen = 0, listen = 0;
  const api = (path) => {
    if (path === '/webauth/access_token') return { json: { status_code: 200, content: { access_token: 'tok' } } };
    if (path === '/clubmailv3/clubmail_auto_update') { abfragen++; return { json: { status_code: 200, content: { unread_conversation_count: 0 } } }; }
    if (path === '/clubmailv3/get_conversation_list') { listen++; return { json: { status_code: 200, content: { conversation_list: [], page_down_parameter: null } } }; }
    if (path.startsWith('/clubmailv3/')) return { json: { status_code: 200, content: {} } };
    return null;
  };
  const html = '<html><head></head><body data-session-user-id="9000"><div data-cache-killer="ck1"></div><main></main></body></html>';
  const gm = { vaf2_settings: Object.assign({}, VISUELL, { 'ausblenden.joyclub.nachrichten': { v: 'lesen_papierkorb', src: 'ausblenden' } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html, api, gm, init: "window.__scHost = { name: 'JOY+' }; " + HOOK });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__scApi));
  const z = (n) => page.evaluate((n) => window.__scApi.clubmailZaehler(n), n);
  assert.equal(await z(2), 'unveraendert');
  assert.equal(await z(2), 'unveraendert');
  assert.equal(await z(4), 'geprueft');
  assert.ok(listen >= 1);
  assert.equal(await page.evaluate(() => window.__joy.clubmailZaehlerPruefen()), 'app', 'eigene Abfrage pausiert');
  assert.equal(abfragen, 0);
  assert.equal(await z('x'), null);
  await ctx.close();
});

test('JOY+: „Mitglieder“ (/member/) – die ganze Rasterzelle verschwindet, nicht nur die Karte', async () => {
  const karte = (id, g, a) => `<a class="member_search_result_link" href="https://www.joyclub.de/profile/${id}.n${id}.html"><j-member-card class="member_search_result_card" universal-gender="${g}" user-name="N${id}" age="${a}"></j-member-card></a>`;
  const html = '<html><head></head><body data-session-user-id="9000"><main><div><div class="member_search_list" style="display:grid">' + karte(1, 2, 30) + karte(2, 2, 70) + karte(3, 2, 40) + '</div></div></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/member/', html, gm: { sc_umst_visuell: 1, vaf2_settings: VISUELL }, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!document.getElementById('sc-ab-suche')), 'Leiste erscheint');
  const r = await page.evaluate(() => [...document.querySelectorAll('a.member_search_result_link')].map((a) => getComputedStyle(a).display === 'none'));
  assert.deepEqual(r, [false, true, false]);
  await ctx.close();
});

test('Fickliste JOYclub am PC: in #page unter der Menüleiste, nicht über die ganze Seite', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><div id="mfs"><div id="main_navigation" style="position:fixed;top:0;left:0;right:0;height:90px">Menü</div>' +
    '<div id="mfs_core" style="padding-top:92px"><div id="page"><div id="j_growl_root_container"></div><div class="row">Inhalt</div></div></div></div><footer id="footer">Fuß</footer></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/member/', html, gm: { jaf_owner: { uid: '9000', nick: 'Ich', seit: 1 } }, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!window.__SC && !!window.__SC.FL));
  const r = await page.evaluate(() => {
    window.__SC.FL.liste('joyclub');
    const l = document.getElementById('sc-fl-liste');
    return { eltern: l && l.parentElement.id, menue: getComputedStyle(document.getElementById('main_navigation')).display, inhalt: getComputedStyle(document.querySelector('#page .row')).display, growl: getComputedStyle(document.getElementById('j_growl_root_container')).display };
  });
  assert.deepEqual(r, { eltern: 'page', menue: 'block', inhalt: 'none', growl: 'block' });
  await ctx.close();
});

test('Poppen mobil (Ant-Tabs): Freunde und Quallen als eigene Reiterzellen, XXL-Filter zuklappbar über der Liste', async () => {
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const api = (path) => {
    if (!path.startsWith('/v2-api/')) return null;
    const p = path.replace(/^\/v2-api\//, '');
    if (p === 'user/session/info') return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } });
    return ok({});
  };
  const tab = (name, href, aktiv) => `<div class="ant-tabs-tab${aktiv ? ' ant-tabs-tab-active' : ''}"><div class="ant-tabs-tab-btn" role="tab" aria-selected="${aktiv}"><a href="${href}"><span data-type="icon"></span><span data-type="label">${name}</span></a></div></div>`;
  const html = '<html><head></head><body><div class="ant-tabs"><div class="ant-tabs-nav"><div class="ant-tabs-nav-list">' + tab('Sparks', '/sparks', false) + tab('Popsters', '/search/member', true) + tab('Dates', '/dates', false) +
    '<div class="ant-tabs-ink-bar"></div></div></div></div><main class="ant-layout-content"><div>poppens Suche</div></main></body></html>';
  const gm = { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 }, vaf2_settings: Object.assign({}, VISUELL, { 'moppel.on': { v: true, src: false } }) };
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/search/member#xxl', html, api, gm });
  await page.setViewportSize({ width: 411, height: 900 });
  const ok5 = await waitFor(page, () => document.querySelectorAll('.ant-tabs-nav-list > .ant-tabs-tab').length === 5 && !!document.querySelector('#vaf-xxl-view details'));
  assert.ok(ok5, await page.evaluate(() => JSON.stringify({ tabs: document.querySelectorAll('.ant-tabs-nav-list > .ant-tabs-tab').length, labels: [...document.querySelectorAll('[data-type="label"]')].map((l) => l.textContent), view: !!document.getElementById('vaf-xxl-view'), cls: document.getElementById('vaf-xxl-view') && document.getElementById('vaf-xxl-view').className, w: innerWidth })));
  const r = await page.evaluate(() => ({
    zellen: [...document.querySelectorAll('.ant-tabs-nav-list > .ant-tabs-tab')].map((z) => [z.querySelector('[data-type="label"]').textContent, z.querySelectorAll('a').length, z.classList.contains('ant-tabs-tab-active')]),
    ink: document.querySelector('.ant-tabs-ink-bar').style.visibility,
    filterZu: !document.querySelector('#vaf-xxl-view details').open,
    filterVorListe: document.querySelector('#vaf-xxl-view').firstElementChild.tagName,
  }));
  assert.deepEqual(r.zellen.map((z) => z[0]).filter((n) => n !== 'Sparks' && n !== 'Popsters' && n !== 'Dates').length, 2, 'Freunde + Quallen');
  assert.equal(r.zellen[0][0], 'Freunde'); assert.equal(r.zellen[1][0], 'Sparks'); assert.equal(r.zellen[2][0], 'Popsters'); assert.equal(r.zellen[4][0], 'Dates');
  assert.ok(r.zellen.every((z) => z[1] === 1), 'je Zelle genau ein Link');
  assert.deepEqual(r.zellen.map((z) => z[2]), [false, false, false, true, false], 'Quallen aktiv, Popsters nicht');
  assert.equal(r.ink, 'hidden'); assert.equal(r.filterZu, true); assert.equal(r.filterVorListe, 'DETAILS');
  await ctx.close();
});

test('Poppen Quallen: Platzhalter ohne Profilbild wie poppen (Frau, Mann, Paar, TS, TV; Hash von der Seite gelernt)', async () => {
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const api = (path) => { if (!path.startsWith('/v2-api/')) return null; const p = path.replace(/^\/v2-api\//, ''); if (p === 'user/session/info') return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } }); return ok({}); };
  const html = '<html><head></head><body><main><img src="/v2-static/client/image/avatar-woman.abcdef12.svg"></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html, api, gm: { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 } }, init: 'window.__scPopTest = (x) => { window.__pop = x; };' });
  assert.ok(await waitFor(page, () => !!window.__pop));
  const r = await page.evaluate(() => {
    const ph = window.__pop.xxlPlaceholder;
    return [ph({ g: ['w'] }), ph({ g: ['m'] }), ph({ g: ['w', 'm'] }), ph({ g: ['p'] }), ph({ g: ['ts'] }), ph({ g: ['tv'] }),
      ph({ g: ['m'], avatarPh: 'https://www.poppen.de/images/plc/jpg/de/image_null_couple_300.jpg' })].map((u) => u.replace('https://www.poppen.de/v2-static/client/image/', ''));
  });
  assert.deepEqual(r, ['avatar-woman.abcdef12.svg', 'avatar-man.c502eddd.svg', 'avatar-couple.efe5575f.svg', 'avatar-couple.efe5575f.svg', 'avatar-ts.f9b9ba82.svg', 'avatar-tv.5c91b01f.svg', 'avatar-couple.efe5575f.svg']);
  await ctx.close();
});

test('JOYclub am PC: Profilmenü schließt nach „Fickliste“, Fickliste ohne „Alle“-Pille', async () => {
  const html = '<html><head></head><body data-session-user-id="9000"><div id="mfs"><div id="main_navigation"><button class="navigation_user_profile_toggle" data-menu-toggle="profile_menu" aria-expanded="true" onclick="this.setAttribute(\'aria-expanded\', this.getAttribute(\'aria-expanded\') === \'true\' ? \'false\' : \'true\')">Ich</button>' +
    '<div id="navigation_user_profile_menu"><ul class="main_navigation_menu main_navigation_settings_menu"><li class="menu_title">Ich</li><li><a href="/edit">Profil</a></li></ul></div></div>' +
    '<div id="mfs_core"><div id="page"><div class="row">Inhalt</div></div></div></div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/member/', html, gm: { jaf_owner: { uid: '9000', nick: 'Ich', seit: 1 }, sc_f3_v: 1, sc_f3_units: { 'f3/ich/i:a': { ts: 1, by: 't', v: true }, 'f3/ich/i:a/konten': { ts: 1, by: 't', v: ['joyclub:9000'] } } }, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!document.querySelector('.jaf-menu-fl a')), 'Menüeintrag');
  await page.click('.jaf-menu-fl a');
  assert.ok(await waitFor(page, () => !!document.getElementById('sc-fl-liste')));
  const r = await page.evaluate(() => ({ offen: document.querySelector('.navigation_user_profile_toggle').getAttribute('aria-expanded'), pillen: [...document.getElementById('sc-fl-liste').shadowRoot.querySelectorAll('.chips button')].map((b) => b.textContent.trim()) }));
  assert.equal(r.offen, 'false');
  assert.ok(r.pillen.length >= 4 && !r.pillen.some((t) => /^Alle/.test(t)), JSON.stringify(r.pillen));
  await ctx.close();
});

test('Poppen-Messenger: Links öffnen einen neuen Tab, Unterhaltungswechsel und Kopfleiste nicht', async () => {
  const ok = (data) => ({ json: { code: 0, data, msg: '' } });
  const api = (path) => { if (!path.startsWith('/v2-api/')) return null; const p = path.replace(/^\/v2-api\//, ''); if (p === 'user/session/info') return ok({ account: { uid: 1001, nickname: 'TestNick', gender: ['m'], age: [50], membership: 'basic' } }); return ok({}); };
  const html = '<html><head></head><body><header><a id="h" href="/search/member">Entdecken</a></header><main><a id="u" href="/inbox/p/andere">Andere</a>' +
    '<div class="msg"><a id="p" href="/profil1">Profil</a> <a id="x" href="https://example.org/seite">extern</a> <a id="k" href="#oben">Anker</a></div></main></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/inbox/p/jemand', html, api, gm: { vaf2_owner: { uid: '1001', nick: 'TestNick', seit: 1 } },
    init: "window.__scPopTest = (x) => { window.__pop = x; }; window.__offen = []; window.open = (u, t) => { window.__offen.push([u, t]); return null; }; document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a') && !e.defaultPrevented) { window.__gleich = (window.__gleich || []).concat(e.target.closest('a').id); e.preventDefault(); } });" });
  assert.ok(await waitFor(page, () => !!window.__pop));
  await wait(500);
  for (const id of ['p', 'x', 'u', 'h', 'k']) await page.click('#' + id);
  const r = await page.evaluate(() => ({ offen: window.__offen, gleich: window.__gleich }));
  assert.deepEqual(r.offen, [['https://www.poppen.de/profil1', '_blank'], ['https://example.org/seite', '_blank']]);
  assert.deepEqual(r.gleich, ['u', 'h', 'k']);
  await ctx.close();
});

test('0.16: Mitgliederkarten im gemeinsamen Aufbau – Rahmen statt Schild, auch auf Matches und „Besuchte Profile“ (ohne Scan-Knopf)', async () => {
  const karte = (id, g, a) => `<li><j-member-card href="/profile/${id}.n${id}.html" universal-gender="${g}" user-name="N${id}" age="${a}"></j-member-card></li>`;
  const html = '<html><head></head><body data-session-user-id="9000"><main class="my_joy"><section class="my-joy-visits-view my_joy_view"><div class="header-options"></div>' +
    '<div class="card-grid-container"><ul class="card-grid-container-list">' + karte(11, 1, 63) + karte(12, 2, 30) + '</ul></div></section></main></body></html>';
  for (const url of ['https://www.joyclub.de/my_joy/visits/', 'https://www.joyclub.de/my_joy/voting/match/']) {
    const { page, ctx } = await openPage(browser, { url, html, gm: { sc_umst_visuell: 1, vaf2_settings: VISUELL }, init: HOOK, api: () => null });
    assert.ok(await waitFor(page, () => document.querySelectorAll('li > .sc-rahmen').length > 0), `Rahmen erscheint auf ${url}`);
    const r = await page.evaluate(() => {
      const f = document.querySelector('li > .sc-rahmen'), s = getComputedStyle(f);
      return { inset: [s.top, s.left].join(' '), dicke: s.borderTopWidth, events: s.pointerEvents, schild: !!document.querySelector('.jaf-badge'), knopf: !!document.querySelector('.jaf-mj-btn') };
    });
    assert.deepEqual([r.inset, r.dicke, r.events], ['0px 0px', '3px', 'none'], url);
    assert.equal(r.schild, false, 'kein altes Schild mehr');
    assert.equal(r.knopf, false, 'kein Scan-Knopf auf reinen Anzeige-Reitern');
    await ctx.close();
  }
});

test('JOY+ 0.15.2: Abgleich – ein neu gesehenes Einstellungs-Blatt gilt als alt und überschreibt HA nicht', async () => {
  const { page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', gm: {}, init: HOOK, api: () => null });
  assert.ok(await waitFor(page, () => !!window.__joy && !!window.__joy.syFirstTs));
  const r = await page.evaluate(() => {
    const f = window.__joy.syFirstTs, jetzt = Date.now();
    return { cfgNeu: f('cfg/joyclub/GROUPS/m/visual', false, false), cfgInit: f('cfg/general/on', true, true),
      ign: f('ign/joyclub/x', { ts: 1790000000000 }, false), sonst: f('white/joyclub/y', {}, false) >= jetzt };
  });
  assert.equal(r.cfgNeu, 1, 'nicht „jetzt“ – sonst gewinnt ein alter lokaler Stand gegen HA');
  assert.equal(r.cfgInit, 1);
  assert.equal(r.ign, 1790000000000);
  assert.equal(r.sonst, true);
  await ctx.close();
});
