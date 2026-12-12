// node --test userscripts/tests: gemeinsame Fickliste (SC.FL, 0.13) – Statusmenü, „Bezug zu …“, Eintragsdialog
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, openPage, wait } from './harness.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/f3.json', import.meta.url), 'utf8'));
let browser, page, ctx;
before(async () => {
  browser = await launch();
  ({ page, ctx } = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_f3_units: FIX.units, sc_f3_v: 1 }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
  await page.evaluate(() => {
    window.__prof = { uid: '77', nick: 'NeuesPaar', url: 'https://www.joyclub.de/profile/77.neuespaar.html', typ: 'Paar' };
    window.__SC.FL.plattform('testpf', { name: 'Test', aktiv: () => false, ich: () => ({ uid: '1' }), profil: () => window.__prof, profilnotiz: () => 'Notiz der Plattform' });
  });
});
after(async () => { await ctx.close(); await browser.close(); });

test('Menü: aktueller Status fehlt, „Bezug zu …“ vor „zurücksetzen“', async () => {
  const r = await page.evaluate(() => [window.__SC.FL.menuEintraege('').map((e) => e.k), window.__SC.FL.menuEintraege('done').map((e) => e.k)]);
  assert.deepEqual(r[0], ['want', 'done', 'never', 'no', 'bezug']);
  assert.deepEqual(r[1], ['want', 'never', 'no', 'bezug', 'reset']);
});

test('eigene Person über das angemeldete Konto', async () => {
  const r = await page.evaluate(() => window.__SC.FL.ichFuer('testpf'));
  assert.equal(r, null, 'testpf:1 gehört keiner eigenen Person');
  const r2 = await page.evaluate(() => { window.__SC.FL.plattform('joyclub', { aktiv: () => false, ich: () => ({ uid: '1' }), profil: () => null }); return window.__SC.FL.ichFuer('joyclub'); });
  assert.equal(r2, 'i:anna');
});

test('Bezug zu …: neues Paarkonto zum Eintrag p:x, zweite Person als Partner/in', async () => {
  const r = await page.evaluate(() => {
    const FL = window.__SC.FL, F = window.__SC.F3;
    const l = { pf: 'testpf', ich: 'i:anna', prof: window.__prof, kid: 'testpf:77', ps: [] };
    FL.bezugSetzen(l, 'p:x', 'paar', '', true);
    const V = F.view(), k = V.konto['testpf:77'];
    const q = k.personen.find((x) => x !== 'p:x');
    return { ps: k.personen.length, hatX: k.personen.includes('p:x'), nick: k.nick, bez: F.bezuegeVon(q).map((b) => [b.mit, b.art]), verl: F.eintrag('i:anna', 'p:x').verlauf.at(-1).was };
  });
  assert.equal(r.ps, 2); assert.ok(r.hatX); assert.equal(r.nick, 'NeuesPaar');
  assert.deepEqual(r.bez, [['p:x', 'partner']]);
  assert.match(r.verl, /Paarkonto NeuesPaar/);
});

test('Bezug zu …: Stammstecher-Konto bekommt eine neue Person mit Bezug „stamm“', async () => {
  const r = await page.evaluate(() => {
    const FL = window.__SC.FL, F = window.__SC.F3;
    const prof = { uid: '88', nick: 'Stammi', typ: 'Mann' };
    FL.bezugSetzen({ pf: 'testpf', ich: 'i:anna', prof, kid: 'testpf:88', ps: [] }, 'p:y', 'stamm', '', false);
    const V = F.view(), q = V.konto['testpf:88'].personen[0];
    let fehler = '';
    try { FL.bezugSetzen({ pf: 'testpf', ich: 'i:anna', prof, kid: 'testpf:88', ps: [q] }, q, 'stamm', '', false); } catch (e) { fehler = e.message; }
    return { typ: V.person[q].typ, bez: F.bezuegeVon('p:y').map((b) => [b.mit === q, b.art]), fehler };
  });
  assert.equal(r.typ, 'Mann');
  assert.ok(r.bez.some(([m, a]) => m && a === 'stamm'));
  assert.match(r.fehler, /dieselbe Person/);
});

