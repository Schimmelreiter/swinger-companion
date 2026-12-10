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

// 0.15: Absender im Posteingang – das erste <a> der Titelzeile ist ein leerer Anker; Opa-Nachrichten werden erkannt
const PN = (id, nick, kl) => `<div id="jq_pndiv_${id}" class="container_fluid single_pn_box"><div class="messages_checkboxdiv"><input name="msgid[]" type="checkbox" value="${id}"></div>` +
  `<div class="jq_msg_link pn_title" id="${id}"><a name="anc${id}" id="anc${id}"></a><div style="float: right"><span class="small">Gestern</span></div> <a class="${kl} " data-ttip="x"><i class="glyphicons glyphicons-nameplate"></i>${nick}</a></div></div>`;

test('eroNity 0.15: Absender einer Nachricht, Opa erkannt, Push-Prüfung, Event-Gäste und AWO', async () => {
  const gm = { vaf2_settings: { on: { v: true, src: false }, 'groups.m.visual': { v: true, src: false }, 'groups.m.ignore': { v: true, src: false } } };
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', gm, init: 'window.__scEroTest = (x) => { window.__ero = x; }; window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero && !!window.__SC))) await wait(100);
  const r = await page.evaluate(async (html) => {
    const e = window.__ero;
    const d = new DOMParser().parseFromString(html, 'text/html');
    const boxes = [...d.querySelectorAll('.single_pn_box')];
    e.merken('AlterMann', 'm', '72'); e.merken('JungerMann', 'm', '25');
    const push = await window.__SC.Push.pruefen('eronity', 'nachrichten', { nick: 'AlterMann' });
    const push2 = await window.__SC.Push.pruefen('eronity', 'nachrichten', { nick: 'Unbekannt' });
    const gaeste = e.nicksAus(new DOMParser().parseFromString('<div><a class="mann jq_tt_trigger" href="profil.php?n=AlterMann">AlterMann</a><a class="paar" href="profil.php?n=Zwei">Zwei</a><a href="profil.php?n=AlterMann">AlterMann</a></div>', 'text/html'));
    return {
      nicks: boxes.map((b) => e.pnNick(b)), weg: boxes.map((b) => !!e.ernWeg(e.pnNick(b), 'interaktionen')),
      push: [push.unterdruecken, push2.grund], gaeste,
      awo: e.ernAwo([{ typ: 'm', alter: [72] }, { typ: 'm', alter: [25] }]),
    };
  }, PN(1, 'AlterMann', 'mann') + PN(2, 'JungerMann', 'mann'));
  assert.deepEqual(r.nicks, ['AlterMann', 'JungerMann']);
  assert.deepEqual(r.weg, [true, false]);
  assert.deepEqual(r.push, [true, 'Alter unbekannt']);
  assert.deepEqual(r.gaeste, [{ nick: 'AlterMann', typ: 'm' }, { nick: 'Zwei', typ: 'p' }]);
  assert.ok(r.awo > 0 && r.awo <= 100, String(r.awo));
  await ctx.close();
});

// 0.15: Ansicht „Phone“ ohne Banner und Desktop-Navigation – runder Knopf unten rechts mit dem Menü des Skripts;
//  Hinweise (#ttttip) und Cookie-Balken deckend; rechte Spalten getauscht
test('eroNity 0.15: Phone-Ansicht bekommt ein Menü, Hinweise deckend, Spalten getauscht', async () => {
  const html = '<html><head></head><body id="thebody"><nav class="mobmenu"><a href="profil.php?n=Ich">Mein Profil</a><a href="logout.php?job=logout">Logout</a></nav>' +
    '<div id="leftblock"><div class="content_box"><p>Inhalt</p></div></div><div id="widescreen0">Erotikbilder</div><div id="widescreen1">Video Clips</div>' +
    '<div id="ttttip" class="jq_tt" style="display:block">Medien</div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', html, init: 'window.__scEroTest = (x) => { window.__ero = x; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!document.querySelector('#ern-me.ern-phone .ern-dd')))) await wait(100);
  const r = await page.evaluate(() => {
    const me = document.querySelector('#ern-me.ern-phone');
    const texte = me ? [...me.querySelectorAll('.ern-dd a')].map((a) => a.textContent.trim()) : [];
    const cs = (sel, p) => getComputedStyle(document.querySelector(sel))[p];
    return { da: !!me, fixiert: me && getComputedStyle(me).position, texte, tipBg: cs('#ttttip', 'backgroundColor'), o0: cs('#widescreen0', 'order'), o1: cs('#widescreen1', 'order') };
  });
  // test2: das Menü klappt nach oben auf und liegt ganz im Bild
  await page.evaluate(() => document.querySelector('#ern-me.ern-phone .ern-ich').click());
  await wait(200);
  const lage = await page.evaluate(() => { const r = document.querySelector('#ern-me.ern-phone .ern-dd').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, ih: innerHeight }; });
  assert.ok(lage.h > 60 && lage.top >= 0 && lage.bottom <= lage.ih, JSON.stringify(lage));
  assert.ok(r.da, 'Menü-Knopf vorhanden');
  assert.equal(r.fixiert, 'fixed');
  assert.ok(r.texte.includes('Fickliste'), r.texte.join('|'));
  assert.ok(r.texte.some((t) => /Einstellungen/.test(t)), r.texte.join('|'));
  assert.notEqual(r.tipBg, 'rgba(0, 0, 0, 0)', 'Hinweis nicht durchsichtig');
  assert.ok(+r.o1 < +r.o0, 'Video Clips vor den Erotikbildern');
  await ctx.close();
});

test('eroNity 0.15.1: Blockieren von Hand reiht vorn ein, statt die Warteliste zu ersetzen', async () => {
  const gm = {
    vaf2_settings: { on: { v: true, src: false } },
    ern_block_queue: [{ n: 'A1', t: 'm', a: '70' }, { n: 'A2', t: 'm', a: '71' }, { n: 'Neu', t: 'm', a: '72' }],
    // läuft in einem anderen Tab (frischer Puls): hier wird nichts abgerufen
    ern_block_stand: { running: true, done: 349, fail: 12, start: 1, tab: 'anderer', puls: Date.now() + 600000, why: '', gesamt: 364 },
  };
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', gm, init: 'window.__scEroTest = (x) => { window.__ero = x; }; window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero && !!window.__SC))) await wait(100);
  const r = await page.evaluate(() => {
    window.__ero.einreihen([{ n: 'Neu', t: 'm', a: '72', e: 1 }], { vorne: true });
    return { q: window.__SC.gm('ern_block_queue', []).map((x) => x.n), st: window.__SC.gm('ern_block_stand', null) };
  });
  assert.deepEqual(r.q, ['Neu', 'A1', 'A2'], 'vorn, ohne Doppelte, die alte Warteliste bleibt');
  assert.equal(r.st.done, 349, 'Zähler bleiben');
  assert.equal(r.st.fail, 12);
  assert.equal(r.st.gesamt, 349 + 12 + 3);
  await ctx.close();
});
