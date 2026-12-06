// node --test userscripts/tests: Debug-Version – Menü, Prüflauf „Nur lesen“ und ein Paar „Mit Schreiben“ (poppen.de)
// gegen ein nachgebautes Home Assistant (verschlüsselter Webhook, kind „rec“/„pruef“) und eine nachgebaute poppen-Welt.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as wc } from 'node:crypto';
import fs from 'node:fs';
import { launch, openPage, wait } from './harness.mjs';
import { debugAus } from '../build-debug.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser.close(); });

test('Debug-Datei ist aktuell (node userscripts/build-debug.mjs)', () => {
  const src = fs.readFileSync(new URL('../swinger-companion.user.js', import.meta.url), 'utf8');
  assert.equal(fs.readFileSync(new URL('../swinger-companion_debug.user.js', import.meta.url), 'utf8'), debugAus(src));
  assert.match(src, /const SC_DEBUG = false;/);
});

// ---------- nachgebautes Home Assistant ----------
const KEY = Buffer.alloc(32, 7).toString('base64url');              // 43 Zeichen
const HA_URL = 'https://ha.test/api/webhook/abc';
function fakeHa(konten) {
  const paare = {}, rec = [], best = {};
  let n = 0;
  const key = wc.subtle.importKey('raw', Buffer.from(KEY, 'base64url'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function handle(p) {
    if (p.kind === 'rec') { rec.push(p); return { ok: true }; }
    if (p.kind !== 'pruef') return { ok: true };
    const sk = (k) => (k.uid ? String(k.uid) : 'nick:' + String(k.nick || '').toLowerCase());
    if (p.op === 'konten') return { ok: true, konten: konten[p.platform] || [] };
    if (p.op === 'start') {
      const a = sk(p.ich), b = sk(p.partner);
      const offen = Object.entries(paare).find(([, x]) => x.platform === p.platform && x.a === b && x.b === a && !x.b_da);
      if (offen) { offen[1].b_da = 1; return { ok: true, rolle: 'B', paar: { id: offen[0], felder: offen[1].felder } }; }
      const id = 'p' + (++n); paare[id] = { platform: p.platform, a, b, felder: {} };
      return { ok: true, rolle: 'A', paar: { id, felder: {} } };
    }
    if (p.op === 'set') { paare[p.id].felder[p.feld] = p.wert; return { ok: true }; }
    if (p.op === 'get') return { ok: true, paar: { id: p.id, felder: paare[p.id].felder } };
    // Bestätigungen wie pruef.py
    if (p.op === 'melden') { for (const e of p.eintraege || []) { (best[e.key] = best[e.key] || {})[e.teil] = e.ergebnis; } return { ok: true }; }
    if (p.op === 'bestaetigt') {
      const gilt = (t) => ('lesen' in t ? t.lesen === 'ok' : t.tun === 'ok' && t.gegenprobe && t.gegenprobe !== 'fehler' && t.zurueck && t.zurueck !== 'fehler');
      return { ok: true, keys: Object.keys(best).filter((k) => k.startsWith(p.platform + '|') && gilt(best[k])) };
    }
    if (p.op === 'zuruecksetzen') { for (const k of Object.keys(best)) delete best[k]; return { ok: true }; }
    return { ok: false };
  }
  async function http(url, data) {
    if (!url.startsWith(HA_URL)) return null;
    const env = JSON.parse(data);
    const k = await key;
    const p = JSON.parse(Buffer.from(await wc.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(env.iv, 'base64') }, k, Buffer.from(env.data, 'base64'))).toString());
    const ans = await handle(p);
    const iv = wc.getRandomValues(new Uint8Array(12));
    const ct = await wc.subtle.encrypt({ name: 'AES-GCM', iv }, k, Buffer.from(JSON.stringify(ans)));
    return { status: 200, text: JSON.stringify({ iv: Buffer.from(iv).toString('base64'), data: Buffer.from(ct).toString('base64') }) };
  }
  return { http, paare, rec, best };
}

