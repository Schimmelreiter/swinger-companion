// ==UserScript==
// @name         Swinger Companion – eroNity Redesign
// @namespace    https://github.com/Schimmelreiter/swinger-companion
// @version      0.1.2
// @description  eroNity übersichtlicher: dunkles Design, Inhalt in der Bildschirmmitte, Posteingang mit Profilbild und sichtbaren Aktionen, eigene Elemente ausblenden
// @match        https://www.eronity.com/*
// @match        https://eronity.com/*
// @icon         https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/custom_components/swinger_companion/brand/icon.png
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/eronity/eronity-redesign.user.js
// @downloadURL  https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/eronity/eronity-redesign.user.js
// ==/UserScript==

/*
 * Erst ein eigenes Skript, später ein Modul von Swinger Companion.
 * 1. Dunkles Design und Inhalt mittig (Hauptspalte #leftblock, rechte Spalte #widescreen0 daneben)
 * 2. Posteingang (pn.php): Profilbild neben dem Absender, kompakte Zeilen, Aktionen direkt in der Zeile
 * 3. Ausblenden: Du wählst selbst, was weg soll (Tampermonkey-Menü „Element ausblenden …“); zurückholen über
 *    „Ausgeblendete Elemente“. Gespeichert je Seite (Pfad) oder für alle Seiten.
 */