test('Eintragsdialog: neues Profil „Gefickt“ mit Treffen, Kontakt, eigener Name', async () => {
  const r = await page.evaluate(() => {
    const FL = window.__SC.FL, F = window.__SC.F3;
    window.__prof = { uid: '99', nick: 'Neu', typ: 'Frau' };
    const l = FL.lage('testpf');
    l.ich = 'i:bernd';
    const d = FL.eintragDialog(Object.assign(l, { neuerStatus: 'done' }));
    const inputs = d.box.querySelectorAll('input, textarea');
    const by = (ph) => [...inputs].find((i) => (i.placeholder || '').startsWith(ph));
    by('Party').value = 'Party X'; by('Club').value = 'Club Y';
    d.box.querySelector('input[type=date]').value = '2026-12-01';
    by('Ficknotiz').value = 'schön';
    by('z. B. Vorname').value = 'Nina';
    const pn = d.box.querySelector('.ro').textContent;
    d.speichern();
    const V = F.view(), p = V.konto['testpf:99'].personen[0];
    const t = F.treffenVon('i:bernd', p)[0];
    return { pn, st: F.eintrag('i:bernd', p).status, name: F.anzeigename('i:bernd', p), t: [t.wo, t.club, t.datum, t.notiz, t.konto], typ: V.person[p].typ, offen: F.ausstehend().length > 0 };
  });
  assert.equal(r.pn, 'Notiz der Plattform');
  assert.equal(r.st, 'done'); assert.equal(r.name, 'Nina'); assert.equal(r.typ, 'Frau');
  assert.deepEqual(r.t, ['Party X', 'Club Y', '2026-12-01', 'schön', 'testpf:99']);
  assert.ok(r.offen, 'wartet auf den Abgleich mit HA');
});

test('Eintragsdialog: Treffen entfernen, Telefon und Bezug ergänzen, „Auch als …“', async () => {
  const r = await page.evaluate(async () => {
    const FL = window.__SC.FL, F = window.__SC.F3;
    const d = FL.eintragDialog({ ich: 'i:anna', p: 'p:x' });
    d.box.querySelector('.tr .x').click();          // Treffen vom 01.11. entfernen
    [...d.box.querySelectorAll('button')].find((b) => b.textContent === '+ Nummer').click();
    const tel = d.box.querySelector('.tel input'); tel.value = '0171 555';
    const auch = [...d.box.querySelectorAll('input')].find((i) => i.placeholder.startsWith('Link zu'));
    auch.value = 'https://www.joyclub.de/profile/4242.zweit.html';
    [...d.box.querySelectorAll('button')].find((b) => b.textContent === 'Auch als …').click();
    await new Promise((res) => setTimeout(res, 50));
    d.speichern();
    const V = F.view();
    return { tr: F.treffenVon('i:anna', 'p:x').length, tel: V.person['p:x'].tel, konto: V.konto['joyclub:4242'] && V.konto['joyclub:4242'].personen };
  });
  assert.equal(r.tr, 0);
  assert.deepEqual(r.tel, [{ nr: '0171 555', art: '' }]);
  assert.deepEqual(r.konto, ['p:x']);
});

test('Konto aus Eingabe: Telefon, JOYclub, eroNity, unbekannte Seite', async () => {
  const r = await page.evaluate(async () => {
    const k = window.__SC.FL.kontoAusEingabe;
    return [await k('0171 / 123 45 67'), await k('https://www.joyclub.de/profile/123.abc.html'), await k('https://www.eronity.com/profil.php?n=Hase'), (await k('https://example.org/u/x')).pf];
  });
  assert.equal(r[0].pf, 'tel'); assert.equal(r[0].uid, '01711234567');
  assert.deepEqual([r[1].pf, r[1].uid, r[1].nick], ['joyclub', '123', 'abc']);
  assert.deepEqual([r[2].pf, r[2].uid], ['eronity', 'hase']);
  assert.equal(r[3], 'example');
});