// ---------- nachgebaute poppen-Welt: zwei Konten, Sperren, Prüfgruppe 704 (Leiter: Konto 1) ----------
const ok = (data) => ({ json: { code: 0, data, msg: '' } });
const POP_HTML = '<html><head></head><body><header><a href="/inbox">Post</a></header><main></main></body></html>';
function poppenWelt() {
  const W = { sperren: new Set(), gruppe: { 1001: 'owner', 1002: 'visible_member' }, mods: new Set(['1002']), log: [] };
  const nick = { 1001: 'Eins', 1002: 'Zwei' };
  const idOf = (n) => Object.keys(nick).find((k) => nick[k].toLowerCase() === String(n).toLowerCase());
  W.api = (me) => (path, req) => {
    const p = path.replace(/^\/v2-api\//, ''), b = req.body || {};
    W.log.push(`${me} ${req.method} ${p}`);
    if (p === 'user/session/info') return ok({ account: { uid: +me, nickname: nick[me], gender: ['m'], age: [50], membership: 'free' } });
    if (p === 'ignore/uid/list') return ok({ list: [...W.sperren].filter((x) => x.startsWith(me + '>')).map((x) => x.split('>')[1]) });
    if (p === 'ignore/be-ignored/uid/list') return ok({ list: [...W.sperren].filter((x) => x.endsWith('>' + me)).map((x) => x.split('>')[0]) });
    if (p === 'ignore/add') { W.sperren.add(me + '>' + b.uid); return ok(null); }
    if (p === 'ignore/delete') { W.sperren.delete(me + '>' + b.uid); return ok(null); }
    if (p === 'group/profile') return ok({ attendee_status: W.gruppe[me] === 'owner' ? 'owner' : W.gruppe[me], creator: { uid: 1001, nickname: 'Eins' } });
    if (p === 'group/moderator/list') return ok({ users: [...W.mods].map((u) => ({ uid: +u, nickname: nick[u] })) });
    if (p === 'group/attendee/kick') { const u = idOf(b.nickname); W.gruppe[u] = 'guest'; W.mods.delete(u); return ok(null); }
    if (p === 'group/704/attend') { W.gruppe[me] = 'visible_member'; return ok({ attendee_status: 'visible_member' }); }
    if (p === 'group/moderator/promote') { W.mods.add(idOf(b.nickname)); return ok({ users: [] }); }
    if (path.startsWith('/v2-api/')) return ok({});
    return null;
  };
  return W;
}
const gmFor = (me) => ({ sc_ha_url: `${HA_URL}#${KEY}`, sc_pruef_takt: 300, vaf2_owner: { uid: String(me), nick: me === 1001 ? 'Eins' : 'Zwei', seit: 1 } });
const waitFor = async (page, fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await wait(200); } return false; };

test('Debug-Version: Prüfläufe nur dort im Menü', async () => {
  const ha = fakeHa({});
  const W = poppenWelt();
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: gmFor(1001), api: W.api('1001'), script: 'debug', ha: ha.http });
  assert.ok(await waitFor(page, () => (window.__menu || []).includes('Prüflauf (Mit Schreiben)')), 'Prüflauf im Menü');
  const menu = await page.evaluate(() => window.__menu);
  assert.ok(menu.includes('Prüflauf (Nur lesen)'));
  await ctx.close();
  // normale Version: keine Prüfläufe
  const n = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: gmFor(1001), api: W.api('1001') });
  await wait(4000);
  assert.ok(!(await n.page.evaluate(() => window.__menu || [])).some((m) => /Prüflauf/.test(m)));
  await n.ctx.close();
});

test('Debug-Version: Prüflauf „Nur lesen“ auf poppen.de schickt seine Schritte an Home Assistant', async () => {
  const ha = fakeHa({});
  const W = poppenWelt();
  const { page, ctx } = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: gmFor(1001), api: W.api('1001'), script: 'debug', ha: ha.http });
  assert.ok(await waitFor(page, () => !!(window.__menuFn || {})['Prüflauf (Nur lesen)']));
  await page.evaluate(() => window.__menuFn['Prüflauf (Nur lesen)']());
  const t0 = Date.now();
  while (Date.now() - t0 < 30000 && !ha.rec.some((r) => (r.data.ereignisse || []).some((e) => e.art === 'Prüflauf'))) await wait(300);
  const lauf = ha.rec.flatMap((r) => r.data.ereignisse || []).find((e) => e.art === 'Prüflauf').d;
  assert.equal(lauf.art, 'lesen');
  assert.ok(lauf.schritte.length >= 10, 'Schritte: ' + lauf.schritte.length);
  assert.ok(lauf.schritte.every((x) => x.name && x.ergebnis), 'jeder Schritt mit Ergebnis');
  assert.deepEqual(W.log.filter((l) => / POST (ignore\/(add|delete)|group\/attendee\/kick|group\/\d+\/attend|group\/moderator\/promote)/.test(l)), [], 'nichts geschrieben');
  await ctx.close();
});

