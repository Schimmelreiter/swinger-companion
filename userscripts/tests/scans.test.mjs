// node --test userscripts/tests: Hintergrundscans (SC.Scans, 0.14) – Zeitplan, Bündelung, Moppel-Gedächtnis, Scan-Auswahl
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openPage, wait } from './harness.mjs';

let browser, page, ctx, store;
const UNITS = {
  'f3/ich/i:a': { ts: 1, by: 't', v: true }, 'f3/ich/i:a/konten': { ts: 1, by: 't', v: ['joyclub:1'] },
};
before(async () => {
  browser = await launch();
  ({ page, ctx, store } = await openPage(browser, { url: 'https://xhamster.com/', gm: { sc_f3_units: UNITS, sc_f3_v: 1 }, init: 'window.__scTest = (SC) => { window.__SC = SC; };' }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.__SC)); i++) await wait(100);
});
after(async () => { await ctx.close(); await browser.close(); });

const H = 3600000;

test('Zeitplan: Intervall ab dem Ende, Warten auf einen laufenden Scan, nie, kein Bedarf', async () => {
  const r = await page.evaluate((H) => {
    const p = window.__SC.Scans.plan, cfg = { intervall: 6 }, t = 100 * H;
    return {
      erst: p(cfg, null, t).faellig,
      zuFrueh: p(cfg, { beginn: t - 2 * H, ende: t - H }, t),
      faellig: p(cfg, { beginn: t - 8 * H, ende: t - 6 * H }, t).faellig,
      // Beispiel des Nutzers: Browser fertig um 15 Uhr, Smartphone wäre um 16 Uhr dran → 21 Uhr
      beispiel: p(cfg, { beginn: 14 * H, ende: 15 * H }, 16 * H),
      laeuft: p(cfg, { beginn: t - 10 * 60000 }, t),
      abgebrochen: p(cfg, { beginn: t - 31 * 60000 }, t).faellig,
      nie: p({ intervall: 0 }, null, t).warum,
      ohne: p(cfg, null, t, []).warum,
    };
  }, H);
  assert.equal(r.erst, true);
  assert.equal(r.zuFrueh.faellig, false);
  assert.equal(r.zuFrueh.ab, 100 * H - H + 6 * H);
  assert.equal(r.faellig, true);
  assert.deepEqual([r.beispiel.faellig, r.beispiel.ab], [false, 21 * H]);
  assert.deepEqual([r.laeuft.faellig, r.laeuft.warum], [false, 'läuft woanders']);
  assert.equal(r.abgebrochen, true, 'nach 30 Minuten ohne Ende gilt er als abgebrochen');
  assert.equal(r.nie, 'nie');
  assert.equal(r.ohne, 'kein Bedarf');
});

test('Scan eines anderen Exemplars mit demselben Ich zählt wie ein eigener (Format 3)', async () => {
  const r = await page.evaluate((H) => {
    const S = window.__SC.Scans;
    window.__SC.F3.empfangen([{ unit: 'f3/ich/i:a/scan/joyclub', ts: 5, by: 'HA', value: { beginn: 14 * H, ende: 15 * H, von: 'App' } }]);
    return { l: S.letzter('joyclub', 'i:a'), plan: S.plan(S.einstellung('joyclub'), S.letzter('joyclub', 'i:a'), 16 * H) };
  }, H);
  assert.equal(r.l.von, 'App');
  assert.equal(r.plan.ab, 21 * H);
});

test('Einstellungen je Plattform, mit Werkswerten', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC.Scans;
    const vor = S.einstellung('poppen');
    S.setzen('poppen', { intervall: 24, sichtbar: true });
    return { vor, nach: S.einstellung('poppen'), joy: S.einstellung('joyclub') };
  });
  assert.deepEqual(r.vor, { intervall: 6, sichtbar: false });
  assert.deepEqual(r.nach, { intervall: 24, sichtbar: true });
  assert.deepEqual(r.joy, { intervall: 6, sichtbar: false }, 'andere Plattform unverändert');
});

