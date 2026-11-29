  // =====================================================================
  // Kern: gemeinsam für alle Seiten
  // =====================================================================
  // Alle Seitenmodule laufen in EINEM Tampermonkey-Skript und teilen damit einen Speicher. Die gemeinsamen
  // Ablagen (Fickliste, Textvorlagen, eigene Konten, Archiv, meta) liegen im Skript-Speicher unter sc_db_<Ablage>,
  // je Ablage eine Tabelle { Schlüssel: Eintrag }. Die Schnittstelle SC.SH.call(op, args) ist dieselbe wie beim
  // früheren Briefkasten (get/all/put/del/count, Versionszähler „rev“ und „expect“ gegen gleichzeitiges Schreiben),
  // damit die Seitenmodule unverändert bleiben.
  const SC = (() => {
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const VER = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '';
    const now = () => Date.now();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const gm = (k, d) => { try { const v = GM_getValue(k, d); return v === undefined ? d : v; } catch (e) { return d; } };
    const gs = (k, v) => { try { GM_setValue(k, v); } catch (e) { /* voll? */ } };
    const TAB_ID = (() => {
      let t = '';
      try { t = sessionStorage.getItem('sc_tab_id') || ''; if (!t) { t = now().toString(36) + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('sc_tab_id', t); } } catch (e) { t = now().toString(36) + Math.random().toString(36).slice(2, 8); }
      return t;
    })();

    // ---------- gemeinsame Ablagen ----------
    const SCHEMA = 1;
    const STORES = { meta: { keyPath: 'k' }, fick: { keyPath: 'id' }, tpl: { keyPath: 'id' }, ich: { keyPath: 'id' }, arch: { keyPath: 'id', autoIncrement: true } };
    const VERSIONED = new Set(['fick', 'tpl']);
    const dbKey = (s) => 'sc_db_' + s;
    const verKey = (s) => 'sc_dbv_' + s;
    const tabelle = (s) => Object.assign({}, gm(dbKey(s), {}) || {});
    function speichern(s, t) { gs(dbKey(s), t); gs(verKey(s), now() + Math.random()); }
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    async function op(o, a) {
      const store = a && a.s;
      if (!STORES[store]) throw new Error('unbekannte Ablage ' + store);
      const kp = STORES[store].keyPath;
      if (o === 'get') return clone(tabelle(store)[String(a.k)]) || undefined;
      if (o === 'all') return Object.values(tabelle(store)).map(clone);
      if (o === 'count') return Object.keys(tabelle(store)).length;
      if (o === 'byIndex') return Object.values(tabelle(store)).filter((v) => v && v[a.i] === a.k).map(clone);
      if (o === 'clear') { speichern(store, {}); return { ok: true }; }
      if (o === 'putMany') {
        // Umzug/Wiederherstellung: neuere Stände gewinnen (updatedAt), der Versionszähler wird fortgeschrieben
        const t = tabelle(store); let n = 0;
        for (const v of a.list || []) {
          const key = v && v[kp];
          if (key === undefined || key === null) continue;
          if (!VERSIONED.has(store)) { t[String(key)] = clone(v); n++; continue; }
          const cur = t[String(key)];
          if (cur && (cur.updatedAt || 0) >= (v.updatedAt || v.updated || 0)) continue;
          t[String(key)] = Object.assign(clone(v), { rev: ((cur && cur.rev) || 0) + 1, updatedAt: v.updatedAt || v.updated || now() });
          n++;
        }
        if (n) speichern(store, t);
        return { ok: true, n };
      }
      if (o !== 'put' && o !== 'del') throw new Error('unbekannter Aufruf ' + o);
      const t = tabelle(store);
      let key = o === 'del' ? a.k : a.v && a.v[kp];
      if ((key === undefined || key === null) && STORES[store].autoIncrement && o === 'put') {
        key = (gm('sc_db_seq_' + store, 0) || 0) + 1;
        gs('sc_db_seq_' + store, key);
        const v = Object.assign({}, a.v, { [kp]: key });
        t[String(key)] = v; speichern(store, t);
        return { ok: true, id: key };
      }
      const cur = t[String(key)];
      if (VERSIONED.has(store)) {
        const curRev = (cur && cur.rev) || 0;
        if ('expect' in a && a.expect !== null && a.expect !== undefined && a.expect !== curRev) return { conflict: clone(cur) };
        if ('expect' in a && a.expect === null && cur && !cur.deleted) return { conflict: clone(cur) };
        const v = o === 'del' ? Object.assign({}, cur || { [kp]: key }, { deleted: true }) : Object.assign({}, a.v);
        if (o !== 'del') delete v.deleted;
        v.rev = curRev + 1; v.updatedAt = now(); v.updatedBy = a.by || { pf: 'swinger-companion', ver: VER };
        t[String(key)] = v; speichern(store, t);
        return { ok: true, rev: v.rev, v: clone(v) };
      }
      if (o === 'del') delete t[String(key)]; else t[String(key)] = clone(a.v);
      speichern(store, t);
      return { ok: true };
    }
    if (!gm(dbKey('meta'), null) || !(gm(dbKey('meta'), {})['schema'])) {
      const t = tabelle('meta'); t.schema = { k: 'schema', schema: SCHEMA }; gs(dbKey('meta'), t);
    }
    const SH = { call: (o, a) => op(o, a), alive: () => true };
    // Änderung einer Ablage (auch aus anderen Tabs): fn(remote)
    function beiAenderung(store, fn) { try { GM_addValueChangeListener(verKey(store), (k, alt, neu, remote) => fn(remote)); } catch (e) { /* egal */ } }

    // ---------- kurze Hinweise unten rechts (unabhängig von den Seitenmodulen) ----------
    function hinweis(text, ms = 12000) {
      const zeigen = () => {
        if (!document.body) return;
        const d = document.createElement('div');
        d.className = 'sc-hinweis';
        d.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:12px 14px;border-radius:10px;'
          + 'background:#1f2933;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.4);cursor:pointer;white-space:pre-line';
        d.textContent = text;
        d.title = 'Klick schließt den Hinweis';
        d.addEventListener('click', () => d.remove());
        document.body.appendChild(d);
        if (ms) setTimeout(() => d.remove(), ms);
      };
      if (document.body) zeigen(); else document.addEventListener('DOMContentLoaded', zeigen, { once: true });
    }

    // ---------- Umzug aus den alten Einzelskripten ----------
    // Ein altes Einzelskript legt seine Einstellungen (eigener Tampermonkey-Speicher) als meta „umzug_<Seite>“ in den
    // Briefkasten; die Brücke bringt sie in die gemeinsamen Ablagen. Beim ersten Start des Moduls werden sie übernommen.
    // quelle(meta) liefert die Einstellungen als { Schlüssel: Wert } oder null (Standard: meta „umzug_<Seite>“.data)
    function umzug(name, titel, quelle) {
      if (gm('sc_umzug_' + name, 0)) return;
      const uebernehmen = () => {
        if (gm('sc_umzug_' + name, 0)) return true;
        const meta = tabelle('meta');
        const e = meta['umzug_' + name];
        const q = quelle ? quelle(meta) : e && e.data;
        if (!q || typeof q !== 'object') return false;
        const data = q.data && q.aufraeumen ? q.data : q;
        let n = 0;
        for (const [k, v] of Object.entries(data)) { if (/^sc_/.test(k)) continue; gs(k, v); n++; }
        gs('sc_umzug_' + name, now());
        // große Umzugs-Pakete leeren (der neuere, leere Stand gelangt über die Brücke auch in den Briefkasten)
        if (q.aufraeumen) { const t = tabelle('meta'); for (const k of q.aufraeumen) t[k] = { k, leer: true, at: now() }; speichern('meta', t); }
        console.info(`[Swinger Companion] ${titel}: ${n} Einstellungen aus dem alten Skript übernommen`);
        gs('sc_umzug_info_' + name, { at: now(), n });
        hinweis(`Swinger Companion: Umzug ${titel} fertig – ${n} Werte aus dem alten ${titel}-Skript übernommen. Das alte Skript kann jetzt in Tampermonkey deaktiviert werden.`, 20000);
        return true;
      };
      if (!uebernehmen()) beiAenderung('meta', () => { if (uebernehmen()) setTimeout(() => location.reload(), 500); });
    }

    // ---------- Meldungen an Home Assistant (0.7.5: Termine „cal“ und Nachrichten „msg“ je Konto) ----------
    // adresse: „https://…/api/webhook/<id>#<Schlüssel>“ aus dem jeweiligen Modul. Gesendet wird nur bei Änderungen
    // (je Seite, Konto und Art), höchstens alle „min“ ms, sonst spätestens nach „max“ ms zur Bestätigung.
    // Antwortet Home Assistant mit „retry“ (das Konto wurde gerade erst angelegt), einmal nach einer Minute erneut.
    const haAdresse = (v) => { const m = /^(https?:\/\/[^#\s]+\/api\/webhook\/[A-Za-z0-9_-]+)#([A-Za-z0-9_-]{43})$/.exec(String(v || '').trim()); return m ? { url: m[1], key: m[2] } : null; };
    const b64 = (u8) => { let x = ''; const v = new Uint8Array(u8); for (let i = 0; i < v.length; i += 0x8000) x += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000)); return btoa(x); };
    const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    const b64url = (t) => unb64(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4));
    function haPost(url, body) {
      return new Promise((resolve, reject) => GM_xmlhttpRequest({ method: 'POST', url, headers: { 'Content-Type': 'application/json' }, data: JSON.stringify(body), timeout: 60000,
        onload: resolve, onerror: () => reject(new Error('Home Assistant nicht erreichbar')), ontimeout: () => reject(new Error('Zeitüberschreitung')) }));
    }
    async function haFrage(adresse, obj) {
      const a = haAdresse(adresse);
      if (!a) throw new Error('Home-Assistant-Adresse fehlt');
      const key = await crypto.subtle.importKey('raw', b64url(a.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(Object.assign({ format: 'swinger-companion', v: 1, script: VER }, obj))));
      const res = await haPost(a.url, { v: 1, iv: b64(iv), data: b64(ct) });
      if (res.status === 403) throw new Error('Schlüssel passt nicht – Adresse in Home Assistant neu kopieren');
      if (res.status === 404) throw new Error('Adresse unbekannt – Integration in Home Assistant eingerichtet?');
      if (res.status < 200 || res.status >= 300) throw new Error('Home Assistant antwortet mit ' + res.status);
      const env = JSON.parse(res.responseText || '{}');
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data))));
    }
    async function haMelden(adresse, platform, account, kind, inhalt, { min = 60000, max = 6 * 3600000 } = {}) {
      if (!haAdresse(adresse) || !account || !(account.uid || account.nick)) return null;
      const k = `sc_ha_meld_${platform}_${account.uid || account.nick}_${kind}`;
      const sig = JSON.stringify(inhalt);
      const alt = gm(k, null) || {};
      const t = now();
      if (alt.sig === sig && t - (alt.at || 0) < max) return null;
      if (t - (alt.versuch || 0) < min) return null;
      gs(k, Object.assign({}, alt, { versuch: t }));
      try {
        let r = await haFrage(adresse, Object.assign({ kind, platform, account }, inhalt));
        if (r && r.retry) { await sleep(60000); r = await haFrage(adresse, Object.assign({ kind, platform, account }, inhalt)); }
        if (r && r.ok) gs(k, { sig, at: now(), versuch: t, antwort: r });
        else gs(k, Object.assign({}, alt, { versuch: t, fehler: 'keine Bestätigung', fehlerAt: now() }));
        return r;
      } catch (e) {
        gs(k, Object.assign({}, alt, { versuch: t, fehler: String(e && e.message || e), fehlerAt: now() }));
        console.warn(`[Swinger Companion] ${platform} ${kind} an Home Assistant`, e);
        return null;
      }
    }

    // ---------- Gemeinsames Gedächtnis in Home Assistant (0.7.6) ----------
    // Die gemeinsamen Ablagen (Fickliste, Textvorlagen, eigene Konten, Einstellungen) gleichen sich über Home Assistant
    // zwischen allen Browsern und Rechnern ab. Gesendet wird nur, was sich seit dem letzten Abgleich geändert hat; je
    // Eintrag gewinnt der neuere Stand. Lokal bleibt alles erhalten (ohne Home Assistant läuft alles wie bisher).
    const MEM_ABLAGEN = ['fick', 'tpl', 'ich', 'meta'];
    const MEM_PAKET = 1200000;
    const memZeit = (s, v) => (VERSIONED.has(s) ? (v && v.updatedAt) || 0 : (v && (v.at || v.updatedAt)) || 1);
    const memAus = (s, id, v) => !v || (s === 'meta' && (/^umzug_/.test(id) || id === 'schema' || v.leer));
    const memAdresse = () => ['sc_ha_url', 'jaf_ha_url', 'xh_ha_url'].map((k) => gm(k, '')).find((v) => haAdresse(v)) || '';
    let memLaeuft = false;
    async function gedaechtnis() {
      const adr = memAdresse();
      if (!adr || memLaeuft || window.top !== window) return;
      if (now() - (gm('sc_mem_lock', 0) || 0) < 90000) return;   // ein anderer Tab gleicht gerade ab
      memLaeuft = true; gs('sc_mem_lock', now());
      const st = Object.assign({ seq: 0, sent: {} }, gm('sc_mem', null) || {});
      let gesendet = 0, empfangen = 0;
      try {
        for (let runde = 0; runde < 40; runde++) {
          const changes = []; let groesse = 0;
          for (const s of MEM_ABLAGEN) {
            const sent = st.sent[s] || {};
            for (const [id, v] of Object.entries(tabelle(s))) {
              if (memAus(s, id, v)) continue;
              const t = memZeit(s, v);
              if (sent[id] === t) continue;
              const n = JSON.stringify(v).length;
              if (changes.length && groesse + n > MEM_PAKET) break;
              changes.push({ s, id, t, data: v }); groesse += n;
            }
            if (groesse > MEM_PAKET) break;
          }
          const r = await haFrage(adr, { kind: 'mem', platform: location.hostname, since: st.seq, changes });
          if (!r || !r.ok) throw new Error('keine Bestätigung');
          for (const c of changes) (st.sent[c.s] = st.sent[c.s] || {})[c.id] = c.t;
          gesendet += changes.length;
          const neu = {};
          for (const it of r.items || []) (neu[it.s] = neu[it.s] || []).push(it);
          for (const [s, liste] of Object.entries(neu)) {
            if (!STORES[s]) continue;
            const t = tabelle(s); let geaendert = false;
            const sent = (st.sent[s] = st.sent[s] || {});
            for (const it of liste) {
              const cur = t[it.id];
              if (!cur || memZeit(s, cur) < it.t) {
                const v = clone(it.data);
                if (VERSIONED.has(s)) v.rev = Math.max((cur && cur.rev) || 0, v.rev || 0) + 1;
                t[it.id] = v; geaendert = true; empfangen++;
                sent[it.id] = it.t;
              }
            }
            if (geaendert) speichern(s, t);
          }
          st.seq = r.seq || st.seq;
          gs('sc_mem', st); gs('sc_mem_lock', now());
          if (!r.more && !changes.length) break;
        }
        gs('sc_mem_stat', { at: now(), gesendet, empfangen, seq: st.seq });
      } catch (e) {
        gs('sc_mem_stat', Object.assign({}, gm('sc_mem_stat', {}) || {}, { fehler: String(e && e.message || e), fehlerAt: now() }));
      } finally { memLaeuft = false; gs('sc_mem_lock', 0); }
    }
    function gedaechtnisStarten() {
      if (window.top !== window || location.hostname === BRUECKE.BK_HOST) return;
      let tm = 0;
      const bald = () => { clearTimeout(tm); tm = setTimeout(() => gedaechtnis().catch(() => {}), 20000); };
      setTimeout(() => gedaechtnis().catch(() => {}), 30000);
      setInterval(() => gedaechtnis().catch(() => {}), 3 * 60000);
      for (const s of MEM_ABLAGEN) beiAenderung(s, (remote) => { if (!remote && !memLaeuft) bald(); });
    }

    // ---------- Seitenmodule ----------
    const seiten = [];
    function seite(name, titel, passt, start, umzugQuelle) { seiten.push({ name, titel, passt, start, umzugQuelle }); }
    const aus = () => gm('sc_seiten_aus', {}) || {};
    function starten() {
      for (const s of seiten) {
        if (!s.passt(location.hostname)) continue;
        const istAus = !!aus()[s.name];
        if (window.top === window) try {
          GM_registerMenuCommand(`Swinger Companion: ${s.titel} ${istAus ? 'einschalten' : 'ausschalten'}`, () => {
            const a = aus(); if (istAus) delete a[s.name]; else a[s.name] = true; gs('sc_seiten_aus', a); location.reload();
          });
        } catch (e) { /* egal */ }
        if (window.top === window) try {
          GM_registerMenuCommand(`Swinger Companion: Umzug-Status ${s.titel}`, () => {
            const i = gm('sc_umzug_info_' + s.name, null), t = gm('sc_umzug_' + s.name, 0);
            // 0.7.4: was im gemeinsamen Speicher angekommen ist (Umzugs-Pakete, Kopien der alten Skripte, letzter Briefkasten-Abgleich)
            const meta = tabelle('meta');
            const zeit = (x) => (x ? new Date(x).toLocaleString('de-DE') : '–');
            const pakete = Object.values(meta).filter((v) => v && (String(v.k).startsWith('umzug_' + s.name) || v.k === s.name + '_gm' || v.k === 'poppen_gm' && s.name === 'poppen'))
              .sort((x, y) => String(x.k).localeCompare(String(y.k), 'de', { numeric: true }))
              .map((v) => `${v.k}: ${v.leer ? 'geleert' : (v.n ? v.n + ' Pakete' : Math.round(JSON.stringify(v.data || {}).length / 1024) + ' kB')}, ${zeit(v.at)}`);
            const bk = `Briefkasten zuletzt abgeglichen: ${zeit(gm('sc_bk_at_' + location.hostname, 0))}`;
            hinweis((t ? `Umzug ${s.titel}: fertig am ${zeit(t)}${i ? ` (${i.n} Werte übernommen)` : ''}.`
              : `Umzug ${s.titel}: wartet auf die Daten des alten ${s.titel}-Skripts. Das alte Skript muss dafür aktuell sein und einmal auf dieser Seite laufen; danach diese Seite neu laden.`)
              + `\n\n${bk}\n${pakete.length ? pakete.join('\n') : 'Keine Umzugsdaten im gemeinsamen Speicher.'}`, 0);
          });
        } catch (e) { /* egal */ }
        if (istAus) continue;
        // Kennzeichen für die alten Einzelskripte: nur, wenn ein Modul diese Seite wirklich übernimmt (0.7.3)
        try { document.documentElement.setAttribute('data-swinger-companion', VER || '1'); } catch (e) { /* egal */ }
        if (window.top === window) umzug(s.name, s.titel, s.umzugQuelle);
        try { s.start(); } catch (e) { console.error(`[Swinger Companion] ${s.titel}`, e); }
      }
    }
    return { W, VER, TAB_ID, now, sleep, gm, gs, SH, STORES, VERSIONED, dbKey, verKey, tabelle, beiAenderung, seite, starten, haAdresse, haFrage, haMelden, gedaechtnis, gedaechtnisStarten };
  })();
