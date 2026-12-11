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

// 0.16 (test6): eine Seite, die zweimal scheitert, wird wiederholt; eine, die immer scheitert, ausgelassen (Lücke)
test('eroNity: Ignorierliste – Wiederholung und ausgelassene Seite', async () => {
  const versuche = {};
  const { page, ctx } = await openPage(browser, {
    url: 'https://www.eronity.com/start.php',
    init: 'window.__scEroTest = (x) => { window.__ero = x; };',
    api: (path, { query }) => {
      if (path !== '/ignore.php') return null;
      const st = +(query.start || 0);
      versuche[st] = (versuche[st] || 0) + 1;
      if (st === 30 && versuche[st] <= 2) return { status: 500, contentType: 'text/html', body: 'kaputt' };
      if (st === 60) return { status: 503, contentType: 'text/html', body: 'kaputt' };
      return { contentType: 'text/html', body: seite(st, 95) };
    },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero))) await wait(100);
  const r = await page.evaluate(async () => { const x = await window.__ero.ignoreAlle(); return [x.liste.length, x.luecken]; });
  assert.deepEqual(r, [85, 1]);
  assert.equal(versuche[30], 3);
  assert.equal(versuche[60], 3);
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
test('eroNity 0.15/0.17: Phone-Ansicht bekommt die Leiste unten, Hinweise deckend, Spalten getauscht', async () => {
  const html = '<html><head></head><body id="thebody"><nav class="mobmenu"><a href="profil.php?n=Ich">Mein Profil</a><a href="logout.php?job=logout">Logout</a></nav>' +
    '<div id="leftblock"><div class="content_box"><p>Inhalt</p></div></div><div id="widescreen0">Erotikbilder</div><div id="widescreen1">Video Clips</div>' +
    '<div id="ttttip" class="jq_tt" style="display:block">Medien</div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', html, init: 'window.__scEroTest = (x) => { window.__ero = x; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!document.querySelector('#sc-ern-leiste')))) await wait(100);
  const r = await page.evaluate(() => {
    const nav = document.querySelector('#sc-ern-leiste');
    const cs = (sel, p) => getComputedStyle(document.querySelector(sel))[p];
    return { da: !!nav, fixiert: nav && getComputedStyle(nav).position, tipBg: cs('#ttttip', 'backgroundColor'), o0: cs('#widescreen0', 'order'), o1: cs('#widescreen1', 'order') };
  });
  // die Fläche öffnet über der Leiste und liegt ganz im Bild; „Ich“ hat die Einstellungen
  await page.evaluate(() => document.querySelector('#sc-ern-leiste').children[4].click());
  await wait(200);
  const lage = await page.evaluate(() => { const f = document.getElementById('sc-ern-flaeche'); const r = f.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, ih: innerHeight, texte: [...f.querySelectorAll('a')].map((a) => a.textContent.trim()) }; });
  assert.ok(lage.h > 60 && lage.top >= 0 && lage.bottom <= lage.ih - 60, JSON.stringify(lage));
  assert.ok(r.da, 'Leiste vorhanden');
  assert.equal(r.fixiert, 'fixed');
  assert.ok(lage.texte.some((t) => /Einstellungen/.test(t)), lage.texte.join('|'));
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

test('eroNity 0.15.2: veralteter Scan gilt als unterbrochen, unterbrochenes Blockieren behält seine Zähler', async () => {
  const gm = { vaf2_settings: { on: { v: false, src: false } } };
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', gm, init: 'window.__scEroTest = (x) => { window.__ero = x; }; window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__ero && !!window.__SC))) await wait(100);
  const r = await page.evaluate(() => {
    const SC = window.__SC, E = window.__ero, h = 3600000, jetzt = Date.now();
    const out = {};
    SC.gs('ern_oscan', { running: true, phase: 'alle', alle: true, start: 500, at: jetzt - 20 * h, puls: jetzt - 7 * h, tab: 'weg' });
    const a = E.scanStand(); out.alt = [a.running, a.why];
    SC.gs('ern_oscan', { running: true, phase: 'alle', alle: true, start: 500, at: jetzt - 20 * h, puls: jetzt - 60000, tab: 'anderer' });
    const b = E.scanStand(); out.frisch = [b.running, b.why || ''];
    SC.gs('ern_block_stand', { running: false, why: 'angehalten nach Fehler: Formular nicht gefunden', done: 584, fail: 3, start: 42, ende: jetzt - h });
    const c = E.bstNeu({ still: true, man: null }, 10); out.weiter = [c.done, c.fail, c.start, c.gesamt, !!c.fortgesetzt, c.running];
    SC.gs('ern_block_stand', { running: false, why: 'fertig', done: 584, fail: 3, start: 42, ende: jetzt - h });
    const d = E.bstNeu({ still: true, man: null }, 10); out.fertig = [d.done, d.fail, d.gesamt];
    SC.gs('ern_block_stand', { running: false, why: 'angehalten', done: 584, fail: 3, start: 42, ende: jetzt - 30 * h });
    const e = E.bstNeu({ still: true, man: null }, 10); out.alt2 = [e.done, e.gesamt];
    return out;
  });
  assert.deepEqual(r.alt, [false, 'unterbrochen'], 'Puls 7 h alt: unterbrochen');
  assert.deepEqual(r.frisch, [true, ''], 'Puls frisch: läuft weiter');
  assert.deepEqual(r.weiter, [584, 3, 42, 597, true, true], 'unterbrochen, 1 h alt: Zähler bleiben');
  assert.deepEqual(r.fertig, [0, 0, 10], 'fertig: neuer Lauf');
  assert.deepEqual(r.alt2, [0, 10], 'älter als 24 h: neuer Lauf');
  await ctx.close();
});