test('Tiefenscan bündelt: sichtbar → einmal unsichtbar und zurück; Freunde-Sichtbarkeit → nur Freunde unsichtbar', async () => {
  const r = await page.evaluate(async () => {
    const S = window.__SC.Scans;
    const mk = (start) => {
      const log = [];
      let zustand = start;
      return { log, a: { sicht: { lesen: async () => zustand, setzen: async (m) => { log.push('→' + m + (S.gesperrt('joyclub') ? '!' : '')); zustand = m; return true; }, sperren: (an) => log.push(an ? 'sperre' : 'frei') } } };
    };
    const lauf = async (start, liste, freund) => {
      const x = mk(start);
      await S.tief('joyclub', x.a, liste, async (v) => x.log.push(v + (S.gesperrt('joyclub') ? '*' : '')), { freund });
      return x.log;
    };
    return {
      sichtbar: await lauf('sichtbar', ['a', 'b']),
      unsichtbar: await lauf('unsichtbar', ['a']),
      freunde: await lauf('freunde', ['a', 'f1', 'b'], (v) => v.startsWith('f')),
      leer: await lauf('sichtbar', []),
      gesperrtDanach: S.gesperrt('joyclub'),
    };
  });
  assert.deepEqual(r.sichtbar, ['→unsichtbar', 'sperre', 'a*', 'b*', '→sichtbar!', 'frei']);
  assert.deepEqual(r.unsichtbar, ['a']);
  assert.deepEqual(r.freunde, ['a', 'b', '→unsichtbar', 'sperre', 'f1*', '→freunde!', 'frei']);
  assert.deepEqual(r.leer, []);
  assert.equal(r.gesperrtDanach, false);
});

test('Tiefenscans auch sichtbar: kein Umschalten', async () => {
  const r = await page.evaluate(async () => {
    const S = window.__SC.Scans;
    S.setzen('eronity', { sichtbar: true });
    const log = [];
    const a = { sicht: { lesen: async () => 'sichtbar', setzen: async (m) => { log.push(m); return true; } } };
    await S.tief('eronity', a, ['a'], async (v) => log.push(v));
    return log;
  });
  assert.deepEqual(r, ['a']);
});

test('Moppel-Ziele: Gegengeschlecht und Paare, bis unter die Blockiergrenze', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC.Scans, R = window.__SC.Regeln;
    const s = R.load();
    s.groups.w.ignore = true; s.groups.w.src.global = [29, 48, 55];
    s.groups.p.ignore = false;
    s.groups.m.ignore = true; s.groups.m.src.global = [29, 48, 60];
    return { mann: S.moppelZiele('m', s), frau: S.moppelZiele('w', s), km: S.MOPPEL_KM };
  });
  assert.deepEqual(r.mann, [{ gk: 'w', bis: 54 }, { gk: 'p', bis: 99 }]);
  assert.deepEqual(r.frau, [{ gk: 'm', bis: 59 }, { gk: 'p', bis: 99 }]);
  assert.equal(r.km, 150);
});

test('Moppel-Gedächtnis: Tatsache 14 Tage gültig, Einstufung je Ich nur bei Änderung', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC.Scans, F = window.__SC.F3;
    const jetzt = Date.now();
    S.faktMerken('joyclub', { uid: '77', nick: 'Test77', url: 'https://www.joyclub.de/profile/77.test77.html', typ: 'Paar' },
      { at: jetzt, p: [{ h: 180, w: 80, g: 'm' }, { h: 160, w: 118, g: 'w' }] });
    const k = F.view().konto['joyclub:77'];
    const bmiM = S.bmiAus(k.fig, 'm'), bmiW = S.bmiAus(k.fig, 'w'), bmi = S.bmiAus(k.fig);
    const e1 = S.einstufungMerken('i:a', 'joyclub', '77', S.moppelStufe(bmiM), bmiM);
    const e2 = S.einstufungMerken('i:a', 'joyclub', '77', S.moppelStufe(bmiM), bmiM);
    return { k: { nick: k.nick, pf: k.pf, fig: k.fig.p }, bmiM, bmiW, bmi, stufe: S.moppelStufe(bmiM), e1, e2,
      frisch: !!S.fakt('joyclub', '77'), noch: !!S.fakt('joyclub', '77', jetzt + 13 * 864e5), alt: !!S.fakt('joyclub', '77', jetzt + 15 * 864e5),
      liste: S.einstufungen('i:a', 'joyclub').map((x) => [x.uid, x.s, x.bmi, x.nick]) };
  });
  assert.deepEqual(r.k, { nick: 'Test77', pf: 'joyclub', fig: [{ h: 180, w: 80, g: 'm' }, { h: 160, w: 118, g: 'w' }] });
  assert.equal(r.bmiM, 46.1, 'als Mann zählt die Frau des Paars');
  assert.equal(r.bmiW, 24.7, 'als Frau zählt der Mann');
  assert.equal(r.bmi, 46.1, 'ohne eigenes Geschlecht die höchste');
  assert.equal(r.stufe, 3);
  assert.deepEqual([r.e1, r.e2], [true, false]);
  assert.deepEqual([r.frisch, r.noch, r.alt], [true, true, false]);
  assert.deepEqual(r.liste, [['77', 3, 46.1, 'Test77']]);
  assert.equal(Object.keys(store.sc_f3_pend || {}).some((u) => u === 'f3/ich/i:a/moppel/joyclub:77'), true, 'geht an Home Assistant');
});

