// Swinger Companion – Anzeige-Modus für Screenshots im eingebauten Browser (nur lesen).
// Lädt eine feste Fassung des Skripts von jsDelivr und startet sie mit:
//  - Sperre: jede Anfrage außer GET wird verworfen (fetch, XHR, sendBeacon); GET mit Aktionswörtern ebenso
//  - GM-Speicher nur im Arbeitsspeicher, kein GM_xmlhttpRequest (keine Verbindung zu Home Assistant)
//  - keine Massen-Scans, keine Kontobindung
// Aufruf: Inhalt mit COMMIT ersetzt per javascript_tool in die Seite geben.
(async (COMMIT) => {
  if (window.__scAnzeige) return 'schon aktiv';
  window.__scAnzeige = { gesperrt: [] };
  const AKTION = /block|ignor|delete|remove|send|friend_yes|friend_no|accept|decline|unblock|job=|report|vote|like|follow/i;
  const sperre = (m, u) => { window.__scAnzeige.gesperrt.push(m + ' ' + String(u).slice(0, 80)); };
  // GraphQL-Abfragen (JOYclub liest per POST) sind erlaubt, Mutationen nicht
  const lesend = (u, b) => /\/graph\/?($|\?)/.test(String(u)) && typeof b === 'string' && !/\bmutation\b/i.test(b);
  const of = window.fetch.bind(window);
  window.fetch = function (i, o) {
    const u = typeof i === 'string' ? i : (i && i.url) || String(i);
    const m = ((o && o.method) || (i && i.method) || 'GET').toUpperCase();
    if (m === 'POST' && lesend(u, o && o.body)) return of(i, o);
    if (m !== 'GET' || AKTION.test(new URL(u, location.href).pathname + new URL(u, location.href).search)) { sperre(m, u); return Promise.resolve(new Response('{"code":-1,"msg":"Anzeige-Modus"}', { status: 403, headers: { 'Content-Type': 'application/json' } })); }
    return of(i, o);
  };
  const XO = XMLHttpRequest.prototype, xo = XO.open, xs = XO.send;
  XO.open = function (m, u) { this.__scA = { m: String(m).toUpperCase(), u: String(u) }; return xo.apply(this, arguments); };
  XO.send = function (b) { const a = this.__scA; if (a && !(a.m === 'POST' && lesend(a.u, b)) && (a.m !== 'GET' || AKTION.test(a.u))) { sperre(a.m, a.u); try { this.abort(); } catch (e) { /* egal */ } return; } return xs.apply(this, arguments); };
  if (navigator.sendBeacon) navigator.sendBeacon = (u) => { sperre('BEACON', u); return true; };
  const speicher = new Map();
  Object.assign(window, {
    __scHost: { name: 'Anzeige', massenScans: false, kontobindung: false },
    unsafeWindow: window,
    GM_info: { script: { version: 'anzeige' } },
    GM_getValue: (k, d) => (speicher.has(k) ? JSON.parse(speicher.get(k)) : d),
    GM_setValue: (k, v) => { speicher.set(k, JSON.stringify(v)); },
    GM_deleteValue: (k) => { speicher.delete(k); },
    GM_listValues: () => [...speicher.keys()],
    GM_addValueChangeListener: () => 0, GM_removeValueChangeListener: () => {},
    GM_xmlhttpRequest: (d) => { sperre('GM ' + (d.method || 'GET'), d.url); setTimeout(() => d.onerror && d.onerror(new Error('Anzeige-Modus')), 0); },
    GM_addStyle: (css) => { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); return s; },
    GM_registerMenuCommand: () => 0, GM_openInTab: () => null, GM_setClipboard: () => {}, GM_notification: () => {}, GM_download: () => {},
  });
  const r = await of(`https://cdn.jsdelivr.net/gh/Schimmelreiter/swinger-companion@${COMMIT}/userscripts/swinger-companion.user.js`);
  if (!r.ok) return 'Laden fehlgeschlagen ' + r.status;
  const code = await r.text();
  const s = document.createElement('script');
  const n = document.querySelector('script[nonce]');
  if (n) s.nonce = n.nonce || n.getAttribute('nonce');
  s.textContent = code;
  document.documentElement.appendChild(s);
  return 'gestartet ' + COMMIT + ' (' + code.length + ' Zeichen)';
})('COMMIT');