test('eroNity 0.15.2: Scan-Fenster deckend (die Regel für durchsichtige Seitenblöcke trifft es nicht)', async () => {
  const html = '<html><head></head><body id="thebody"><div class="content_box">Inhalt</div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/start.php', html, gm: {}, init: 'window.__scTest = (SC) => { window.__SC = SC; };' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && !(await page.evaluate(() => !!window.__SC))) await wait(100);
  await wait(1500);
  const r = await page.evaluate(async () => {
    window.__SC.ScanDialog.lauf({ pf: 'eronity', titel: 'Test', abbrechen: () => {} });
    await new Promise((res) => setTimeout(res, 300));
    const bg = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).backgroundColor : null; };
    const p = document.createElement('div'); p.className = 'ern-pop-hg'; p.innerHTML = '<div class="ern-pop">x</div>'; document.body.append(p);
    return { hg: bg('.sc-sd-hg'), box: bg('.sc-sd'), bahn: bg('.sc-sd-bahn'), seite: bg('#thebody .content_box'), ernHg: bg('.ern-pop-hg'), ernPop: bg('.ern-pop') };
  });
  assert.equal(r.seite, 'rgba(0, 0, 0, 0)', 'die Regel greift auf der Seite');
  assert.equal(r.box, 'rgb(31, 32, 35)');
  assert.equal(r.hg, 'rgba(0, 0, 0, 0.6)');
  assert.equal(r.bahn, 'rgb(58, 59, 62)');
  assert.equal(r.ernPop, 'rgb(36, 38, 43)', 'EroNity-eigenes Auswahlfenster bleibt deckend (0.15.2-test1)');
  assert.equal(r.ernHg, 'rgba(0, 0, 0, 0.6)');
  await ctx.close();
});

// 0.17: Ansicht „Phone“ – Leiste unten statt rundem Knopf, Menüs als Fläche, Erkennungszeichen für die App
test('eroNity Phone: Leiste unten mit fünf Einträgen, Menü „Mitglieder“ mit Fickliste, Marke für die App', async () => {
  const html = '<html><head><meta charset="utf-8"></head><body><div id="thebody"><nav class="mobmenu"><a href="profil.php?n=Mein%20Name">Mein Profil</a><a href="start.php?job=logout">abmelden</a></nav>' +
    '<div id="horizontalbuttons">≡</div><div class="content_box">Inhalt</div></div></body></html>';
  const { page, ctx } = await openPage(browser, { url: 'https://www.eronity.com/activity.php', html });
  const t0 = Date.now();
  while (Date.now() - t0 < 10000 && !(await page.evaluate(() => !!document.getElementById('sc-ern-leiste')))) await wait(150);
  const r = await page.evaluate(async () => {
    const nav = document.getElementById('sc-ern-leiste');
    const texte = [...nav.children].map((a) => a.textContent.trim());
    const aktiv = nav.querySelector('a.sc-aktiv')?.textContent.trim();
    nav.children[3].click();
    await new Promise((r) => setTimeout(r, 50));
    const fl = document.getElementById('sc-ern-flaeche');
    const auf = fl.classList.contains('sc-auf'), eintraege = [...fl.querySelectorAll('a')].map((a) => a.textContent.trim());
    nav.children[4].click();
    await new Promise((r) => setTimeout(r, 50));
    const ich = [...fl.querySelectorAll('a')].map((a) => a.textContent.trim());
    return { texte, aktiv, auf, eintraege, ich, slot: !!document.getElementById('sc-ern-ich-app'), marke: document.documentElement.dataset.scErnLeiste,
      hamburger: getComputedStyle(document.getElementById('horizontalbuttons')).display, alterKnopf: !!document.querySelector('#ern-me:not(.ern-leiste-marke)') };
  });
  assert.deepEqual(r.texte.slice(0, 4), ['Start', 'Medien', 'Postfach', 'Mitglieder']);
  assert.match(r.texte[4], /Ich$/);   // Initiale + „Ich“
  assert.equal(r.aktiv, 'Start');
  assert.equal(r.auf, true);
  assert.ok(r.eintraege.includes('Fickliste') && r.eintraege.includes('Mitglieder-Suche (Amateure)') && r.eintraege.includes('Chat'));
  assert.ok(r.ich.includes('Mein Profil ansehen') && r.ich.includes('Kontakte') && r.ich.at(-1) === 'abmelden');
  assert.equal(r.slot, true);
  assert.equal(r.marke, '1');
  assert.equal(r.hamburger, 'none');
  assert.equal(r.alterKnopf, false);
  await ctx.close();
});