test('Scan-Auswahl: gleicher Aufbau, Farben der Plattform, Auswahl und Wahlknopf', async () => {
  const r = await page.evaluate(async () => {
    const D = window.__SC.ScanDialog;
    const out = {};
    for (const pf of ['joyclub', 'poppen', 'eronity', 'xhamster']) {
      let start = null;
      D.oeffnen({ pf, titel: pf + '-Scan', stand: 'Stand', zeilen: [{ k: 'a', titel: 'A', an: true }, { k: 'b', titel: 'B' }],
        modus: [{ k: 'dry', titel: 'Probelauf', an: true }, { k: 'block', titel: 'Blockieren' }], start: 'Los', onStart: (s, m) => { start = [s, m]; } });
      const box = document.querySelector('.sc-sd');
      const knopf = box.querySelector('.sc-sd-start');
      out[pf] = { akzent: getComputedStyle(knopf).backgroundColor, zeilen: box.querySelectorAll('.sc-sd-q').length, kopf: getComputedStyle(box.querySelector('header')).fontSize };
      box.querySelector('input[value=b]').click();
      box.querySelector('input[value=block]').click();
      knopf.click();
      out[pf].start = start;
      out[pf].zu = !document.querySelector('.sc-sd');
    }
    // ohne Auswahl ist der Startknopf aus
    D.oeffnen({ pf: 'joyclub', titel: 'x', zeilen: [{ k: 'a', titel: 'A' }], onStart: () => {} });
    out.aus = document.querySelector('.sc-sd-start').disabled;
    document.querySelector('[data-ab]').click();
    return out;
  });
  assert.equal(r.joyclub.akzent, 'rgb(199, 27, 27)');
  assert.equal(r.poppen.akzent, 'rgb(251, 192, 45)');
  assert.equal(r.eronity.akzent, 'rgb(250, 169, 0)');
  assert.equal(r.xhamster.akzent, 'rgb(92, 92, 92)');
  for (const pf of ['joyclub', 'poppen', 'eronity', 'xhamster']) {
    assert.equal(r[pf].zeilen, 4);
    assert.equal(r[pf].kopf, '26px');
    assert.deepEqual(r[pf].start, [['a', 'b'], 'block']);
    assert.equal(r[pf].zu, true);
  }
  assert.equal(r.aus, true);
});

test('Einstellungsabschnitt „Scans“: Auswahl und Schalter speichern je Plattform', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC.Scans;
    const box = S.abschnitt('xhamster', { akzent: '#5c5c5c' });
    document.body.appendChild(box);
    const sel = box.querySelector('select');
    const texte = [...sel.options].map((o) => o.textContent);
    sel.value = '12'; sel.dispatchEvent(new Event('change'));
    const cb = box.querySelector('input[type=checkbox]'); cb.click();
    return { texte, cfg: S.einstellung('xhamster'), stand: box.querySelector('[data-sc=stand]').textContent };
  });
  assert.deepEqual(r.texte, ['alle 6 Stunden', 'alle 12 Stunden', 'täglich', 'nie']);
  assert.deepEqual(r.cfg, { intervall: 12, sichtbar: true });
  assert.match(r.stand, /^Hintergrundscan: /);
});