test('Debug-Version: Prüfpaar „Mit Schreiben“ – Gegenproben, Rücknahme, alles wieder gleich', async () => {
  const ha = fakeHa({ poppen: [{ uid: '1001', nick: 'Eins' }, { uid: '1002', nick: 'Zwei' }] });
  const W = poppenWelt();
  const vorher = JSON.stringify({ s: [...W.sperren], g: W.gruppe, m: [...W.mods].sort() });
  const A = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: gmFor(1001), api: W.api('1001'), script: 'debug', ha: ha.http });
  const B = await openPage(browser, { url: 'https://www.poppen.de/', html: POP_HTML, gm: gmFor(1002), api: W.api('1002'), script: 'debug', ha: ha.http });
  for (const x of [A, B]) assert.ok(await waitFor(x.page, () => !!(window.__menuFn || {})['Prüflauf (Mit Schreiben)']));
  await A.page.evaluate(() => window.__menuFn['Prüflauf (Mit Schreiben)']());
  await wait(1500);
  await B.page.evaluate(() => window.__menuFn['Prüflauf (Mit Schreiben)']());
  const t0 = Date.now();
  const fertig = () => Object.values(ha.paare).some((p) => p.felder.A_gleich && p.felder.B_gleich);
  while (Date.now() - t0 < 90000 && !fertig()) await wait(300);
  const paar = Object.values(ha.paare).find((p) => p.felder.A_gleich);
  assert.ok(paar && paar.felder.B_gleich, 'beide Läufe fertig');
  assert.deepEqual(paar.felder.A_gleich, { gleich: true, abweichungen: [] });
  assert.deepEqual(paar.felder.B_gleich, { gleich: true, abweichungen: [] });
  assert.equal(JSON.stringify({ s: [...W.sperren], g: W.gruppe, m: [...W.mods].sort() }), vorher, 'Welt wie vorher');
  // es wurde wirklich geschrieben und gegengeprüft
  assert.ok(W.log.includes('1001 POST ignore/add') && W.log.includes('1002 POST ignore/add'));
  assert.ok(W.log.includes('1001 POST group/attendee/kick') && W.log.includes('1002 POST group/704/attend') && W.log.includes('1001 POST group/moderator/promote'));
  const laeufe = ha.rec.flatMap((r) => r.data.ereignisse || []).filter((e) => e.art === 'Prüflauf').map((e) => e.d);
  for (const l of laeufe.filter((x) => x.art === 'schreiben')) {
    const gp = l.schritte.filter((s) => s.name.startsWith('Gegenprobe'));
    assert.ok(gp.find((s) => s.name.includes('Sperren')).ergebnis === 'ok', `${l.rolle}: Sperre gegengeprüft`);
    assert.ok(!l.schritte.some((s) => s.ergebnis === 'fehler'), `${l.rolle}: keine Fehler – ` + JSON.stringify(l.schritte.filter((s) => s.ergebnis === 'fehler')));
  }
  // zweiter Lauf: Sperren und Gruppe sind in beide bzw. eine Richtung bestätigt und werden ausgelassen
  const n0 = W.log.length;
  for (const x of [A, B]) await x.page.evaluate(() => { window.__menuFn['Prüflauf (Mit Schreiben)'](); });
  const t1 = Date.now();
  while (Date.now() - t1 < 90000 && Object.values(ha.paare).filter((p) => p.felder.A_gleich && p.felder.B_gleich).length < 2) await wait(300);
  assert.equal(Object.values(ha.paare).filter((p) => p.felder.A_gleich && p.felder.B_gleich).length, 2, 'zweites Paar fertig');
  const neu = W.log.slice(n0).filter((l) => / POST (ignore\/(add|delete)|group\/attendee\/kick|group\/\d+\/attend|group\/moderator\/promote)/.test(l));
  assert.deepEqual(neu, [], 'bestätigte Aktionen nicht wiederholt');
  await A.ctx.close(); await B.ctx.close();
});
