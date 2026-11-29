  // =====================================================================
  // Übergang: Abgleich mit dem alten Briefkasten (solange noch alte Einzelskripte laufen)
  // =====================================================================
  // Die alten Skripte tauschen Fickliste, Textvorlagen, eigene Konten und meta über eine IndexedDB auf
  // schimmelreiter.github.io aus (docs/FORMAT.md). Chrome trennt diesen Speicher nach der besuchten Seite, darum bettet
  // der Kern den Briefkasten auf jeder Seite unsichtbar ein; der Rahmen gleicht die IndexedDB seiner Seite mit den
  // gemeinsamen Ablagen dieses Skripts ab, je Eintrag gewinnt der neuere Stand. Fällt weg, sobald alle Seiten Module sind.
  const BRUECKE = (() => {
    const { now, gm, gs, STORES, VERSIONED, tabelle, dbKey, verKey } = SC;
    const BK_URL = 'https://schimmelreiter.github.io/briefkasten.html';
    const BK_HOST = 'schimmelreiter.github.io';
    const DB = 'opa-gemeinsam';
    const IDB_STORES = { meta: { keyPath: 'k' }, fick: { keyPath: 'id' }, tpl: { keyPath: 'id' }, ich: { keyPath: 'id' }, arch: { keyPath: 'id', autoIncrement: true, index: 'uid' } };
    const ABGLEICH = ['fick', 'tpl', 'ich', 'meta'];
    const stable = (v) => (v === null || typeof v !== 'object') ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
      : '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    const bare = (v) => { if (!v || typeof v !== 'object') return v; const o = Object.assign({}, v); delete o.rev; return o; };
    const gleich = (a, b) => stable(bare(a)) === stable(bare(b));
    const tOf = (v) => Number((v && (v.updatedAt || v.at || v.updated || v.statusAt)) || 0);
    // Gewinner zweier Stände (a = Briefkasten, b = Skript); bei gleicher Zeit fest nach Inhalt
    function waehle(store, a, b) {
      if (!a) return b; if (!b) return a;
      if (store === 'meta' && a.k === 'schema') return Number(b.schema || 0) > Number(a.schema || 0) ? b : a;
      const ta = tOf(a), tb = tOf(b);
      if (ta !== tb) return tb > ta ? b : a;
      return stable(bare(b)) > stable(bare(a)) ? b : a;
    }
    // reiner Abgleich zweier Tabellen: was in den Briefkasten muss, und die neue Skript-Tabelle
    function vergleiche(store, idb, mein) {
      const kp = STORES[store].keyPath;
      const nachIdb = [], neu = Object.assign({}, mein);
      let geaendert = false;
      const box = new Map(idb.map((v) => [String(v[kp]), v]));
      for (const key of new Set([...box.keys(), ...Object.keys(mein)])) {
        const a = box.get(key), b = mein[key];
        if (a && b && gleich(a, b)) continue;
        if (waehle(store, a, b) === a) {
          const v = Object.assign({}, a);
          if (VERSIONED.has(store)) v.rev = ((b && b.rev) || 0) + 1; else delete v.rev;
          neu[key] = v; geaendert = true;
        } else nachIdb.push(b);
      }
      return { nachIdb, neu, geaendert };
    }
    function rahmen() {
      let dbp = null;
      const sdb = () => dbp || (dbp = new Promise((resolve, reject) => {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => {
          const d = rq.result;
          for (const [n, def] of Object.entries(IDB_STORES)) {
            if (d.objectStoreNames.contains(n)) continue;
            const st = d.createObjectStore(n, { keyPath: def.keyPath, autoIncrement: !!def.autoIncrement });
            if (def.index) st.createIndex(def.index, def.index, { unique: false });
          }
        };
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => { dbp = null; reject(rq.error); };
      }));
      const rp = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
      let bc = null;
      try { bc = new BroadcastChannel(DB); bc.onmessage = () => bald(); } catch (e) { /* egal */ }
      function schreiben(d, store, liste) {
        const kp = IDB_STORES[store].keyPath;
        return new Promise((res, rej) => {
          const t = d.transaction(store, 'readwrite'); const st = t.objectStore(store); let n = 0;
          for (const v of liste) {
            const g = st.get(v[kp]);
            g.onsuccess = () => {
              const cur = g.result;
              if (cur && (gleich(cur, v) || waehle(store, cur, v) === cur)) return;
              const w = Object.assign({}, v);
              if (VERSIONED.has(store)) w.rev = ((cur && cur.rev) || 0) + 1;
              st.put(w); n++;
            };
          }
          t.oncomplete = () => res(n); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
        });
      }
      let busy = false, again = false, timer = 0;
      async function abgleichen() {
        if (busy) { again = true; return; }
        busy = true;
        try {
          do {
            again = false;
            const d = await sdb();
            for (const store of ABGLEICH) {
              const idb = await rp(d.transaction(store).objectStore(store).getAll());
              const { nachIdb, neu, geaendert } = vergleiche(store, idb, tabelle(store));
              if (geaendert) { gs(dbKey(store), neu); gs(verKey(store), now() + Math.random()); }
              const n = nachIdb.length ? await schreiben(d, store, nachIdb) : 0;
              if (n && bc && store !== 'meta') { try { bc.postMessage({ store, at: now(), by: 'swinger-companion' }); } catch (e) { /* egal */ } }
            }
          } while (again);
          gs('sc_bk_at_' + (/[#&]host=([^&]*)/.exec(location.hash || '') || [])[1], now());
        } catch (e) { console.warn('[Swinger Companion] Briefkasten-Abgleich', e); } finally { busy = false; }
      }
      function bald() { clearTimeout(timer); timer = setTimeout(abgleichen, 400); }
      for (const store of ABGLEICH) { try { GM_addValueChangeListener(verKey(store), (k, o, v, remote) => { if (remote) bald(); }); } catch (e) { /* egal */ } }
      setTimeout(abgleichen, 300);
      setInterval(abgleichen, 60000);
    }
    function einbetten() {
      if (window.top !== window || !gm('sc_bruecke', true) || !/(^|\.)(xhamster\.com|poppen\.de|joyclub\.de)$/.test(location.hostname)) return;
      const put = () => {
        if (document.getElementById('sc-briefkasten') || !document.documentElement) return;
        const f = document.createElement('iframe');
        f.id = 'sc-briefkasten';
        f.src = `${BK_URL}#host=${location.hostname}&sc=1`;
        f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
        f.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px;top:-9999px;visibility:hidden';
        document.documentElement.appendChild(f);
      };
      const los = () => setTimeout(put, 500 + Math.floor(Math.random() * 1500));
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', los, { once: true }); else los();
    }
    // im Briefkasten-Rahmen: nur abgleichen, sonst nichts
    const imRahmen = () => location.hostname === BK_HOST && window.top !== window && /\/briefkasten\.html$/.test(location.pathname) && /[#&]sc=1/.test(location.hash || '');
    return { rahmen, einbetten, imRahmen, vergleiche, waehle, BK_HOST };
  })();
