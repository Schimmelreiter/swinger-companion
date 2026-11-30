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
    // 0.7.10: warum eine Meldung an Home Assistant (noch) nicht geschickt wurde – für Prüflauf und Menü
    function haGrund(platform, kind, grund) {
      const k = `sc_ha_grund_${platform}_${kind}`;
      const a = gm(k, null);
      if (!a || a.grund !== grund) gs(k, { at: now(), grund });
    }
    // Stand der Meldungen einer Seite: [{ kind, text, art: 'ok'|'warn'|'err' }]
    function haStatus(platform, kinds = ['msg', 'cal']) {
      const de = (t) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const keys = (() => { try { return GM_listValues(); } catch (e) { return []; } })();
      return kinds.map((kind) => {
        // 0.8.0: die Fickliste ist gemeinsam – es zählt der letzte Versuch von irgendeiner Plattform (auch der JOYclub-Teil)
        const fremd = kind === 'fick';
        const kand = keys.filter((k) => k.startsWith(fremd ? 'sc_ha_meld_' : `sc_ha_meld_${platform}_`) && k.endsWith(`_${kind}`)).map((k) => gm(k, null)).filter(Boolean);
        if (fremd) {
          const j = gm('jaf_ha_stat', null);
          if (j && (j.at || j.errAt)) kand.push({ at: j.at, versuch: Math.max(j.at || 0, j.errAt || 0), fehler: j.err, fehlerAt: j.errAt, von: 'JOYclub' });
          const f = gm('sc_ha_fick', null);
          for (const x of kand) if (!x.von && f && f.at === x.at && f.by) x.von = { joyclub: 'JOYclub', poppen: 'poppen.de', xhamster: 'xHamster' }[f.by] || f.by;
        }
        const st = kand.sort((a, b) => (b.versuch || 0) - (a.versuch || 0))[0];
        const g = gm(`sc_ha_grund_${platform}_${kind}`, null);
        if (st && st.von && st.at && !(st.fehler && (st.fehlerAt || 0) >= (st.at || 0))) return { kind, art: 'ok', text: `zuletzt angenommen ${de(st.at)} (gesendet von ${st.von})` };
        if (!st) return { kind, art: 'warn', text: 'noch nie versucht' + (g ? ` – ${g.grund} (${de(g.at)})` : '') };
        if (st.fehler && (st.fehlerAt || 0) >= (st.at || 0)) return { kind, art: 'err', text: `Fehler: ${st.fehler} (${de(st.fehlerAt || st.versuch)})${st.at ? ` · zuletzt angenommen ${de(st.at)}` : ''}` };
        if (st.at) return { kind, art: 'ok', text: `zuletzt angenommen ${de(st.at)}` + (g && g.at > st.at && g.grund !== 'gesendet' ? ` · seitdem: ${g.grund}` : '') };
        return { kind, art: 'warn', text: `versucht ${de(st.versuch)}, ${st.wartet || 'ohne Antwort'}` };
      });
    }
    // 0.8.0: eine Home-Assistant-Adresse für alle Plattformen (bisher je Modul: sc_ha_url, jaf_ha_url, xh_ha_url)
    const HA_KEYS = ['sc_ha_url', 'jaf_ha_url', 'xh_ha_url'];
    const haUrl = () => { for (const k of HA_KEYS) { const v = gm(k, ''); if (haAdresse(v)) return v; } return ''; };
    function haUrlSet(v) { v = String(v || '').trim(); for (const k of HA_KEYS) gs(k, v); }
    try { const v = haUrl(); if (v && HA_KEYS.some((k) => gm(k, '') !== v)) haUrlSet(v); } catch (e) { /* egal */ }
    // 0.8.0: Fickliste an Home Assistant von jeder Plattform – gemeinsames Format, nur einmal (gemeinsamer Stand sc_ha_fick).
    // Hat der JOYclub-Teil in den letzten 6 Stunden gesendet (mit Bildern), übernimmt er das weiter.
    let fickBusy = false;
    async function haFickliste(platform, account, { force = false } = {}) {
      if (fickBusy || window.top !== window) return null;
      const adr = haUrl();
      if (!haAdresse(adr)) { haGrund(platform, 'fick', 'keine Home-Assistant-Adresse'); return null; }
      if (!account || !(account.uid || account.nick)) { haGrund(platform, 'fick', 'eigenes Konto nicht erkannt'); return null; }
      const joy = gm('jaf_ha_stat', null);
      if (!force && platform !== 'joyclub' && joy && joy.at && now() - joy.at < 6 * 3600000 && !joy.err) { haGrund(platform, 'fick', 'sendet der JOYclub-Teil'); return null; }
      const recs = Object.values(tabelle('fick')).filter((r) => r && !r.deleted && r.id);
      const sig = String(recs.length) + '|' + recs.reduce((m, r) => Math.max(m, r.updatedAt || 0), 0);
      const st = gm('sc_ha_fick', null) || {};
      const ack = gm('sc_ha_fick_ack', []) || [];
      if (!force && !ack.length && st.sig === sig && now() - (st.at || 0) < 6 * 3600000) return null;
      const lk = gm('sc_ha_fick_lock', 0) || 0;
      if (now() - lk < 90000) return null;
      gs('sc_ha_fick_lock', now()); fickBusy = true;
      const k = `sc_ha_meld_${platform}_${account.uid || account.nick}_fick`;
      const alt = gm(k, null) || {};
      gs(k, Object.assign({}, alt, { versuch: now() }));
      try {
        const persons = recs.map((r) => { const x = clone(r); delete x.rev; delete x.updatedBy; return x; });
        const r = await haFrage(adr, { platform, account, persons, thumbKeys: {}, thumbs: {}, ack, dropPics: [] });
        if (!r || !r.ok) throw new Error((r && r.error) || 'keine Bestätigung');
        if (ack.length) gs('sc_ha_fick_ack', (gm('sc_ha_fick_ack', []) || []).filter((a) => !ack.some((b) => b.id === a.id && b.rev === a.rev)));
        // Änderungen aus Home Assistant (Status, eigener Name, Anmerkung, Treffen) in die gemeinsame Fickliste
        const acks = gm('sc_ha_fick_ack', []) || [];
        for (const c of r.changes || []) {
          const cur = clone(tabelle('fick')[String(c.id)]);
          if (cur && !cur.deleted) {
            let ch = false;
            if ('status' in c && (cur.status || null) !== (c.status || null)) { cur.status = c.status || null; cur.statusAt = c.statusAt || now(); ch = true; }
            if ('alias' in c && (cur.alias || '') !== String(c.alias || '')) { cur.alias = String(c.alias || '').slice(0, 60); cur.aliasAt = c.aliasAt || now(); ch = true; }
            if ('notes' in c && (cur.notes || '') !== String(c.notes || '')) { cur.notes = String(c.notes || '').slice(0, 8000); cur.notesAt = c.notesAt || now(); cur.notesBy = { pf: 'ha', acc: 'Home Assistant' }; ch = true; }
            for (const m of c.meets || []) if (!(cur.meets || []).some((y) => y.id === m.id)) { (cur.meets = cur.meets || []).push(clone(m)); ch = true; }
            if (ch) await op('put', { s: 'fick', v: cur, expect: cur.rev, by: { pf: platform, ver: VER } });
          }
          if (!acks.some((a) => a.id === c.id && a.rev >= c.rev)) acks.push({ id: c.id, rev: c.rev });
        }
        gs('sc_ha_fick_ack', acks);
        gs('sc_ha_fick', { sig, at: now(), by: platform });
        gs(k, { sig, at: now(), versuch: now(), antwort: { count: r.count } });
        haGrund(platform, 'fick', 'gesendet');
        return r;
      } catch (e) {
        gs(k, Object.assign({}, alt, { versuch: now(), fehler: String(e && e.message || e), fehlerAt: now() }));
        return null;
      } finally { fickBusy = false; gs('sc_ha_fick_lock', 0); }
    }
    async function haMelden(adresse, platform, account, kind, inhalt, { min = 60000, max = 6 * 3600000 } = {}) {
      if (!haAdresse(adresse)) { haGrund(platform, kind, 'keine Home-Assistant-Adresse'); return null; }
      if (!account || !(account.uid || account.nick)) { haGrund(platform, kind, 'eigenes Konto nicht erkannt'); return null; }
      haGrund(platform, kind, 'gesendet');
      const k = `sc_ha_meld_${platform}_${account.uid || account.nick}_${kind}`;
      const sig = JSON.stringify(inhalt);
      const alt = gm(k, null) || {};
      const t = now();
      if (alt.sig === sig && t - (alt.at || 0) < max) return null;
      if (t - (alt.versuch || 0) < min) return null;
      gs(k, Object.assign({}, alt, { versuch: t }));
      try {
        let r = await haFrage(adresse, Object.assign({ kind, platform, account }, inhalt));
        if (r && r.retry) {
          gs(k, Object.assign({}, alt, { versuch: t, wartet: 'Konto wird in Home Assistant angelegt' }));
          await sleep(60000); r = await haFrage(adresse, Object.assign({ kind, platform, account }, inhalt));
        }
        if (r && r.ok) gs(k, { sig, at: now(), versuch: t, antwort: r });
        else gs(k, Object.assign({}, alt, { versuch: t, fehler: (r && r.error) || 'keine Bestätigung', fehlerAt: now() }));
        return r;
      } catch (e) {
        gs(k, Object.assign({}, alt, { versuch: t, fehler: String(e && e.message || e), fehlerAt: now() }));
        console.warn(`[Swinger Companion] ${platform} ${kind} an Home Assistant`, e);
        return null;
      }
    }

    // ---------- Namenslink einer Person der Fickliste (0.7.8) ----------
    // Gibt es ein (nicht gelöschtes) Profil auf der Seite, auf der man die Fickliste gerade ansieht, führt der Name dorthin;
    // sonst zum ersten verfügbaren in der Reihenfolge JOYclub, poppen.de, eroNity, xHamster, danach zu jedem anderen.
    const LINK_VORRANG = ['joyclub', 'poppen', 'eronity', 'xhamster'];
    function namensLink(profile, aktiv) {
      const ok = (profile || []).filter((x) => x && x.url && !x.dead && !x.deleted && !x.gone);
      const auf = (pf) => ok.find((x) => x.pf === pf);
      return ((aktiv && auf(aktiv)) || LINK_VORRANG.map(auf).find(Boolean) || ok[0] || {}).url || '';
    }
    // Plattform des nach Vorrang ersten lebenden Profils (0.7.9), z. B. für das Vorschaubild
    function vorrangPf(profile) {
      const pfs = new Set((profile || []).filter((x) => x && x.pf && !x.dead && !x.deleted && !x.gone).map((x) => x.pf));
      return LINK_VORRANG.find((pf) => pfs.has(pf)) || [...pfs][0] || '';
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
    return { W, VER, TAB_ID, now, sleep, gm, gs, haUrl, haUrlSet, haFickliste, SH, STORES, VERSIONED, dbKey, verKey, tabelle, beiAenderung, seite, starten, haAdresse, haFrage, haMelden, haGrund, haStatus, namensLink, vorrangPf };
  })();
