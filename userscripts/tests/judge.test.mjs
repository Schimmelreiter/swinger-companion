// node --test userscripts/tests: JOYclub-Einstufung (judge) rechnet über den Kern (SC.Regeln.einstufen) – Vergleich mit der
// bisherigen eigenen Rechnung von JOYclub (bis 0.16) über ein Raster aus Typen, Altern und Einstellungen
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser, page, ctx;
const HOOK = 'window.__scJoyTest = (x) => { window.__joy = x; }; window.__scTest = (SC) => { window.__SC = SC; };';
before(async () => {
  browser = await launch();
  ({ page, ctx } = await openPage(browser, { url: 'https://www.joyclub.de/', html: '<html><head></head><body data-session-user-id="9000"><main></main></body></html>', init: HOOK }));
  for (let i = 0; i < 80 && !(await page.evaluate(() => !!(window.__joy && window.__joy.judge))); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });

test('judge: Kern-Rechnung = bisherige JOYclub-Rechnung (Typen, Alter, Paare, Sugar, gemeinsame/getrennte Grenzen)', async () => {
  const r = await page.evaluate(() => {
    const J = window.__joy;
    const ignTop = (x) => (x >= 100 ? Infinity : x);
    // bisherige Rechnung (0.16), nur die Zahlen – Gruppe und Typerkennung sind unverändert
    function alt(c, src, cfg, gruppe) {
      const out = { kind: null, hit: false, active: false, stage: null, unclear: false };
      const g = gruppe;
      const G = cfg.GROUPS[g];
      const ages = c.ages.filter((a) => a >= 18 && a <= 120);
      if (!ages.length) { out.unclear = true; return out; }
      const vals = (gg, who) => { const row = cfg.GROUPS[gg].src[cfg.SHARED ? 'Likes' : src]; const v = gg === 'p' ? row[who || 'm'] : row; return [v[0], v[1], ignTop(v[2])]; };
      const stageOf = (a, v) => (a <= v[0] ? 1 : a <= v[1] ? 2 : 3);
      if (g === 'p') {
        if (c.type === 'Männer-Paar' || c.type === 'Frauen-Paar') {
          const who = c.type === 'Männer-Paar' ? 'm' : 'f';
          const a = Math.max(...ages); const v = vals('p', who);
          out.stage = stageOf(a, v);
          const gap = ages.length === 2 ? Math.abs(ages[0] - ages[1]) : null;
          const rule = who === 'm' ? G.sd : G.sm;
          if (gap != null && rule && rule.on && gap >= rule.gap) out.kind = who === 'm' ? 'sd' : 'sm';
          else if (a >= v[2]) out.kind = 'geronto';
          if (ages.length < 2 && !out.kind) out.unclear = true;
        } else {
          if (ages.length < 2) { out.unclear = true; out.stage = stageOf(ages[0], vals('p', 'm')); return out; }
          const [fa, ma] = ages; const vf = vals('p', 'f'), vm = vals('p', 'm');
          const any = G.coupleMode === 'any';
          out.stage = any ? Math.max(stageOf(fa, vf), stageOf(ma, vm)) : Math.min(stageOf(fa, vf), stageOf(ma, vm));
          const ger = any ? (fa >= vf[2] || ma >= vm[2]) : (fa >= vf[2] && ma >= vm[2]);
          const sd = G.sd && G.sd.on && ma - fa >= G.sd.gap, sm = G.sm && G.sm.on && fa - ma >= G.sm.gap;
          out.kind = sd ? 'sd' : ger ? 'geronto' : sm ? 'sm' : null;
        }
      } else {
        const a = Math.max(...ages); const v = vals(g); out.stage = stageOf(a, v);
        if (a >= v[2]) out.kind = g === 'm' ? 'opa' : 'oma';
      }
      out.hit = !!out.kind; out.active = out.hit && !!G.ignore;
      return out;
    }
    const basis = J.cfgJetzt();
    const varianten = [];
    for (const shared of [true, false]) for (const any of ['any', 'all']) for (const sd of [true, false]) for (const ign of [true, false]) {
      const cfg = JSON.parse(JSON.stringify(basis));
      cfg.SHARED = shared;
      for (const g of ['m', 'f', 'p']) {
        cfg.GROUPS[g].ignore = ign;
        for (const [i, q] of ['Likes', 'Besucher', 'Party', 'Gruppen', 'Suche'].entries()) {
          const v = [28 + i, 45 + i, 50 + i];
          cfg.GROUPS[g].src[q] = g === 'p' ? { f: [25 + i, 40 + i, 47 + i], m: [30 + i, 49 + i, 55 + i] } : v;
        }
      }
      cfg.GROUPS.p.coupleMode = any; cfg.GROUPS.p.sd = { on: sd, gap: 15 }; cfg.GROUPS.p.sm = { on: !sd, gap: 12 };
      varianten.push(cfg);
    }
    const typen = ['Mann', 'Frau', 'Paar', 'Männer-Paar', 'Frauen-Paar'];
    const alterListen = [[], [20], [30], [46], [52], [70], [25, 30], [30, 52], [52, 30], [45, 62], [60, 61], [22, 44], [44, 22], [99, 18]];
    const fehler = []; let n = 0;
    for (const cfg of varianten) for (const t of typen) for (const ages of alterListen) for (const src of ['Likes', 'Besucher', 'Suche']) {
      if (t !== 'Mann' && t !== 'Frau' && !Object.keys(cfg.GROUPS.p.types || {}).length && !(cfg.GROUPS.p.types || []).length) continue;
      const neu = J.judge({ type: t, ages }, src, cfg);
      if (neu.group == null) continue;
      const a = alt({ type: t, ages }, src, cfg, neu.group);
      n++;
      for (const k of ['kind', 'hit', 'active', 'stage', 'unclear']) if (neu[k] !== a[k]) { fehler.push(`${t} ${ages.join('/')} ${src} shared=${cfg.SHARED} ${cfg.GROUPS.p.coupleMode} sd=${cfg.GROUPS.p.sd.on} ign=${cfg.GROUPS.m.ignore}: ${k} neu=${neu[k]} alt=${a[k]}`); break; }
    }
    return { n, fehler: fehler.slice(0, 10), anzahl: fehler.length };
  });
  assert.ok(r.n > 500, 'Fälle: ' + r.n);
  assert.deepEqual(r.fehler, [], `${r.anzahl} Abweichungen`);
});

test('guestStage (Anzeige-Stufe): Kern-Rechnung = bisherige JOYclub-Rechnung', async () => {
  const r = await page.evaluate(() => {
    const J = window.__joy;
    const ignTop = (x) => (x >= 100 ? Infinity : x);
    function alt(g, grp, cfg, src, opt) {
      let ages = g.ages.filter((a) => a >= 18 && a <= 120);
      if (!ages.length) return 3;
      const vals = (gg, who) => { const row = cfg.GROUPS[gg].src[cfg.SHARED ? 'Likes' : src]; const v = gg === 'p' ? row[who || 'm'] : row; return [v[0], v[1], ignTop(v[2])]; };
      const stageOf = (a, v) => (a <= v[0] ? 1 : a <= v[1] ? 2 : 3);
      if (grp !== 'p') return stageOf(Math.max(...ages), vals(grp));
      const P = cfg.GROUPS.p;
      if (g.type === 'Männer-Paar' || g.type === 'Frauen-Paar') {
        const who = g.type === 'Frauen-Paar' ? 'f' : 'm';
        const gap = ages.length === 2 ? Math.abs(ages[0] - ages[1]) : null;
        const rule = who === 'm' ? P.sd : P.sm;
        if (gap != null && rule && rule.on && gap >= rule.gap) return 3;
        return stageOf(Math.max(...ages), vals('p', who));
      }
      if (ages.length < 2) {
        const who = 'm', a = ages[0];
        if (opt.tab) return stageOf(a, vals('p', who));
        ages = [Math.max(18, a - 7), a];
      }
      const [fa, ma] = ages;
      if ((P.sd && P.sd.on && ma - fa >= P.sd.gap) || (P.sm && P.sm.on && fa - ma >= P.sm.gap)) return 3;
      const sf = stageOf(fa, vals('p', 'f')), sm = stageOf(ma, vals('p', 'm'));
      return P.coupleMode === 'any' ? Math.max(sf, sm) : Math.min(sf, sm);
    }
    const basis = J.cfgJetzt();
    const fehler = []; let n = 0;
    for (const shared of [true, false]) for (const any of ['any', 'all']) for (const sd of [true, false]) {
      const cfg = JSON.parse(JSON.stringify(basis));
      cfg.SHARED = shared;
      for (const g of ['m', 'f', 'p']) for (const [i, q] of ['Likes', 'Besucher', 'Party', 'Gruppen', 'Suche'].entries()) cfg.GROUPS[g].src[q] = g === 'p' ? { f: [25 + i, 40 + i, 47 + i], m: [30 + i, 49 + i, 55 + i] } : [28 + i, 45 + i, 50 + i];
      cfg.GROUPS.p.coupleMode = any; cfg.GROUPS.p.sd = { on: sd, gap: 15 }; cfg.GROUPS.p.sm = { on: !sd, gap: 12 };
      for (const [type, grp] of [['Mann', 'm'], ['Frau', 'f'], ['Paar', 'p'], ['Männer-Paar', 'p'], ['Frauen-Paar', 'p']])
        for (const ages of [[], [20], [30], [46], [52], [70], [25, 30], [30, 52], [52, 30], [45, 62], [60, 61], [22, 44], [44, 22]])
          for (const src of ['Party', 'Likes', 'Suche']) for (const tab of [false, true]) {
            n++;
            const neu = J.guestStage({ type, ages }, grp, cfg, src, { tab }), a = alt({ type, ages }, grp, cfg, src, { tab });
            if (neu !== a) fehler.push(`${type} ${ages.join('/')} ${src} tab=${tab} shared=${shared} ${any} sd=${sd}: neu=${neu} alt=${a}`);
          }
    }
    return { n, fehler: fehler.slice(0, 10), anzahl: fehler.length };
  });
  assert.ok(r.n > 500, 'Fälle: ' + r.n);
  assert.deepEqual(r.fehler, [], `${r.anzahl} Abweichungen`);
});