test('Plattformnamen in der festgelegten Schreibweise', async () => {
  const n = await page.evaluate(() => window.__SC.FL.PF_NAME);
  assert.deepEqual(['joyclub', 'poppen', 'eronity', 'xhamster', 'wyylde', 'spicymatch', 'sdc', 'belswing', 'allmylinks', 'onlyfans', 'myfans'].map((k) => n[k]),
    ['JOYclub', 'Poppen', 'EroNity', 'xHamster', 'Wyylde', 'SpicyMatch', 'SDC', 'BelSwing', 'AllMyLinks', 'OnlyFans', 'MyFans']);
  const s = await page.evaluate(() => window.__SC.Scans.NAME);
  assert.deepEqual(s, { joyclub: 'JOYclub+', poppen: 'Poppen+', eronity: 'EroNity+', xhamster: 'xHamster+' });
  // die App setzt eigene Namen über __scHost.namen; fehlende Plattformen behalten den Browsernamen
  const a = await page.evaluate(() => { const S = window.__SC; const alt = S.host; S.host = { namen: { joyclub: 'JOY+', poppen: 'Popcorn+' } };
    const r = Object.assign({}, S.Scans.NAME); S.host = alt; return r; });
  assert.deepEqual(a, { joyclub: 'JOY+', poppen: 'Popcorn+', eronity: 'EroNity+', xhamster: 'xHamster+' });
});

test('Statistik eines Laufs: neu blockiert, neu auf der Whitelist, neu vermessen; Meldung an den Gastgeber', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC, Sc = S.Scans, gemeldet = [];
    const altHost = S.host;
    S.host = { scanFertig: (pf, st) => gemeldet.push([pf, st]) };
    const m = Sc.manuell('xhamster');
    Sc.zaehlen('xhamster', 'ignoriert'); Sc.zaehlen('xhamster', 'ignoriert'); Sc.zaehlen('poppen', 'ignoriert');
    S.Regeln.patch({ 'whitelist.names': [...((S.Regeln.load().whitelist || {}).names || []), { n: 'NeuerFreund', pf: 'xhamster' }, { n: 'Woanders', pf: 'poppen' }] });
    Sc.faktMerken('xhamster', { uid: '77', nick: 'K77' }, { p: [{ h: 165, w: 95 }] });
    const stat = m.ende();
    const zweimal = m.ende();
    const letzter = Sc.letzter('xhamster', null);
    const text = Sc.statText('xhamster', null);
    S.host = altHost;
    return { stat, gleich: stat === zweimal, letzter, text, gemeldet, joy: Sc.statZeile({ ignoriert: 3, whitelist: 0, vermessen: 0 }, 'joyclub') };
  });
  assert.deepEqual(r.stat, { ignoriert: 2, whitelist: 1, vermessen: 1 });
  assert.ok(r.gleich, 'ende() nur einmal');
  assert.deepEqual(r.letzter.stat, r.stat);
  assert.ok(r.letzter.ende >= r.letzter.beginn);
  assert.match(r.text, /^Letzter Lauf \(.*\): 2 neu blockiert · 1 neu auf der Whitelist · 1 Moppel neu vermessen$/);
  assert.equal(r.gemeldet.length, 1);
  assert.equal(r.gemeldet[0][0], 'xhamster');
  assert.equal(r.gemeldet[0][1].name, 'xHamster+');
  assert.equal(r.gemeldet[0][1].hintergrund, false);
  assert.match(r.joy, /^3 neu ignoriert · 0 neu auf der Whitelist/);
});