(function () {
  'use strict';

  const K_HIDE = 'ern_hide';      // [{ sel, page ('' = alle Seiten), label, at }]
  const K_ON = 'ern_design_on';   // Design an/aus
  const gm = (k, d) => { try { const v = GM_getValue(k); return v === undefined ? d : v; } catch (e) { return d; } };
  const gs = (k, v) => { try { GM_setValue(k, v); } catch (e) { /* egal */ } };
  const page = () => location.pathname.replace(/\/+$/, '') || '/';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ------------------------------------------------------------------ 1. Design (so früh wie möglich, ohne Aufblitzen)
  const DESIGN = `
    html, body#thebody { background: #141518 !important; color: #e4e4e7 !important; }
    body#thebody { display: flex !important; justify-content: center !important; align-items: flex-start !important; gap: 16px !important;
      margin: 0 auto !important; padding: 12px 16px !important; max-width: 1500px !important; box-sizing: border-box !important; }
    #leftblock { flex: 1 1 1040px !important; width: auto !important; min-width: 0 !important; max-width: 1040px !important; margin: 0 !important; float: none !important; }
    #widescreen0 { flex: 0 0 300px !important; width: 300px !important; max-width: 300px !important; min-width: 0 !important; overflow: hidden !important; float: none !important; position: static !important; margin: 0 !important; }
    @media (max-width: 1100px) { #widescreen0 { display: none !important; } }
    #thebody div, #thebody td, #thebody th, #thebody table, #thebody form, #thebody nav, #thebody section {
      background-color: transparent !important; border-color: #2e3036 !important; color: inherit; }
    #leftblock .content_site, #widescreen0 { background: #1b1c20 !important; border-radius: 10px !important; }
    #leftblock .content_box { background: #1f2125 !important; border-radius: 10px !important; padding: 10px 14px !important; }
    #thebody .navi_box, #thebody #horizontalnavigation, #thebody .footer_box { background: #1b1c20 !important; }
    #thebody a { color: #8ab4f8 !important; }
    #thebody a:visited { color: #b59cf2 !important; }
    #thebody .grey, #thebody .small, #thebody .showdate { color: #9a9ca3 !important; }
    #thebody h1, #thebody h2, #thebody h3, #thebody h4, #thebody h5, #thebody h6, #thebody .ntitle, #thebody .ol_title { color: #f1f1f3 !important; }
    #thebody input, #thebody select, #thebody textarea { background: #26282d !important; color: #e4e4e7 !important; border: 1px solid #3a3d44 !important; border-radius: 6px !important; }
    #thebody .modalbox, #thebody .jq_sub_content { background: #24262b !important; color: #e4e4e7 !important; border: 1px solid #3a3d44 !important; }
    #thebody .thebutton, #thebody button { background: #2d3036 !important; color: #e4e4e7 !important; border-radius: 6px !important; }
    /* 0.1.2: Banner oben, darunter die Navigation als Leiste, der Inhalt in voller Bannerbreite */
    #leftblock .content_site { display: flex !important; flex-direction: column !important; gap: 10px !important; }
    #leftblock #horizontalnavigation, #leftblock .footer_box, #leftblock .content_box { width: auto !important; float: none !important; margin: 0 !important; }
    #leftblock .content_box { order: 2 !important; }
    #leftblock .footer_box { order: 3 !important; }
    #leftblock #verticalnavigation { order: 1 !important; width: auto !important; float: none !important; margin: 0 !important;
      display: flex !important; flex-wrap: wrap !important; gap: 8px !important; padding: 6px 8px !important; }
    #leftblock #verticalnavigation > .space { display: none !important; }
    #leftblock #navigation { flex: 1 1 100% !important; display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 2px 6px !important; }
    #leftblock #navigation > div:not(.ntitle) { display: none !important; }
    #leftblock #navigation .ntitle { font-size: 12px !important; letter-spacing: .06em !important; opacity: .6 !important; padding: 0 4px 0 10px !important; text-transform: uppercase !important; }
    #leftblock #navigation ul.top-level { display: flex !important; flex-wrap: wrap !important; margin: 0 !important; padding: 0 !important; list-style: none !important; }
    #leftblock #navigation ul.top-level > li { position: relative !important; float: none !important; width: auto !important; margin: 0 !important; list-style: none !important; }
    #thebody #navigation ul.top-level > li > a { display: block !important; padding: 6px 10px !important; text-align: left !important; white-space: nowrap !important;
      border: 0 !important; border-bottom: 2px solid transparent !important; border-radius: 6px 6px 0 0 !important; }
    #thebody #navigation ul.top-level > li.navactive > a { border-bottom-color: #f39c12 !important; color: #fff !important; }
    #leftblock #navigation ul.sub-level { display: none !important; position: absolute !important; top: 100% !important; left: 0 !important; z-index: 1000 !important;
      min-width: 190px !important; margin: 0 !important; padding: 4px 0 !important; list-style: none !important; background: #24262b !important;
      border: 1px solid #3a3d44 !important; border-radius: 0 6px 6px 6px !important; box-shadow: 0 6px 18px rgba(0,0,0,.5) !important; }
    #leftblock #navigation ul.top-level > li:hover > ul.sub-level { display: block !important; }
    #thebody #navigation ul.sub-level a { display: block !important; padding: 6px 12px !important; border: 0 !important; text-align: left !important; }
    #leftblock #verticalnavigation > .fundstuck { flex: 1 1 220px !important; width: auto !important; float: none !important; margin: 0 !important; max-height: 170px !important;
      overflow: auto !important; background: #24262b !important; border-radius: 8px !important; padding: 6px 10px !important; }
    /* 0.1.1: Listen ohne weißen Hintergrund, Schrift kontrastreich */
    #thebody li, #thebody ul, #thebody a, #thebody span, #thebody p, #thebody label { background-color: transparent !important; }
    #thebody #navigation li > a { color: #d4d6dc !important; }
    #thebody #navigation li > a:hover { background: #2a2c31 !important; color: #fff !important; }
    #thebody #navigation .ntitle, #thebody .navi_box .ntitle { color: #f1f1f3 !important; }
    #thebody a.olist { color: #c9d7f5 !important; border-radius: 4px !important; }
    #thebody a.olist:hover { background: #2a2c31 !important; color: #fff !important; }
    #thebody a.olist.frau { color: #f2a7c3 !important; }
    #thebody .olist_legende { display: block !important; background: #4a1c1c !important; color: #fff !important; border-radius: 4px !important; }
    /* 2. Posteingang */
    #thebody .single_pn_box { background: #24262b !important; border: 1px solid #2e3036 !important; border-radius: 8px !important;
      margin: 0 0 6px !important; padding: 6px 10px !important; }
    #thebody .single_pn_box:hover { border-color: #4a4e57 !important; }
    #thebody .single_pn_box .pn_title { display: flex !important; align-items: center !important; gap: 10px !important; flex-wrap: wrap !important; min-height: 0 !important; padding: 0 !important; }
    #thebody .single_pn_box .pn_title > div[style*="float: right"] { order: 9; margin-left: auto !important; }
    #thebody .single_pn_box .messagepreview { flex: 1 1 260px !important; min-width: 0 !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
    .ern-av { width: 44px; height: 44px; border-radius: 6px; object-fit: cover; flex: 0 0 44px; background: #2d3036; }
    .ern-acts { display: inline-flex; gap: 2px; order: 8; }
    .ern-acts a, .ern-acts span { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px;
      cursor: pointer; color: #c9cbd1 !important; font-size: 0 !important; text-decoration: none !important; }
    .ern-acts a:hover, .ern-acts span:hover { background: #33363d; color: #fff !important; }
    .ern-acts .glyphicons:before, .ern-acts [class*="glyphicons-"]:before { font-size: 16px !important; }
  `;
  // eigene Ausblendungen
  function hideCss() {
    const p = page();
    const list = (gm(K_HIDE, []) || []).filter((h) => !h.page || h.page === p);
    return list.map((h) => `${h.sel} { display: none !important; }`).join('\n');
  }
  let styleEl = null;
  function applyStyles() {
    const css = (gm(K_ON, true) ? DESIGN : '') + '\n' + hideCss();
    const root = document.head || document.documentElement;
    if (!root) { setTimeout(applyStyles, 10); return; } // ganz am Anfang gibt es noch kein Dokument-Element
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'ern-style';
    }
    if (!styleEl.isConnected) root.appendChild(styleEl);
    styleEl.textContent = css;
  }
  applyStyles();

  // ------------------------------------------------------------------ 2. Posteingang
  function avatarOf(a) {
    // Tooltip des Absenders enthält das Profilbild als <img src=…> (HTML-maskiert)
    const tip = a.getAttribute('data-ttip') || '';
    const box = document.createElement('div');
    box.innerHTML = tip; // nur zum Auslesen, wird nicht eingefügt
    const img = box.querySelector('img');
    let src = img ? img.getAttribute('src') : '';
    if (!src) { const m = /src=["']?([^"' >]+)/i.exec(tip.replace(/&quot;/g, '"')); src = m ? m[1] : ''; }
    return src && (/^(https?:)?\/\//.test(src) || src.startsWith('/')) ? src : '';
  }
  const ACTS = [
    ['.glyphicons-send', 'Antworten'], ['.glyphicons-user', 'Profil'], ['.historypn', 'Verlauf'],
    ['.savepn', 'Speichern'], ['.unsavepn', 'Nicht mehr speichern'], ['.glyphicons-user-add', 'Als Freund hinzufügen'],
    ['.glyphicons-stop-sign', 'Sperren'], ['.deletepn', 'Löschen'],
  ];
  function inbox() {
    for (const box of document.querySelectorAll('.single_pn_box:not([data-ern])')) {
      box.setAttribute('data-ern', '1');
      const title = box.querySelector('.pn_title');
      if (!title) continue;
      const sender = title.querySelector('a[data-ttip]');
      if (sender) {
        const src = avatarOf(sender);
        if (src) {
          const img = document.createElement('img');
          img.className = 'ern-av'; img.loading = 'lazy'; img.alt = ''; img.src = src;
          title.insertBefore(img, title.firstChild && title.firstChild.nodeName === 'A' && !title.firstChild.href ? title.firstChild.nextSibling : title.firstChild);
        }
      }
      // Aktionen aus dem Zahnrad-Menü: sichtbare Knöpfe in der Zeile, die das Original auslösen
      const menu = box.querySelector('.showedit_menu') || box.querySelector('.pn_text');
      if (!menu) continue;
      const bar = document.createElement('span');
      bar.className = 'ern-acts';
      const paare = [];
      for (const [sel, name] of ACTS) {
        const orig = menu.querySelector(sel);
        if (!orig || paare.some(([o]) => o === orig)) continue;
        const icon = [...orig.classList].find((c) => c.startsWith('glyphicons-')) || '';
        const b = document.createElement(orig.tagName === 'A' ? 'a' : 'span');
        b.className = 'glyphicons ' + icon;
        b.title = name;
        if (orig.tagName === 'A' && orig.getAttribute('href')) b.href = orig.getAttribute('href');
        if (orig.style.display === 'none') b.style.display = 'none';
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          if (orig.tagName !== 'A' || orig.classList.contains('historypn')) { e.preventDefault(); orig.click(); }
          // Speichern/Nicht mehr speichern wechseln sich ab: Sichtbarkeit nachziehen
          setTimeout(() => { for (const [o, k] of paare) k.style.display = o.style.display === 'none' ? 'none' : ''; }, 400);
        });
        paare.push([orig, b]);
        bar.appendChild(b);
      }
      if (bar.children.length) title.appendChild(bar);
    }
  }

  // ------------------------------------------------------------------ 3. Ausblenden nach Wahl
  function selectorOf(el) {
    if (el.id && !/^\d|jq_pndiv_|_\d{5,}/.test(el.id)) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      if (cur.id && !/^\d|_\d{5,}/.test(cur.id)) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      let s = cur.tagName.toLowerCase();
      const cls = [...cur.classList].filter((c) => !/^(ern-|jq_)|\d{5,}/.test(c)).slice(0, 2);
      if (cls.length) s += '.' + cls.map((c) => CSS.escape(c)).join('.');
      const sib = cur.parentElement ? [...cur.parentElement.children].filter((x) => x.tagName === cur.tagName) : [];
      if (!cls.length && sib.length > 1) s += `:nth-of-type(${sib.indexOf(cur) + 1})`;
      parts.unshift(s);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }
  let picking = false;
  function pick() {
    if (picking) return;
    picking = true;
    const hl = document.createElement('div');
    hl.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #ff5a5f;background:rgba(255,90,95,.15);border-radius:4px;transition:all .05s';
    const tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483647;background:#24262b;color:#eee;border:1px solid #444;border-radius:8px;padding:8px 12px;font:13px system-ui,sans-serif';
    tip.textContent = 'Element anklicken, das verschwinden soll · Mausrad/Pfeil hoch: größerer Bereich · Esc: abbrechen';
    document.body.append(hl, tip);
    let cur = null;
    const mark = (el) => { cur = el; const r = el.getBoundingClientRect(); Object.assign(hl.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); };
    const move = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); if (el && el !== hl && el !== tip) mark(el); };
    const up = () => { if (cur && cur.parentElement && cur.parentElement !== document.body) mark(cur.parentElement); };
    const wheel = (e) => { if (e.deltaY < 0) { e.preventDefault(); up(); } };
    const key = (e) => { if (e.key === 'Escape') stop(); if (e.key === 'ArrowUp') { e.preventDefault(); up(); } };
    const click = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!cur) return;
      const sel = selectorOf(cur);
      const n = document.querySelectorAll(sel).length;
      const label = (cur.textContent || cur.id || cur.className || cur.tagName).trim().replace(/\s+/g, ' ').slice(0, 60);
      stop();
      const alle = confirm(`Ausblenden: „${label || sel}“${n > 1 ? ` (${n} gleiche Elemente)` : ''}\n\nOK = auf allen eroNity-Seiten\nAbbrechen = nur auf dieser Seite (${page()})`);
      const list = gm(K_HIDE, []) || [];
      list.push({ sel, page: alle ? '' : page(), label: label || sel, at: Date.now() });
      gs(K_HIDE, list);
      applyStyles();
    };
    function stop() {
      picking = false;
      hl.remove(); tip.remove();
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('wheel', wheel, { capture: true });
    }
    document.addEventListener('mousemove', move, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('wheel', wheel, { capture: true, passive: false });
  }
  function manage() {
    const list = gm(K_HIDE, []) || [];
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding:40px 12px;font:13px/1.4 system-ui,sans-serif';
    ov.innerHTML = `<div style="background:#1f2125;color:#e4e4e7;border:1px solid #3a3d44;border-radius:10px;max-width:640px;width:100%;padding:14px 16px">
      <h3 style="margin:0 0 8px;font-size:16px">Ausgeblendete Elemente (${list.length})</h3>
      ${list.length ? '' : '<p style="opacity:.7">Noch nichts ausgeblendet. Tampermonkey-Menü › „Element ausblenden …“.</p>'}
      <div style="max-height:60vh;overflow:auto">${list.map((h, i) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px solid #2e3036">
        <input type="checkbox" data-i="${i}" style="margin-top:3px"><span><b>${esc(h.label)}</b><br><span style="opacity:.65">${h.page ? 'nur ' + esc(h.page) : 'alle Seiten'} · ${esc(h.sel)}</span></span></label>`).join('')}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button data-a="zu" style="background:#2d3036;color:#e4e4e7;border:0;border-radius:6px;padding:6px 12px;cursor:pointer">Schließen</button>
        ${list.length ? '<button data-a="weg" style="background:#8ab4f8;color:#111;border:0;border-radius:6px;padding:6px 12px;cursor:pointer">Markierte wieder anzeigen</button>' : ''}</div></div>`;
    ov.addEventListener('click', (e) => {
      const a = e.target.getAttribute && e.target.getAttribute('data-a');
      if (e.target === ov || a === 'zu') ov.remove();
      if (a === 'weg') {
        const raus = new Set([...ov.querySelectorAll('input:checked')].map((x) => +x.dataset.i));
        gs(K_HIDE, list.filter((_, i) => !raus.has(i)));
        applyStyles();
        ov.remove();
      }
    });
    document.body.appendChild(ov);
  }
  try {
    GM_registerMenuCommand('Element ausblenden …', pick);
    GM_registerMenuCommand('Ausgeblendete Elemente', manage);
    GM_registerMenuCommand('Dunkles Design an/aus', () => { gs(K_ON, !gm(K_ON, true)); applyStyles(); });
  } catch (e) { /* ohne Menü */ }

  // ------------------------------------------------------------------ Start
  function run() {
    applyStyles();
    try { if (document.querySelector('.single_pn_box')) inbox(); } catch (e) { console.warn('[eroNity-SC]', e); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  // nachgeladene Nachrichten (Seitenwechsel per Ajax)
  const beobachten = () => {
    if (!document.documentElement) { setTimeout(beobachten, 10); return; }
    new MutationObserver(() => {
      if (styleEl && !styleEl.isConnected) applyStyles(); // die Seite baut <head> neu auf
      if (document.querySelector('.single_pn_box:not([data-ern])')) inbox();
    }).observe(document.documentElement, { childList: true, subtree: true });
  };
  beobachten();
})();