test('Liste öffnen: direkt unter einer sichtbaren festen Kopfleiste, ohne Kopfleiste ganz oben (JOY+)', async () => {
  const lage = async (mitKopf) => page.evaluate(async (mitKopf) => {
    document.body.innerHTML = '';
    if (mitKopf) document.body.insertAdjacentHTML('beforeend', '<header style="position:fixed;top:0;left:0;right:0;height:60px;background:#000"></header>');
    else document.body.insertAdjacentHTML('beforeend', '<header style="position:fixed;top:0;left:0;right:0;height:60px;display:none"></header>');
    document.body.insertAdjacentHTML('beforeend', '<div style="height:400px"></div><main><p>Inhalt</p></main><footer style="height:3000px"></footer>');
    window.__SC.FL.liste('testpf', null);
    await new Promise((r) => setTimeout(r, 50));
    const top = Math.round(document.getElementById('sc-fl-liste').getBoundingClientRect().top);
    history.back(); await new Promise((r) => setTimeout(r, 50));
    return top;
  }, mitKopf);
  const mit = await lage(true), ohne = await lage(false);
  assert.ok(mit >= 60 && mit <= 72, 'unter der Kopfleiste: ' + mit);
  assert.ok(ohne >= 0 && ohne <= 12, 'kein leerer Streifen: ' + ohne);
});

test('Liste öffnen: unter gestapelten Leisten (feste Kopfleiste + klebende Reiter darunter)', async () => {
  const top = await page.evaluate(async () => {
    document.body.innerHTML = '<header style="position:fixed;top:0;left:0;right:0;height:50px;background:#000"></header>'
      + '<div style="height:200px"></div><nav style="position:sticky;top:50px;height:40px;background:#333"></nav>'
      + '<div style="height:200px"></div><main><p>Inhalt</p></main><footer style="height:3000px"></footer>';
    window.__SC.FL.liste('testpf', null);
    await new Promise((r) => setTimeout(r, 50));
    const t = Math.round(document.getElementById('sc-fl-liste').getBoundingClientRect().top);
    history.back(); await new Promise((r) => setTimeout(r, 50));
    return t;
  });
  assert.ok(top >= 90 && top <= 102, 'unter beiden Leisten: ' + top);
});

test('Liste öffnen: ganz oben unter einem hohen festen Block (scrollY 0) → rückt nach unten', async () => {
  const top = await page.evaluate(async () => {
    document.body.innerHTML = '<div id="main_navigation" style="position:fixed;top:0;left:0;right:0;height:202px;background:#000"></div>'
      + '<main style="padding-top:20px"><p>Inhalt</p></main><footer style="height:3000px"></footer>';
    window.__SC.FL.liste('testpf', null);
    await new Promise((r) => setTimeout(r, 50));
    const t = [Math.round(document.getElementById('sc-fl-liste').getBoundingClientRect().top), scrollY];
    history.back(); await new Promise((r) => setTimeout(r, 50));
    return t;
  });
  assert.ok(top[0] >= 202 && top[0] <= 216 && top[1] === 0, 'unter dem festen Block: ' + top);
});

test('Liste mit Karten (Plattform mit listeKarten): Sortierknöpfe, Statusknöpfe mit Farbe', async () => {
  const r = await page.evaluate(async () => {
    document.body.innerHTML = '<main><p>Inhalt</p></main>';
    window.__SC.FL.plattform('testkarten', { name: 'T', listeKarten: true, aktiv: () => false, ich: () => ({ uid: '1' }), profil: () => null });
    window.__SC.FL.liste('testkarten', null);
    await new Promise((res) => setTimeout(res, 50));
    const host = document.getElementById('sc-fl-liste'), sr = host.shadowRoot;
    const out = { karten: host.classList.contains('karten'), sort: [...sr.querySelectorAll('.sort button')].map((b) => b.textContent), st: [...sr.querySelectorAll('.chips > button')].map((b) => b.style.getPropertyValue('--st')), titel: sr.querySelector('h2').textContent.trim() };
    sr.querySelectorAll('.sort button')[1].click();
    out.az = sr.querySelector('.sort button.an').textContent;
    history.back(); await new Promise((res) => setTimeout(res, 50));
    return out;
  });
  assert.equal(r.karten, true);
  assert.deepEqual(r.sort, ['Letzter Fick', 'A–Z']);
  assert.equal(r.az, 'A–Z');
  assert.equal(r.titel, 'Fickliste');
  assert.ok(r.st.every((x) => /^#/.test(x)), r.st.join(','));   // ohne eigenes Ich gibt es keine Statusknöpfe
});