test('Opa-Schutz aktiv: gilt nur hier (nicht in den abgeglichenen Regeln); inaktiv = keine Einstufung, Statistik ohne Blockierte', async () => {
  const r = await page.evaluate(() => {
    const S = window.__SC, R = S.Regeln;
    R.setOn(false);
    const roh = S.gm(R.K, {}) || {};
    const aus = { load: R.load().on, isOn: R.isOn(), roh: Object.keys(roh).includes('on'), ohne: 'on' in R.ohneAn(R.load()),
      urteil: S.Ausblenden.urteil({ gk: 'm', ages: [80] }, 'xhamster', 'suche', Object.assign(R.load(), { groups: Object.assign(R.load().groups, { m: Object.assign(R.load().groups.m, { visual: true }) }) })),
      zeile: S.Scans.statZeile({ ignoriert: 0, whitelist: 1, vermessen: 0, inaktiv: true }, 'poppen'), stat: S.Scans.statistik('poppen', Date.now(), null) };
    // Regeln aus der App/HA mit „on: true“ übernehmen ändert den Schalter nicht (cfgApply speichert mit dem lokalen Wert)
    R.save(Object.assign(R.load(), { on: R.isOn() }));
    const nachSave = R.isOn();
    R.setOn(true);
    return Object.assign(aus, { nachSave, wieder: R.load().on });
  });
  assert.equal(r.load, false);
  assert.equal(r.isOn, false);
  assert.equal(r.roh, false, 'nicht in den abgeglichenen Regeln');
  assert.equal(r.ohne, false);
  assert.equal(r.urteil, false, 'inaktiv: nichts ausblenden');
  assert.equal(r.zeile, '1 neu auf der Whitelist (Opa-Schutz inaktiv)');
  assert.equal(r.stat.inaktiv, true);
  assert.equal(r.nachSave, false);
  assert.equal(r.wieder, true);
});

test('Fortschritt im Scan-Aufbau: In den Hintergrund, Abbrechen, am Ende Statistik und Schließen', async () => {
  const r = await page.evaluate(() => {
    const D = window.__SC.ScanDialog;
    let abgebrochen = 0;
    const l = D.lauf({ pf: 'xhamster', titel: 'xHamster+-Scan', abbrechen: () => abgebrochen++ });
    const k = () => [...document.querySelectorAll('.sc-sd-hg .sc-sd-knopf')].map((b) => b.textContent);
    const vorher = k();
    l.text('Seite 1'); l.anteil(0.5);
    document.querySelectorAll('.sc-sd-hg .sc-sd-knopf')[0].click();
    const versteckt = l.versteckt() && l.aktiv();
    const wieder = D.lauf({ pf: 'xhamster', titel: 'x' }) === l;
    document.querySelectorAll('.sc-sd-hg .sc-sd-knopf')[1].click();
    l.fertig('2 neu blockiert', 'Fertig: 10 gesehen.');
    const nachher = { knoepfe: k(), stat: document.querySelector('.sc-sd-hg [data-r="stat"]').textContent, aktiv: l.aktiv() };
    document.querySelector('.sc-sd-hg .sc-sd-knopf').click();
    return { vorher, versteckt, wieder, abgebrochen, nachher, weg: !document.querySelector('.sc-sd-hg'), frei: D.laufVon('xhamster') };
  });
  assert.deepEqual(r.vorher, ['In den Hintergrund', 'Abbrechen']);
  assert.ok(r.versteckt);
  assert.ok(r.wieder, 'Menü zeigt den laufenden Scan wieder');
  assert.equal(r.abgebrochen, 1);
  assert.deepEqual(r.nachher, { knoepfe: ['Schließen'], stat: '2 neu blockiert', aktiv: false });
  assert.ok(r.weg);
  assert.equal(r.frei, null);
});

test('0.15.2: Hintergrundlauf übernimmt die Zusammenfassung der Plattform in „Letzter Lauf“', async () => {
  const r = await page.evaluate(async () => {
    const Sc = window.__SC.Scans;
    Sc.plattform('eronity', { aktiv: () => true, ich: () => null, bedarf: () => ['Blockieren'], async lauf(ctx) { ctx.zusammen = 'Fertig:   5 gesehen,\n 1 Treffer · 1 min.'; } });
    const stat = await Sc.starten('eronity');
    return { stat: !!stat && !stat.fehler, l: Sc.letzter('eronity', null), text: Sc.statText('eronity', null) };
  });
  assert.ok(r.stat);
  assert.equal(r.l.zusammen, 'Fertig: 5 gesehen, 1 Treffer · 1 min.');
  assert.match(r.text, /^Letzter Lauf \(.*\): Fertig: 5 gesehen, 1 Treffer · 1 min\. · 0 neu blockiert/);
});
