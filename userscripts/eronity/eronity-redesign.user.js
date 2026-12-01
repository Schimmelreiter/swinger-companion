// ==UserScript==
// @name         Swinger Companion – eroNity Redesign
// @namespace    https://github.com/Schimmelreiter/swinger-companion
// @version      0.3.0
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
 * 0. Navigationsleiste unter dem Banner (wie JOYclub), Brief + eigenes Bild mit Menue rechts im Banner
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
      margin: 0 auto !important; padding: 12px 16px !important; max-width: none !important; box-sizing: border-box !important; }
    #leftblock { flex: 1 1 1040px !important; width: auto !important; min-width: 0 !important; max-width: 1040px !important; margin: 0 !important; float: none !important; }
    #widescreen0 { flex: 0 0 300px !important; width: 300px !important; max-width: 300px !important; min-width: 0 !important; overflow: hidden !important; float: none !important; position: static !important; margin: 0 !important; }
    @media (max-width: 1699px) { #widescreen0 { display: none !important; } } /* 0.1.5: nur noch Erotikbilder, erst bei genug Platz */
    /* 0.1.4: die Bilder-Spalten der Seite (#widescreen1/2) nehmen dem Hauptbereich keinen Platz mehr weg: nur wenn genug Platz ist */
    #widescreen1 { flex: 0 0 240px !important; width: 240px !important; float: none !important; margin: 0 !important; overflow: hidden !important; }
    @media (max-width: 2199px) { #widescreen1 { display: none !important; } }
    /* 0.1.5: ganz links eine eigene Spalte: "Mitglieder online" und darunter "echte Amateure" (#widescreen2) */
    #ern-links { order: -1 !important; flex: 0 0 300px !important; width: 300px !important; display: flex !important; flex-direction: column !important; gap: 12px !important; }
    #ern-links > .ern-ol { background: #1b1c20 !important; border-radius: 10px !important; padding: 4px !important; overflow: hidden !important; }
    #ern-links #widescreen2 { display: block !important; width: auto !important; float: none !important; margin: 0 !important; position: static !important; background: #1b1c20 !important; border-radius: 10px !important; overflow: hidden !important; }
    @media (max-width: 1100px) { #ern-links { display: none !important; } }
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
    /* 0.2.0: die alte Navigationsspalte ist weg (Leiste unter dem Banner); Hauptbereich hoechstens so breit wie der Banner */
    #leftblock { display: grid !important; grid-template-columns: minmax(0, 1fr) !important; align-items: start !important;
      flex: 1 1 auto !important; max-width: 1663px !important; }
    /* Banner ganz zeigen (Bild 1663 x 90): auf die Spaltenbreite verkleinern statt abschneiden */
    #leftblock > .head1 { background-size: contain !important; background-position: left center !important; background-color: #000 !important; height: 90px !important; }
    #leftblock > .modalbox { position: fixed !important; }
    #thebody #eronitygirl { display: none !important; } /* 0.1.6: Ueberblendung mit dem eroNity-Girl weg */
    #leftblock .content_site { display: contents !important; }
    #leftblock #verticalnavigation { display: none !important; }
    #leftblock > .head2, #leftblock > .head1, #leftblock #horizontalnavigation, #leftblock .content_box, #leftblock .footer_box {
      grid-column: 1 !important; width: auto !important; float: none !important; margin-left: 0 !important; margin-right: 0 !important; }
    #leftblock .content_box { margin-top: 10px !important; }
    #thebody #navigation li > a { border-left: 3px solid #3a3d44 !important; border-bottom: 1px solid #26282d !important; padding-right: 10px !important; }
    #thebody #navigation li.navactive > a, #thebody #navigation li > a:hover { border-left-color: #f39c12 !important; }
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
    .ern-av.ern-ersatz { object-fit: contain; background: #2a2d33; }
    .ern-acts { display: inline-flex; gap: 2px; order: 8; }
    .ern-acts a, .ern-acts span { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px;
      cursor: pointer; color: #c9cbd1 !important; font-size: 0 !important; text-decoration: none !important; }
    .ern-acts a:hover, .ern-acts span:hover { background: #33363d; color: #fff !important; }
    .ern-acts .glyphicons:before, .ern-acts [class*="glyphicons-"]:before { font-size: 16px !important; }
  `;
  // ------------------------------------------------------------------ 1c. Navigationsleiste unter dem Banner (wie JOYclub)
  const LEISTE = [
    ['Mein eroNity', 'activity.php'], ['Mitglieder', 'search.php'], ['Dates', 'ads.php'], ['Events', 'calendar.php'],
    ['Fotos', 'galleries.php'], ['Videos', 'videos.php'], ['Live-Cams', 'chats.php'], ['Gruppen', 'mygroups.php'],
  ];
  const MEHR = ['challenges.php', 'online.php', 'faq.php'];
  const K_AVATAR = 'ern_avatar';
  const LEISTE_CSS = `
    #thebody .head1 .infobox_message { display: none !important; }
    #leftblock > .head1 { position: relative !important; }
    #leftblock > #ern-bar { grid-column: 1 !important; }
    #thebody #ern-status { display: inline-grid !important; grid-template-columns: auto auto !important; column-gap: 18px !important; row-gap: 2px !important;
      margin: 4px 0 0 40px !important; padding: 8px 14px !important; background: #24262b !important; border: 1px solid #3a3d44 !important;
      border-radius: 8px !important; font: 15px Roboto, Arial, sans-serif !important; }
    #thebody #ern-status > div { display: contents !important; }
    #thebody .ern-kopf { display: flex !important; align-items: flex-start !important; flex-wrap: wrap !important; gap: 8px 0 !important; }
    #thebody #ern-status .ern-wert { text-align: right !important; }
    #thebody #ern-bar { display: flex !important; align-items: stretch !important; flex-wrap: nowrap !important; background: #1b1c20 !important;
      border-radius: 10px !important; margin: 6px 0 0 !important; padding: 0 6px !important; font: 17px Roboto, Arial, sans-serif !important; position: relative !important; z-index: 50 !important; }
    #thebody #ern-bar > .ern-it { position: relative !important; }
    #thebody #ern-bar > .ern-it.ern-weg { display: none !important; }
    #thebody #ern-bar { overflow: visible !important; }
    #thebody #ern-me.ern-eng .ern-ich > span:not(.ern-init):not(.ern-pfeil), #thebody #ern-me.ern-eng .ern-opa-zahl small { display: none !important; }
    #thebody #ern-me.ern-eng .ern-ich img, #thebody #ern-me.ern-eng .ern-ich .ern-init { width: 40px !important; height: 40px !important; }
    #thebody #ern-bar > .ern-it > a { display: block !important; padding: 12px 16px 9px !important; color: #e4e4e7 !important; text-decoration: none !important;
      border-bottom: 3px solid transparent !important; white-space: nowrap !important; }
    #thebody #ern-bar > .ern-it > a:hover { color: #fff !important; }
    #thebody #ern-bar > .ern-it.ern-aktiv > a { border-bottom-color: #faa900 !important; color: #fff !important; font-weight: 700 !important; }
    #thebody #ern-bar .ern-dd { display: none !important; position: absolute !important; top: 100% !important; left: 0 !important; min-width: 210px !important;
      background: #24262b !important; border: 1px solid #3a3d44 !important; border-radius: 8px !important; padding: 6px 0 !important; box-shadow: 0 8px 24px rgba(0,0,0,.5) !important; }
    #thebody #ern-bar .ern-mehr .ern-dd { left: auto !important; right: 0 !important; }
    #thebody #ern-bar > .ern-it:hover > .ern-dd { display: block !important; }
    #thebody #ern-bar .ern-dd a, #thebody #ern-me .ern-dd a { display: block !important; padding: 7px 16px !important; color: #e4e4e7 !important; text-decoration: none !important; white-space: nowrap !important; font-size: 15px !important; }
    #thebody #ern-bar .ern-dd a.ern-sub, #thebody #ern-me .ern-dd a.ern-sub { padding-left: 30px !important; color: #b8bac0 !important; font-size: 14px !important; }
    #thebody #ern-bar .ern-dd a:hover, #thebody #ern-me .ern-dd a:hover { background: #2f3238 !important; color: #fff !important; }
    #thebody #ern-bar .ern-dd .ern-trenn, #thebody #ern-me .ern-dd .ern-trenn { height: 1px !important; margin: 5px 0 !important; background: #3a3d44 !important; }
    #thebody #ern-home { position: absolute !important; left: 0 !important; top: 0 !important; width: 50% !important; height: 100% !important; display: block !important; }
    #thebody #ern-me { position: absolute !important; right: 12px !important; top: 50% !important; transform: translateY(-50%) !important; display: flex !important;
      align-items: center !important; gap: 14px !important; font: 17px Roboto, Arial, sans-serif !important; z-index: 60 !important; }
    #thebody #ern-me .ern-brief { position: relative !important; display: flex !important; color: #fff !important; text-decoration: none !important; padding: 4px !important; }
    #thebody #ern-me .ern-brief svg { width: 34px !important; height: 34px !important; fill: #fff !important; }
    #thebody #ern-me .ern-badge { position: absolute !important; top: -4px !important; right: -8px !important; min-width: 20px !important; height: 20px !important; padding: 0 5px !important;
      border-radius: 10px !important; background: #faa900 !important; color: #000 !important; font: 700 13px/20px Roboto, Arial, sans-serif !important; text-align: center !important; box-sizing: border-box !important; }
    #thebody #ern-me .ern-ich { display: flex !important; align-items: center !important; gap: 10px !important; padding: 4px 12px 4px 4px !important; border-radius: 8px !important;
      background: rgba(30,31,35,.88) !important; border: 1px solid #3a3d44 !important; cursor: pointer !important; color: #fff !important; font-weight: 700 !important; user-select: none !important; }
    #thebody #ern-me .ern-ich img, #thebody #ern-me .ern-ich .ern-init { width: 54px !important; height: 54px !important; border-radius: 6px !important; object-fit: cover !important; }
    #thebody #ern-me .ern-ich img.ern-ersatz { object-fit: contain !important; background: #2a2d33 !important; }
    #thebody #ern-me .ern-ich .ern-init { display: flex !important; align-items: center !important; justify-content: center !important; background: #3a3d44 !important; font-size: 24px !important; }
    #thebody #ern-me .ern-ich .ern-pfeil { transition: transform .15s !important; display: inline-block !important; }
    #thebody #ern-me.ern-offen .ern-ich .ern-pfeil { transform: rotate(180deg) !important; }
    #thebody #ern-me .ern-dd { display: none !important; position: absolute !important; top: calc(100% + 6px) !important; right: 0 !important; min-width: 240px !important;
      background: #24262b !important; border: 1px solid #3a3d44 !important; border-radius: 8px !important; padding: 6px 0 !important; box-shadow: 0 8px 24px rgba(0,0,0,.5) !important; }
    #thebody #ern-me.ern-offen .ern-dd { display: block !important; }
  `;
  const BRIEF_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2.4V17h16V7.4l-8 5.3-8-5.3zM5.2 7l6.8 4.5L18.8 7H5.2z"/></svg>';


  // Ersatzbilder ohne eigenes Bild: Frauen das eroNity-Girl der Seite, Maenner/Paare/andere eigene Symbole
  const SVG = (inner) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#2a2d33"/>' + inner + '</svg>');
  const ERSATZ = {
    frau: '/images/nitygirl_big.png',
    mann: SVG('<g fill="none" stroke="#6fa8dc" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><circle cx="27" cy="37" r="13"/><path d="M36 28 50 14M38 14h12v12"/></g>'),
    paar: SVG('<g fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><g stroke="#f2a7c3"><circle cx="24" cy="27" r="11"/><path d="M24 38v16M17 47h14"/></g><g stroke="#6fa8dc"><circle cx="38" cy="33" r="11"/><path d="M46 25 55 16M47 16h8v8"/></g></g>'),
    andere: SVG('<g fill="#8a8d96"><circle cx="32" cy="24" r="11"/><path d="M12 56c0-12 9-19 20-19s20 7 20 19z"/></g>'),
  };
  function geschlecht(text) {
    const m = /\b(frau|mann|paar)\b/i.exec(text || '');
    return m ? m[1].toLowerCase() : 'andere';
  }
  function ersatz(g) { return ERSATZ[g] || ERSATZ.andere; }

  function navEintrag(href) {
    const a = [...document.querySelectorAll('#navigation ul.top-level > li > a')].find((x) => x.getAttribute('href') === href);
    if (!a) return null;
    const li = a.parentElement;
    return { a, li, subs: [...li.querySelectorAll(':scope > ul.sub-level > li > a')] };
  }
  function hier(href) {
    const p = location.pathname.replace(/^\//, '') + location.search;
    const datei = location.pathname.replace(/^\//, '');
    return href === p || href.split('?')[0] === datei;
  }
  function link(text, href, cls) {
    const a = document.createElement('a');
    a.textContent = text ? text.charAt(0).toUpperCase() + text.slice(1) : ''; // alle Menuepunkte gross
    a.href = href;
    if (cls) a.className = cls;
    return a;
  }
  function eintragAktiv(e) { return !!e && (e.li.classList.contains('navactive') || hier(e.a.getAttribute('href')) || e.subs.some((s) => hier(s.getAttribute('href')))); }

  function leiste() {
    const head1 = document.querySelector('#leftblock > .head1');
    if (!head1 || !document.querySelector('#navigation')) return;
    const an = gm(K_ON, true);
    const alt = document.getElementById('ern-bar');
    if (!an) { for (const id of ['ern-bar', 'ern-me', 'ern-home']) document.getElementById(id)?.remove(); return; }
    if (alt) return;
    const bar = document.createElement('nav');
    bar.id = 'ern-bar';
    // "Mein eroNity" ist aktiv auf allen Seiten aus "Mein EroNity"
    const meine = [...document.querySelectorAll('#navigation ul.top-level')][1];
    const meinAktiv = !!meine && [...meine.querySelectorAll('a')].some((x) => hier(x.getAttribute('href')) || x.parentElement.classList.contains('navactive'));
    for (const [text, href] of LEISTE) {
      const e = navEintrag(href);
      const it = document.createElement('div');
      it.className = 'ern-it';
      it.appendChild(link(text, href));
      if (href === 'activity.php' ? meinAktiv : eintragAktiv(e)) it.classList.add('ern-aktiv');
      if (e && e.subs.length) {
        const dd = document.createElement('div');
        dd.className = 'ern-dd';
        for (const s of e.subs) dd.appendChild(link(s.textContent.trim(), s.getAttribute('href')));
        it.appendChild(dd);
      }
      bar.appendChild(it);
    }
    const mehr = document.createElement('div');
    mehr.className = 'ern-it ern-mehr';
    mehr.appendChild(link('mehr ▾', '#'));
    mehr.firstChild.addEventListener('click', (ev) => ev.preventDefault());
    const dd = document.createElement('div');
    dd.className = 'ern-dd';
    MEHR.forEach((href, i) => {
      const e = navEintrag(href);
      if (!e) return;
      if (i && dd.childNodes.length) dd.appendChild(Object.assign(document.createElement('div'), { className: 'ern-trenn' }));
      dd.appendChild(link(e.a.textContent.trim(), href));
      for (const s of e.subs) dd.appendChild(link(s.textContent.trim(), s.getAttribute('href'), 'ern-sub'));
      if (eintragAktiv(e)) mehr.classList.add('ern-aktiv');
    });
    mehr.appendChild(dd);
    bar.appendChild(mehr);
    head1.after(bar);

    // Banner: linke Haelfte -> Startseite, rechts Brief + Avatar/Nick mit Aufklappmenue
    head1.appendChild(Object.assign(link('', 'start.php'), { id: 'ern-home', title: 'Startseite' }));
    const nickA = document.querySelector('#idlogin .logincheck a[href^="profil.php"]');
    const nick = nickA ? nickA.textContent.trim() : '';
    const zahl = (() => {
      const m = (document.querySelector('.head1 .infobox_message a')?.textContent || '').match(/\d+/);
      if (m) return +m[0];
      const row = [...document.querySelectorAll('#idlogin div')].find((d) => /neue Mails/.test(d.textContent) && d.querySelector('b'));
      return row ? +row.querySelector('b').textContent || 0 : 0;
    })();
    const me = document.createElement('div');
    me.id = 'ern-me';
    const brief = link('', 'messages.php', 'ern-brief');
    brief.title = zahl ? `${zahl} neue Nachricht${zahl === 1 ? '' : 'en'}` : 'Postfach';
    brief.innerHTML = BRIEF_SVG;
    if (zahl) brief.appendChild(Object.assign(document.createElement('span'), { className: 'ern-badge', textContent: String(zahl) }));
    me.appendChild(brief);
    const ich = document.createElement('div');
    ich.className = 'ern-ich';
    const init = Object.assign(document.createElement('span'), { className: 'ern-init', textContent: (nick[0] || '?').toUpperCase() });
    ich.append(init, Object.assign(document.createElement('span'), { textContent: nick }), Object.assign(document.createElement('span'), { className: 'ern-pfeil', textContent: '⌄' }));
    me.appendChild(ich);
    const menu = document.createElement('div');
    menu.className = 'ern-dd';
    if (meine) {
      // "mein Profil" zuerst, wie bei JOYclub
      const lis = [...meine.querySelectorAll(':scope > li')];
      lis.sort((a, b) => (/^profil\.php/.test(b.querySelector(':scope > a')?.getAttribute('href') || '') ? 1 : 0) - (/^profil\.php/.test(a.querySelector(':scope > a')?.getAttribute('href') || '') ? 1 : 0));
      lis.forEach((li) => {
        const a = li.querySelector(':scope > a');
        if (!a) return;
        menu.appendChild(link(a.textContent.trim(), a.getAttribute('href')));
        for (const s of li.querySelectorAll(':scope > ul.sub-level > li > a')) {
          if (s.getAttribute('href') !== a.getAttribute('href') || s.textContent.trim() !== a.textContent.trim()) menu.appendChild(link(s.textContent.trim(), s.getAttribute('href'), 'ern-sub'));
        }
      });
    }
    const raus = document.querySelector('#button_logout a, a[href*="job=logout"]');
    if (raus) {
      menu.appendChild(Object.assign(document.createElement('div'), { className: 'ern-trenn' }));
      menu.appendChild(link('abmelden', raus.getAttribute('href')));
    }
    me.appendChild(menu);
    ich.addEventListener('click', (ev) => { ev.stopPropagation(); me.classList.toggle('ern-offen'); });
    document.addEventListener('click', (ev) => { if (!me.contains(ev.target)) me.classList.remove('ern-offen'); });
    head1.appendChild(me);
    avatar(nick, init);
    // was nicht in eine Zeile passt, wandert von hinten unter "Mehr"; bei schmalem Banner nur Brief + Bild
    const anpassen = () => {
      for (const it of bar.querySelectorAll(':scope > .ern-weg')) it.classList.remove('ern-weg');
      dd.querySelectorAll('.ern-ueber').forEach((x) => x.remove());
      const items = [...bar.querySelectorAll(':scope > .ern-it:not(.ern-mehr)')];
      const weg = [];
      while (bar.scrollWidth > bar.clientWidth + 1 && items.length > 1) {
        const it = items.pop();
        it.classList.add('ern-weg');
        weg.unshift(it);
      }
      const erst = dd.firstChild;
      for (const it of weg) {
        const a = it.querySelector(':scope > a');
        const l = link(a.textContent, a.getAttribute('href'), 'ern-ueber');
        dd.insertBefore(l, erst);
        for (const s of it.querySelectorAll('.ern-dd a')) dd.insertBefore(link(s.textContent, s.getAttribute('href'), 'ern-sub ern-ueber'), erst);
      }
      if (weg.length && erst) dd.insertBefore(Object.assign(document.createElement('div'), { className: 'ern-trenn ern-ueber' }), erst);
      if (weg.some((it) => it.classList.contains('ern-aktiv'))) mehr.classList.add('ern-aktiv');
      me.classList.toggle('ern-eng', head1.clientWidth < 1000);
    };
    anpassen();
    let warten = 0;
    window.addEventListener('resize', () => { clearTimeout(warten); warten = setTimeout(anpassen, 150); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(anpassen);
  }

  // eigene Angaben (Sterne, Checks, Premium, Punkte) nur noch im eigenen Profil, rechts neben dem Namen
  function profilStatus() {
    if (!gm(K_ON, true) || document.getElementById('ern-status') || !/^\/profil\.php$/.test(location.pathname)) return;
    const nick = (document.querySelector('#idlogin .logincheck a[href^="profil.php"]')?.textContent || '').trim();
    if (!nick || new URLSearchParams(location.search).get('n') !== nick) return;
    const h3 = [...document.querySelectorAll('.content_box h3')].find((h) => h.textContent.trim().startsWith(nick));
    if (!h3) return;
    const box = document.createElement('div');
    box.id = 'ern-status';
    for (const row of document.querySelectorAll('#idlogin > div')) {
      const text = row.textContent.replace(/\s+/g, ' ').trim();
      if (!text || row.classList.contains('logincheck') || /neue Mails/.test(text)) continue;
      const wert = row.querySelector('.right');
      if (!wert) continue;
      const z = document.createElement('div');
      const name = document.createElement('span');
      name.textContent = text.replace(wert.textContent.replace(/\s+/g, ' ').trim(), '').trim();
      const w = wert.cloneNode(true);
      w.className = 'ern-wert';
      z.append(name, w);
      box.appendChild(z);
    }
    if (!box.children.length) return;
    // Name und Angaben nebeneinander
    const kopf = document.createElement('div');
    kopf.className = 'ern-kopf';
    h3.before(kopf);
    kopf.append(h3, box);
  }

  // eigenes Bild: eroNity zeigt es nirgends direkt an -> Titelbild der ersten eigenen Galerie (einmal am Tag nachsehen)
  async function avatar(nick, platz) {
    if (!nick) return;
    let c = null;
    try { c = GM_getValue(K_AVATAR, null); } catch (e) { /* ohne Speicher */ }
    const zeigen = (src) => {
      if (!src || !platz.isConnected) return;
      const img = document.createElement('img');
      if (!/^\/content\//.test(src)) img.className = 'ern-ersatz';
      img.src = src;
      img.alt = '';
      img.onload = () => platz.replaceWith(img);
    };
    if (c && c.nick === nick) zeigen(c.src);
    if (c && c.nick === nick && Date.now() - c.at < 864e5) return;
    try {
      const h = await fetch('profil.php?n=' + encodeURIComponent(nick), { credentials: 'same-origin' }).then((r) => r.text());
      const d = new DOMParser().parseFromString(h, 'text/html');
      const img = d.querySelector('.content_box img.gallerythumbnail');
      // ohne eigene Galerie: Ersatzbild nach dem Geschlecht im Profil ("Geschlecht Frau")
      const src = img ? img.getAttribute('src') : ersatz(geschlecht((/Geschlecht\s*(\S+)/i.exec(d.body ? d.body.textContent : '') || [])[1]));
      try { GM_setValue(K_AVATAR, { nick, src, at: Date.now() }); } catch (e) { /* egal */ }
      if (!c || c.src !== src) zeigen(src);
    } catch (e) { /* kein Bild */ }
  }
  // ------------------------------------------------------------------ 4. Opa-Schutz: Platzhalter (noch ohne Funktion)
  // Zeigt, wo die Teile des Opa-Schutzes hinkommen (wie bei JOYclub/poppen): Menue, Zaehler im Banner, "Opa-Scan starten",
  // Badges an Gruppen/Events, Schild + Kreuz an Mitgliedern, Leiste im fremden Profil. Alles mit Musterwerten.
  const OPA_PATH = 'M3408 12790 c-235 -43 -487 -227 -651 -477 -33 -50 -47 -63 -67 -63 -37 0 -119 -24 -168 -49 -102 -52 -148 -120 -201 -298 -48 -164 -73 -337 -69 -483 3 -112 6 -131 30 -180 15 -30 41 -64 58 -75 29 -19 30 -23 30 -92 0 -39 -3 -74 -8 -77 -4 -2 -86 -1 -182 4 -273 12 -411 -7 -566 -80 -227 -105 -387 -276 -518 -551 -127 -266 -203 -574 -253 -1019 -22 -199 -25 -1016 -5 -1265 20 -240 60 -603 82 -750 12 -82 15 -131 9 -133 -6 -3 -6 -8 0 -16 7 -8 -3 -51 -30 -136 -109 -339 -191 -737 -235 -1140 -22 -191 -25 -693 -6 -845 33 -258 72 -434 158 -699 234 -721 431 -1986 554 -3566 12 -145 22 -265 23 -266 1 -1 52 -16 114 -34 98 -29 113 -36 121 -59 45 -127 347 -276 743 -366 622 -140 1209 -69 1131 137 l-10 28 168 0 c273 0 423 30 492 100 62 62 50 120 -43 204 -59 53 -250 150 -377 191 l-84 27 6 77 c35 439 116 2702 166 4611 15 587 12 548 44 595 65 94 130 255 161 400 9 44 19 87 21 97 4 13 23 4 102 -49 201 -134 411 -220 617 -252 109 -16 209 -22 222 -14 18 13 32 57 39 126 l6 64 69 -35 69 -36 0 -156 c0 -170 4 -186 60 -215 37 -19 64 -19 104 0 55 26 61 45 66 214 l5 155 28 7 27 7 0 -2924 c0 -3216 -5 -2965 60 -2999 62 -32 136 -10 164 49 15 31 16 279 16 3052 l0 3017 25 64 c99 246 -33 525 -286 604 -33 10 -83 19 -110 19 -27 0 -60 6 -72 14 -37 24 -132 36 -367 46 -124 6 -272 15 -330 20 -98 9 -467 74 -476 83 -3 2 -9 91 -14 198 -27 543 -53 829 -125 1389 l-6 45 53 35 c141 94 296 282 422 513 20 37 42 67 49 67 7 0 46 -17 87 -38 59 -29 78 -45 93 -74 30 -59 36 -140 25 -308 -13 -195 -6 -359 17 -424 26 -71 104 -148 178 -175 200 -73 369 48 421 302 9 42 16 81 16 86 0 17 -87 71 -148 92 -72 26 -220 28 -308 5 -34 -9 -66 -16 -72 -16 -5 0 -11 71 -15 173 -4 137 -9 186 -26 239 -28 89 -88 155 -173 193 -35 15 -65 29 -66 31 -2 1 10 39 27 83 40 105 106 337 122 433 11 69 16 78 40 88 77 32 105 336 42 457 -16 31 -21 68 -27 190 -4 84 -14 199 -21 255 -14 100 -13 104 6 120 23 19 35 74 25 113 -6 24 -10 26 -39 21 l-32 -6 -19 82 c-10 46 -35 137 -57 203 -171 527 -466 883 -824 994 -79 25 -249 36 -327 21z';
  const OPA_SVG = (h, extra = '') => `<svg class="ern-opa-ic" viewBox="0 0 640 1280" width="${Math.round(h * 0.5)}" height="${h}" style="fill:currentColor;flex:none" aria-hidden="true"${extra}>` +
    `<g transform="translate(0,1280) scale(0.1,-0.1)"><path d="${OPA_PATH}"/></g></svg>`;
  // "Opa mit Lupe" (Mitgliedersuche)
  const OPA_LUPE_SVG = (s) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" style="fill:currentColor;flex:none" aria-hidden="true"><defs><mask id="ernml" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">` +
    '<rect width="24" height="24" fill="white"/><circle cx="15.5" cy="15" r="6.6" fill="black"/><line x1="18.81" y1="18.31" x2="21.8" y2="21.6" stroke="black" stroke-width="4.9" stroke-linecap="round"/></mask></defs>' +
    `<g mask="url(#ernml)"><svg x="0" y="0" width="12" height="24" viewBox="0 0 640 1280"><g transform="translate(0,1280) scale(0.1,-0.1)"><path d="${OPA_PATH}"/></g></svg></g>` +
    '<circle cx="15.5" cy="15" r="4.6" fill="none" stroke="currentColor" stroke-width="1.8"/><line x1="18.81" y1="18.31" x2="21.8" y2="21.6" stroke="currentColor" stroke-width="2.7" stroke-linecap="round"/></svg>';
  const OPA_FARBE = { gruen: '#43a047', hell: '#ffb74d', dunkel: '#ef6c00', rot: '#e53935', grau: '#616161' };
  const X_SVG = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4">' +
    '<line x1="4" y1="4" x2="96" y2="96" stroke="#e53935" stroke-width="7" stroke-linecap="round"/><line x1="96" y1="4" x2="4" y2="96" stroke="#e53935" stroke-width="7" stroke-linecap="round"/></svg>';
  const OPA_CSS = `
    #thebody .ern-opa-btn { display: inline-flex !important; align-items: center !important; gap: 7px !important; padding: 5px 12px !important; margin: 4px 0 4px 10px !important;
      background: #2d3036 !important; color: #e4e4e7 !important; border: 1px solid #3a3d44 !important; border-radius: 6px !important; cursor: pointer !important;
      font: 14px Roboto, Arial, sans-serif !important; text-decoration: none !important; white-space: nowrap !important; vertical-align: middle !important; }
    #thebody .ern-opa-btn:hover { border-color: #faa900 !important; color: #fff !important; }
    #thebody .ern-opa-zeile { display: flex !important; justify-content: flex-end !important; }
    #thebody #ern-me .ern-opa-zahl { display: flex !important; flex-direction: column !important; align-items: center !important; color: #fff !important; text-decoration: none !important; line-height: 1.1 !important; }
    #thebody #ern-me .ern-opa-zahl b { display: flex !important; align-items: center !important; gap: 5px !important; font: 700 17px Roboto, Arial, sans-serif !important; }
    #thebody #ern-me .ern-opa-zahl small { font: 12px Roboto, Arial, sans-serif !important; color: #c9cbd1 !important; }
    #thebody .ern-opa-badge { display: inline-flex !important; align-items: center !important; gap: 4px !important; background: rgba(0,0,0,.75) !important; color: #fff !important;
      font: bold 11px Roboto, Arial, sans-serif !important; padding: 2px 7px !important; border-radius: 10px !important; }
    #thebody .ern-schild { display: inline-block !important; font: bold 11px Roboto, Arial, sans-serif !important; padding: 2px 6px !important; border-radius: 3px !important; color: #fff !important; white-space: nowrap !important; }
    #thebody .ern-x { position: absolute !important; inset: 0 !important; pointer-events: none !important; z-index: 4 !important; }
    #thebody .ern-opa-profil { display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 8px 10px !important; margin: 6px 0 10px !important; padding: 8px 12px !important;
      background: #24262b !important; border: 1px solid #3a3d44 !important; border-left: 4px solid #ef6c00 !important; border-radius: 8px !important; font: 14px Roboto, Arial, sans-serif !important; }
    #thebody .ern-opa-profil .ern-opa-btn { margin: 0 !important; }
    #thebody .ern-fl-profil { border-left-color: #e01b1b !important; }
    #thebody .ern-muster { opacity: .55 !important; font: italic 11px Roboto, Arial, sans-serif !important; }
  `;
  // Fickliste (Symbol wie im Swinger Companion; Quelle: SVG Repo "sex-doggy")
  const FL_D = 'M65.9,26.7c0-13.6,11-24.6,24.6-24.6s24.6,11,24.6,24.6s-11,24.6-24.6,24.6S65.9,40.3,65.9,26.7z M254,191.2c0,8.7-7.1,15.8-15.8,15.8h-78.8c-8.7,0-15.8-7.1-15.8-15.8v-27.5H74.8v30.4c0,7.1-5.7,12.8-12.8,12.8H14.8c-7.1,0-12.8-5.7-12.8-12.8s5.7-12.8,12.8-12.8h34.5c0,0,0.1-36.7,0.1-37.3c-0.4-7.9,5.2-14.9,13.1-16.3l45.9-7.7c0,0,0-59.2,0-59.2c0-11.7,9.5-21.3,21.3-21.3c3.7,0,7.2,0.9,10.2,2.6c8.4,4.5,41.9,29.7,61.1,44c8.8,6.6,13.9,16.9,13.9,27.8l0.1,61.4h23.3C246.9,175.4,254,182.5,254,191.2z M183.5,175.4l-0.2-36c0-10.4-4.8-20.1-13-26.5L134,84.7v31.1l10.9-1.8c0,0,0.1,0,0.1,0c7.5-1.2,15.2,0.9,21,5.8c5.8,4.9,9.2,12.1,9.3,19.7c0,0.1,0,0.1,0,0.2v35.7h7.9H183.5z M16.5,140.3c12.4,5.6,26.3-0.3,32.6-12.3c8-15.5,4.5-33.1-2.4-42.9c0,0,0,0,0,0c-4.8,5.8-12.2,7.6-19.6,8.1C15.3,94,8.4,98.4,4.2,107.7C-1.4,120.1,4.1,134.7,16.5,140.3z';
  const FL_SVG = (size, voll, farbe) => `<svg viewBox="${voll ? '-4 -4 264 217' : '-8 -8 272 225'}" width="${size}" height="${size}" style="flex:none;vertical-align:middle;color:${farbe || 'currentColor'}" aria-hidden="true">` +
    (voll ? `<path fill="currentColor" d="${FL_D}"/>` : `<path fill="none" stroke="currentColor" stroke-width="9" stroke-linejoin="round" d="${FL_D}"/>`) + '</svg>';
  const muster = () => toastErn('Opa-Schutz: Platzhalter, noch ohne Funktion');
  function toastErn(text) {
    const d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#24262b;color:#e4e4e7;border:1px solid #faa900;border-radius:8px;padding:10px 16px;font:14px Roboto,Arial,sans-serif';
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 2500);
  }
  function opaKnopf(text, lupe) {
    const b = document.createElement('a');
    b.href = '#';
    b.className = 'ern-opa-btn';
    b.innerHTML = lupe ? OPA_LUPE_SVG(18) : OPA_SVG(18);
    b.appendChild(Object.assign(document.createElement('span'), { textContent: text }));
    b.addEventListener('click', (e) => { e.preventDefault(); (/^Opa-Scan/.test(text) ? opaScanFrage : muster)(); });
    return b;
  }
  // ein Opa-Scan fuer alles: ob nur Probelauf oder echtes Blockieren, fragt erst das Popup
  function opaScanFrage() {
    document.getElementById('ern-opa-frage')?.remove();
    const hg = document.createElement('div');
    hg.id = 'ern-opa-frage';
    hg.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center';
    const box = document.createElement('div');
    box.style.cssText = 'background:#24262b;color:#e4e4e7;border:1px solid #3a3d44;border-radius:10px;padding:18px 20px;max-width:440px;font:15px/1.5 Roboto,Arial,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.6)';
    box.innerHTML = `<div style="display:flex;align-items:center;gap:10px;font-size:18px;font-weight:700;margin-bottom:8px">${OPA_SVG(26)}<span>Opa-Scan</span></div>` +
      '<p style="margin:0 0 14px">Nur ansehen und Treffer melden (Probelauf) oder die Treffer gleich blockieren?</p>';
    const reihe = document.createElement('div');
    reihe.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';
    const k = (text, tun) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.className = 'ern-opa-btn'; b.style.setProperty('margin', '0', 'important'); b.addEventListener('click', () => { hg.remove(); tun(); }); return b; };
    reihe.append(k('Abbrechen', () => {}), k('Probelauf', muster), k('Blockieren', muster));
    box.appendChild(reihe);
    hg.appendChild(box);
    hg.addEventListener('click', (e) => { if (e.target === hg) hg.remove(); });
    document.body.appendChild(hg);
  }
  function schild(farbe, text) {
    const s = document.createElement('span');
    s.className = 'ern-schild';
    s.style.setProperty('background', farbe, 'important');
    s.textContent = text;
    s.title = 'Opa-Schutz (Muster)';
    return s;
  }
  function kreuz(el) {
    if (!el || el.querySelector(':scope > .ern-x')) return;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.insertAdjacentHTML('beforeend', `<div class="ern-x">${X_SVG}</div>`);
  }
  // Seiten mit Mitgliederlisten: Knopf "Opa-Scan starten" (Mitgliedersuche: Opa mit Lupe)
  const OPA_SEITEN = { 'messages.php': 0, 'activity.php': 0, 'mygroups.php': 0, 'calendar.php': 0, 'ads.php': 0, 'online.php': 0, 'search.php': 1 };

  function opaPlatzhalter() {
    if (!gm(K_ON, true) || document.documentElement.dataset.ernOpa) return;
    const me = document.getElementById('ern-me');
    if (!me) return;
    document.documentElement.dataset.ernOpa = '1';
    const datei = location.pathname.replace(/^\//, '');
    // 1. Banner: Opa-Symbol links vom Brief (oeffnet den Opa-Schutz)
    const z = document.createElement('a');
    z.href = '#';
    z.className = 'ern-opa-zahl';
    z.title = 'Opa-Schutz';
    z.innerHTML = `<b>${OPA_SVG(26)}</b>`; // ohne Zahl: die wird zu gross
    z.addEventListener('click', (e) => { e.preventDefault(); muster(); });
    me.prepend(z);
    // 2. Menue am Avatar: Opa-Schutz an/aus, Einstellungen, Opa-Scan
    const dd = me.querySelector('.ern-dd');
    const raus = [...dd.querySelectorAll('a')].pop();
    const trenn = raus && raus.previousElementSibling;
    const vor = trenn && trenn.classList.contains('ern-trenn') ? trenn : raus;
    const eintraege = [['Fickliste', muster, 1], ['Opa-Schutz aktiv ✓', muster], ['Opa-Schutz (Einstellungen)', muster], ['Opa-Scan', opaScanFrage], ['Gedächtnis exportieren', muster]];
    dd.insertBefore(Object.assign(document.createElement('div'), { className: 'ern-trenn' }), vor);
    for (const [text, tun, fl] of eintraege) {
      const a = link(text, '#');
      a.insertAdjacentHTML('afterbegin', fl ? FL_SVG(16, true).replace('vertical-align:middle', 'vertical-align:-3px;margin-right:6px') : OPA_SVG(14, ' style="fill:currentColor;vertical-align:-2px;margin-right:8px"'));
      a.addEventListener('click', (e) => { e.preventDefault(); me.classList.remove('ern-offen'); tun(); });
      dd.insertBefore(a, vor);
    }
    // 3. Knopf "Opa-Scan starten" auf Seiten mit Mitgliederlisten
    if (datei in OPA_SEITEN) {
      const knopf = opaKnopf('Opa-Scan starten', OPA_SEITEN[datei]);
      const ni = document.querySelector('.content_box > .navi_intern');
      if (ni) { ni.style.setProperty('display', 'flex', 'important'); ni.style.setProperty('align-items', 'center', 'important'); knopf.style.setProperty('margin-left', 'auto', 'important'); ni.appendChild(knopf); }
      else {
        const zeile = document.createElement('div');
        zeile.className = 'ern-opa-zeile';
        zeile.appendChild(knopf);
        document.querySelector('.content_box')?.prepend(zeile);
      }
    }
    // 4. Gruppen: Badge "Opa-Scan zuletzt komplett" im Fuss jeder Gruppenkarte
    document.querySelectorAll('.UniversialBox_type_group .UniversialBox_footer').forEach((f) => {
      const b = document.createElement('span');
      b.className = 'ern-opa-badge';
      b.title = 'Opa-Scan: noch nie komplett bearbeitet (Muster)';
      b.innerHTML = OPA_SVG(12) + '<span>--.--.----</span>';
      f.prepend(b);
    });
    // 5. Events: Badge oben rechts an jedem Event
    if (datei === 'calendar.php') {
      document.querySelectorAll('.content_box .UniversialBox').forEach((box) => {
        const b = document.createElement('span');
        b.className = 'ern-opa-badge';
        b.title = 'Opa-Scan: noch nie komplett bearbeitet (Muster)';
        b.innerHTML = OPA_SVG(12) + '<span>--.--.----</span>';
        b.style.cssText = 'position:absolute;top:6px;right:6px;z-index:5';
        if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
        box.appendChild(b);
      });
    }
    // 6. Mitglieder: Schild (Stufe/Alter/Grund) und rotes Kreuz, als Muster nur an den ersten Maennern je Liste
    const MUSTER = [[OPA_FARBE.rot, '67 · zu alt · blockiert', true], [OPA_FARBE.dunkel, 'Opa · 61', false], [OPA_FARBE.hell, 'Mann · 52', false], [OPA_FARBE.gruen, 'Jungspund · 34', false]];
    // Posteingang
    [...document.querySelectorAll('.single_pn_box')].filter((b) => b.querySelector('.pn_title a.mann')).slice(0, 4).forEach((box, i) => {
      const [farbe, text, x] = MUSTER[i];
      box.style.setProperty('outline', `2px solid ${farbe}`, 'important');
      const t = box.querySelector('.pn_title a.mann');
      t.after(schild(farbe, text));
      if (x) { const av = box.querySelector('.ern-av'); if (av) { const w = document.createElement('span'); w.style.cssText = 'position:relative;display:inline-flex;flex:none'; av.before(w); w.appendChild(av); kreuz(w); } }
    });
    // Mitglieder online (links) und Onlineliste: Symbol in Stufenfarbe vor dem Namen
    for (const liste of [document.querySelector('#ern-links'), document.querySelector('.content_box')]) {
      if (!liste) continue;
      [...liste.querySelectorAll('a.olist.mann')].slice(0, 4).forEach((a, i) => {
        const [farbe, text] = MUSTER[i];
        const s = document.createElement('span');
        s.style.cssText = `color:${farbe};display:inline-flex;vertical-align:-2px;margin-right:4px`;
        s.title = `Opa-Schutz: ${text} (Muster)`;
        s.innerHTML = OPA_SVG(14);
        a.prepend(s);
        if (i === 0) a.style.setProperty('text-decoration', 'line-through', 'important');
      });
    }
    // Kachel-Listen (Dates, Events, Ereignisse): Schild an den ersten Maennern
    [...document.querySelectorAll('.content_box .mod_userbox_item')].filter((x) => x.querySelector('.mann, .glyphicons-gender-male')).slice(0, 4).forEach((it, i) => {
      const [farbe, text, x] = MUSTER[i];
      it.style.setProperty('outline', `2px solid ${farbe}`, 'important');
      it.prepend(schild(farbe, text));
      if (x) kreuz(it);
    });
    // 7. fremdes Profil: Leiste mit Einstufung und Knoepfen
    if (datei === 'profil.php') {
      const nick = (document.querySelector('#idlogin .logincheck a[href^="profil.php"]')?.textContent || '').trim();
      const n = new URLSearchParams(location.search).get('n');
      const h3 = [...document.querySelectorAll('.content_box h3')].find((h) => n && h.textContent.trim().startsWith(n));
      if (n && n !== nick && h3) {
        const l = document.createElement('div');
        l.className = 'ern-opa-profil';
        l.innerHTML = `<span style="color:#ef6c00;display:inline-flex">${OPA_SVG(22)}</span>`;
        l.append(schild(OPA_FARBE.dunkel, 'Opa · 61'), Object.assign(document.createElement('span'), { textContent: 'würde blockiert: älter als 55 (Muster)' }),
          opaKnopf('Blockieren'), opaKnopf('Auf die Whitelist'), Object.assign(document.createElement('span'), { className: 'ern-muster', textContent: 'Platzhalter' }));
        (h3.closest('.ern-kopf') || h3).after(l);
        // Fickliste: eroNity kennt "hatten schon Sex" (Beziehungsstatus Sexpartner in den Kontakten) -> zaehlt als gefickt
        const gefickt = [...document.querySelectorAll('.content_box .h5box')].some((b) => /hatten schon Sex/.test(b.textContent) && b.textContent.includes(nick));
        const f = document.createElement('div');
        f.className = 'ern-opa-profil ern-fl-profil';
        f.innerHTML = `<span style="display:inline-flex">${FL_SVG(26, gefickt, gefickt ? '#e01b1b' : '#c9cbd1')}</span>`;
        const fk = (text) => { const b = document.createElement('a'); b.href = '#'; b.className = 'ern-opa-btn'; b.innerHTML = FL_SVG(16, true); b.appendChild(Object.assign(document.createElement('span'), { textContent: text })); b.addEventListener('click', (e) => { e.preventDefault(); muster(); }); return b; };
        f.append(Object.assign(document.createElement('span'), { textContent: gefickt ? 'Gefickt (eroNity: \u201ehatten schon Sex\u201c)' : 'Nicht auf der Fickliste' }),
          gefickt ? fk('Fickliste \u00f6ffnen') : fk('Zur Fickliste'), Object.assign(document.createElement('span'), { className: 'ern-muster', textContent: 'Platzhalter' }));
        l.after(f);
      }
    }
  }

  // eigene Ausblendungen
  function hideCss() {
    const p = page();
    const list = (gm(K_HIDE, []) || []).filter((h) => !h.page || h.page === p);
    return list.map((h) => `${h.sel} { display: none !important; }`).join('\n');
  }
  let styleEl = null;
  function applyStyles() {
    const css = (gm(K_ON, true) ? DESIGN + LEISTE_CSS + OPA_CSS : '') + '\n' + hideCss();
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
      // Absender: mit Tooltip-Bild, sonst (ohne Bild) der Link mit Geschlechts-Klasse
      const sender = title.querySelector('a[data-ttip]') || title.querySelector('a.mann, a.frau, a.paar, a.transsexuell, a[href^="profil.php"]');
      if (sender) {
        const src = avatarOf(sender) || ersatz(geschlecht(sender.className));
        if (src) {
          const img = document.createElement('img');
          img.className = 'ern-av' + (src.startsWith('/content/') ? '' : ' ern-ersatz'); img.loading = 'lazy'; img.alt = ''; img.src = src;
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
    GM_registerMenuCommand('Dunkles Design an/aus', () => { gs(K_ON, !gm(K_ON, true)); applyStyles(); try { spalteLinks(); leiste(); if (!gm(K_ON, true)) document.getElementById('ern-status')?.remove(); else profilStatus(); } catch (e) { /* egal */ } });
  } catch (e) { /* ohne Menü */ }

  // ------------------------------------------------------------------ 1b. Spalte links (Mitglieder online + echte Amateure)
  // Alles in #widescreen0 vor "private Erotikbilder" (Onlineliste, Filter, "Mitglied anzeigen") und #widescreen2 kommen in
  // eine eigene Spalte ganz links; die Erotikbilder bleiben in #widescreen0 und rutschen nach oben. Design aus: zurueck.
  function spalteLinks() {
    const ws0 = document.getElementById('widescreen0');
    const ws2 = document.getElementById('widescreen2');
    const lb = document.getElementById('leftblock');
    if (!ws0 || !lb) return;
    let links = document.getElementById('ern-links');
    if (gm(K_ON, true)) {
      if (links) return;
      links = document.createElement('div');
      links.id = 'ern-links';
      links.className = 'r_one';
      const ol = document.createElement('div');
      ol.className = 'ern-ol';
      const bilder = ws0.querySelector(':scope > .widescreenlinktitle');
      while (ws0.firstChild && ws0.firstChild !== bilder) ol.appendChild(ws0.firstChild);
      links.appendChild(ol);
      if (ws2) links.appendChild(ws2);
      lb.parentNode.insertBefore(links, lb);
    } else if (links) {
      const ol = links.querySelector(':scope > .ern-ol');
      if (ol) ws0.prepend(...ol.childNodes);
      if (ws2) document.body.appendChild(ws2);
      links.remove();
    }
  }

  // ------------------------------------------------------------------ Start
  function run() {
    applyStyles();
    try { spalteLinks(); } catch (e) { console.warn('[eroNity-SC]', e); }
    try { leiste(); } catch (e) { console.warn('[eroNity-SC]', e); }
    try { profilStatus(); } catch (e) { console.warn('[eroNity-SC]', e); }
    try { if (document.querySelector('.single_pn_box')) inbox(); } catch (e) { console.warn('[eroNity-SC]', e); }
    try { opaPlatzhalter(); } catch (e) { console.warn('[eroNity-SC]', e); }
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
