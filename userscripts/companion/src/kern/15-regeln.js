  // =====================================================================
  // Kern: globale Regeln (0.8.0)
  // =====================================================================
  // Eine Einstellung für alle Plattformen: Gruppen, Altersgrenzen je Quelle, Paare, Bezeichnungen, Warnalter,
  // Moppel-Liebhaber, AWO-Faktor, Automatik, Hauptschalter. Abgelegt wie bisher beim poppen-Teil unter
  // „vaf2_settings“ (nur Abweichungen vom Quelltext: { pfad: { v, src } }), damit bestehende Werte bleiben.
  // JOYclub kann wegen der 1000er-Grenze eigene Grenzen und Blockiereinstellungen haben (Schalter „jaf_own“);
  // Bezeichnungen, Moppel-Liebhaber, „Grenzen altern mit mir“ und AWO-Faktor kommen auch dann von hier.
  SC.Regeln = (() => {
    const K = 'vaf2_settings';
    const SRC_KEYS = ['interaktionen', 'besucher', 'party', 'gruppen', 'suche'];
    const LIM_KEYS = ['global', ...SRC_KEYS];
    const GROUP_KEYS = ['m', 'w', 'p'];
    const AGE_MIN = 18, AGE_MAX = 99, AGE_AUS = 100;   // 99 = offenes Ende, 100 = „aus“ (nie)
    const ages3 = (a, b, c) => Object.fromEntries(LIM_KEYS.map((k) => [k, [a, b, c]]));
    const DEFAULTS = {
      groups: {
        m: { visual: true, ignore: false, ageVisual: false, ageIgnore: false, types: ['m'], src: ages3(29, 48, 50),
          labels: ['Jungspund', 'Jungspunde', 'Mann', 'Männer', 'Opa', 'Opas'] },
        w: { visual: true, ignore: false, ageVisual: false, ageIgnore: false, types: ['w'], src: ages3(29, 48, 50),
          labels: ['junge Frau', 'junge Frauen', 'Frau', 'Frauen', 'Oma', 'Omas'] },
        p: { visual: true, ignore: false, ageVisual: false, ageIgnore: false, types: ['p'], separate: false, coupleMode: 'any',
          src: ages3(29, 48, 50), srcW: ages3(29, 48, 50), srcM: ages3(29, 48, 50),
          sugarDaddy: { on: true, gap: 18 }, sugarMom: { on: true, gap: 18 },
          labels: ['junges Paar', 'junge Paare', 'Paar', 'Paare', 'Geronto-Paar', 'Geronto-Paare'] },
      },
      awo: { quota: { m: [33, 66, 95], w: [95, 95, 95], p: [90, 90, 90] }, weight: [67, 0, 33] },
      moppel: { on: false, bmi: [25, 40, 45], labels: ['Kurvig', 'Kurvige', 'Üppig', 'Üppige', 'XXL', 'XXL'], radius: 100, types: ['m', 'w'] },
      warnYears: 1,
      watch: true,
      on: true,                     // Hauptschalter „Opa-Schutz aktiv“ (alle Plattformen)
      auto: { besucher: true, suche: true, interaktionen: true, party: true },
      expert: { sharedLimits: true, rank: ['interaktionen', 'besucher', 'party', 'gruppen', 'suche', 'sync'], dryRun: false },
    };
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    // tiefes Zusammenführen (Objekte rekursiv, Listen und Werte ersetzen)
    function merge(a, b) {
      const out = clone(a) || {};
      for (const [k, v] of Object.entries(b || {})) {
        out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) ? merge(out[k], v) : clone(v);
      }
      return out;
    }
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    function flatten(o, pre = '', out = {}) {
      for (const [k, v] of Object.entries(o)) {
        const p = pre ? pre + '.' + k : k;
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) flatten(v, p, out); else out[p] = v;
      }
      return out;
    }
    const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
    function setPath(o, p, v) {
      const ks = p.split('.'); let x = o;
      for (let i = 0; i < ks.length - 1; i++) { if (x[ks[i]] == null || typeof x[ks[i]] !== 'object') x[ks[i]] = {}; x = x[ks[i]]; }
      x[ks[ks.length - 1]] = v;
    }
    const clampAge = (x) => Math.max(AGE_MIN, Math.min(AGE_AUS, Number(x) || AGE_MIN));
    // Werte, die ein Modul selbst ablegt, aber nicht global sind (poppen: Whitelist, Gruppen-Scan …), bleiben erhalten:
    // load() liefert sie mit, save() schreibt sie unverändert zurück.
    function load(extraDefaults = {}) {
      const def = merge(DEFAULTS, extraDefaults);
      const stored = SC.gm(K, {}) || {};
      const s = clone(def), flatDef = flatten(def);
      for (const gk of GROUP_KEYS) for (const key of ['src', 'srcW', 'srcM']) {
        const pre = `groups.${gk}.${key}`;
        if (!(pre + '.global' in stored) && stored[pre + '.interaktionen']) stored[pre + '.global'] = Object.assign({}, stored[pre + '.interaktionen']);
      }
      for (const [p, e] of Object.entries(stored)) {
        if (!e || typeof e !== 'object' || !('v' in e)) continue;
        const d = p in flatDef ? flatDef[p] : getPath(def, p);
        // 0.8.0: geänderte Werkswerte (visual/ignore/Sugar) – vorher gespeicherte Abweichungen gelten weiter, unveränderte alte Werkswerte
        // werden zu den neuen; dafür vergleicht load() den gespeicherten src nur, wenn er einem früheren Werkswert entspricht
        if (d !== undefined && !same(d, e.src) && !OLD_SRC_OK(p, e.src)) continue;
        setPath(s, p, clone(e.v));
      }
      return normalize(s);
    }
    // frühere Werkswerte (bis 0.7.x), deren gespeicherte Abweichungen weiter gelten sollen
    const OLD_DEF = {
      'groups.m.visual': true, 'groups.m.ignore': true, 'groups.w.visual': false, 'groups.w.ignore': false, 'groups.p.visual': false, 'groups.p.ignore': false,
      'groups.p.sugarDaddy.on': false, 'groups.p.sugarDaddy.gap': 15, 'groups.p.sugarMom.on': false, 'groups.p.sugarMom.gap': 15,
    };
    const OLD_SRC_OK = (p, src) => p in OLD_DEF && same(OLD_DEF[p], src);
    // 0.8.15: Mann, Frau und Paar gehören fest in ihre eigene Gruppe (frei zuordnen lassen sich nur Trans/Transvestit usw.)
    const FEST = { m: 'm', w: 'w', p: 'p' };
    function normalize(s) {
      for (const gk of GROUP_KEYS) {
        const g = s.groups[gk]; if (!g) continue;
        const t = (Array.isArray(g.types) ? g.types : []).filter((x) => !(x in FEST) || FEST[x] === gk);
        if (gk in FEST && !t.includes(gk)) t.unshift(gk);
        g.types = t;
        for (const key of ['src', 'srcW', 'srcM']) {
          if (!g[key]) continue;
          for (const k of LIM_KEYS) {
            if (!Array.isArray(g[key][k])) g[key][k] = [...(g[key].interaktionen || DEFAULTS.groups[gk].src.interaktionen)];
            g[key][k] = g[key][k].map(clampAge);
          }
        }
      }
      return s;
    }
    function save(s, extraDefaults = {}) {
      const def = merge(DEFAULTS, extraDefaults);
      s = normalize(clone(s));
      const flat = flatten(s), flatDef = flatten(def), out = {};
      const alt = SC.gm(K, {}) || {};
      for (const p of new Set([...Object.keys(flat), ...Object.keys(flatDef)])) {
        const v = p in flat ? flat[p] : getPath(s, p);
        let d = p in flatDef ? flatDef[p] : getPath(def, p);
        // 0.8.15: Werte, deren Werkswert nur ein anderes Modul kennt (poppen: Whitelist, Gruppen-Scan …), behalten ihren
        // gespeicherten Werkswert – sonst würde das andere Modul sie beim Laden als veraltet verwerfen
        if (d === undefined && alt[p] && 'src' in alt[p]) { if (same(v, alt[p].v)) { out[p] = clone(alt[p]); continue; } d = alt[p].src; }
        if (!same(v, d)) out[p] = { v: clone(v), src: clone(d) };
      }
      SC.gs(K, out);
      return s;
    }
    // Teil-Änderung (z. B. aus JOYclub): Pfade setzen, Rest unverändert lassen
    function patch(changes, extraDefaults = {}) {
      const s = load(extraDefaults);
      for (const [p, v] of Object.entries(changes)) setPath(s, p, clone(v));
      return save(s, extraDefaults);
    }
    // Obergrenzen: 99 = offenes Ende (Stufen), „Ignorieren ab“ 100 = aus
    const openTop = (x) => (x >= AGE_MAX ? Infinity : x);
    const ignTop = (x) => (x >= AGE_AUS ? Infinity : x);
    const isOn = () => load().on !== false;
    const setOn = (v) => patch({ on: !!v });
    const onChange = (fn) => { try { GM_addValueChangeListener(K, () => fn(load())); } catch (e) { /* egal */ } };
    // ---------- „Grenzen altern mit mir“ (global, genau einmal je neuem Lebensjahr) ----------
    // Jede Plattform meldet das eigene Alter, sobald sie es kennt; angehoben wird nur bei einem neuen Lebensjahr
    // gegenüber dem zuletzt global gemerkten. Entsperrt wird dadurch niemand (nur aktiv verschobene Grenzen geben frei).
    function shift(s, diff) {
      const out = [];
      for (const gk of GROUP_KEYS) {
        const g = s.groups[gk];
        if (!g || (!g.ageVisual && !g.ageIgnore)) continue;
        for (const key of ['src', 'srcW', 'srcM']) for (const k of LIM_KEYS) {
          const v = g[key] && g[key][k];
          if (!Array.isArray(v)) continue;
          if (g.ageVisual) { v[0] = Math.min(AGE_MAX, v[0] + diff); v[1] = Math.min(AGE_MAX, v[1] + diff); }
          if (g.ageIgnore && v[2] < AGE_AUS) v[2] = Math.min(AGE_MAX, v[2] + diff);
        }
        out.push(gk);
      }
      return out;
    }
    function altern(alter) {
      const a = Number(alter) || 0;
      if (a < 18 || a > 110) return false;
      const last = SC.gm('sc_regeln_alter', 0);
      if (!last || a < last) { SC.gs('sc_regeln_alter', a); return false; }
      if (a === last) return false;
      SC.gs('sc_regeln_alter', a);
      const s = load();
      const g = shift(s, a - last);
      if (!g.length) return false;
      save(s);
      return g;
    }
    // ---------- Umzug auf 0.8.0 (einmalig) ----------
    // Bestehende Installationen behalten ihr Verhalten: wer poppen.de schon benutzt hat, behält die alten Werkswerte
    // (Männer ignorieren an usw.) als eigene Werte; wer JOYclub benutzt hat, bekommt dort „Eigene Einstellungen“ an
    // und die JOYclub-Figur-Stufen als globale Moppel-Werte.
    function umzug080() {
      if (SC.gm('sc_regeln_080', 0)) return false;
      const stored = SC.gm(K, {}) || {};
      const hatPoppen = SC.gm('vaf2_me', null) != null || Object.keys(stored).length > 0;
      const hatJoy = SC.gm('jaf_settings', null) != null || SC.gm('jaf_owner', null) != null;
      const flatDef = flatten(DEFAULTS);
      if (hatPoppen) for (const [p, old] of Object.entries(OLD_DEF)) if (!(p in stored) && !same(old, flatDef[p])) stored[p] = { v: old, src: clone(flatDef[p]) };
      if (SC.gm('vaf2_on', true) === false && !('on' in stored)) stored.on = { v: false, src: true };
      if (hatJoy) {
        const mop = { 'moppel.on': true, 'moppel.labels': ['Mollig', 'Mollige', 'Mastschwein', 'Mastschweine', 'Qualle', 'Quallen'], 'moppel.bmi': [30, 35, 40] };
        for (const [p, v] of Object.entries(mop)) if (!(p in stored)) stored[p] = { v, src: clone(getPath(DEFAULTS, p)) };
        if (SC.gm('jaf_own', null) == null) SC.gs('jaf_own', true);
      }
      SC.gs(K, stored);
      const alt = Math.max(SC.gm('vaf2_my_age_last', 0) || 0, SC.gm('xh_my_age_last', 0) || 0);
      if (alt && !SC.gm('sc_regeln_alter', 0)) SC.gs('sc_regeln_alter', alt);
      SC.gs('sc_regeln_080', Date.now());
      return true;
    }
    try { umzug080(); } catch (e) { console.warn('[Swinger Companion] Umzug Regeln 0.8.0', e); }
    return { K, merge, altern, shift, SRC_KEYS, LIM_KEYS, GROUP_KEYS, AGE_MIN, AGE_MAX, AGE_AUS, DEFAULTS, clone, same, flatten, getPath, setPath, load, save, patch, normalize, openTop, ignTop, isOn, setOn, onChange };
  })();
