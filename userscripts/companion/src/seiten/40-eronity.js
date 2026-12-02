  // =====================================================================
  // Seitenmodul eroNity (bis 0.8.14 eigenes Skript „eroNity Redesign“, 0.4.1)
  // =====================================================================
  // 0. Navigationsleiste unter dem Banner (wie JOYclub), Brief + eigenes Bild mit Menü rechts im Banner
  // 1. Dunkles Design, Spalte links (Mitglieder online, echte Amateure), Inhalt breit
  // 2. Posteingang: Profilbild neben dem Absender, Aktionen direkt in der Zeile
  // 3. Ausblenden nach Wahl (Tampermonkey-Menü)
  // 4./5. Opa-Schutz, Fickliste, Quallen-Scan, „Wollen mich ficken“
  SC.seite('eronity', 'eroNity', (host) => /(^|\.)eronity\.com$/.test(host), function () {
    if (window.top !== window) return;
    // Umzug aus dem alten Einzelskript: es legt seine Werte (ern_*) einmal in localStorage ab
    try {
      const alt = localStorage.getItem('sc_umzug_eronity');
      if (alt) {
        const d = JSON.parse(alt) || {};
        for (const [k, v] of Object.entries(d)) if (/^ern_/.test(k) && SC.gm(k, undefined) === undefined) SC.gs(k, v);
        localStorage.removeItem('sc_umzug_eronity');
      }
    } catch (e) { /* egal */ }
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
      #thebody #ern-me { position: absolute !important; right: 12px !important; top: 0 !important; bottom: 0 !important; transform: none !important; display: flex !important;
        align-items: center !important; gap: 14px !important; font: 17px Roboto, Arial, sans-serif !important; z-index: 2147483000 !important; }
      #thebody #ern-me .ern-brief { position: relative !important; display: flex !important; color: #fff !important; text-decoration: none !important; padding: 4px !important; }
      #thebody #ern-me .ern-brief svg { width: 34px !important; height: 34px !important; fill: #fff !important; }
      #thebody #ern-me .ern-badge { position: absolute !important; top: -4px !important; right: -8px !important; min-width: 20px !important; height: 20px !important; padding: 0 5px !important;
        border-radius: 10px !important; background: #faa900 !important; color: #000 !important; font: 700 13px/20px Roboto, Arial, sans-serif !important; text-align: center !important; box-sizing: border-box !important; }
      #thebody #ern-me .ern-ich { display: flex !important; align-items: center !important; gap: 10px !important; padding: 4px 12px 4px 4px !important; border-radius: 8px !important;
        background: rgba(30,31,35,.88) !important; border: 1px solid #3a3d44 !important; cursor: pointer !important; color: #fff !important; font-weight: 700 !important; user-select: none !important; }
      #thebody #ern-me .ern-ich img, #thebody #ern-me .ern-ich .ern-init { width: 54px !important; height: 54px !important; border-radius: 6px !important; object-fit: cover !important; }
      #thebody #ern-me .ern-ich img.ern-ersatz { object-fit: contain !important; background: #2a2d33 !important; }
      #thebody #ern-me .ern-ich .ern-init { display: flex !important; align-items: center !important; justify-content: center !important; background: #3a3d44 !important; font-size: 24px !important; }
      #thebody #ern-me .ern-ich .ern-pfeil { transition: transform .15s !important; display: inline-flex !important; }
      #thebody .ern-pfeil-svg { flex: none !important; vertical-align: middle !important; margin-left: 6px !important; transition: transform .15s !important; }
      #thebody #ern-me .ern-pfeil .ern-pfeil-svg { margin-left: 0 !important; }
      #thebody #ern-bar .ern-mehr > a { display: inline-flex !important; align-items: center !important; }
      #thebody #ern-bar .ern-mehr:hover .ern-pfeil-svg { transform: rotate(180deg) !important; }
      #thebody #ern-me.ern-offen .ern-ich .ern-pfeil { transform: rotate(180deg) !important; }
      #thebody #ern-me.ern-gast { gap: 10px !important; }
      #thebody #ern-me .ern-gast-btn { display: inline-flex !important; align-items: center !important; height: 40px !important; padding: 0 18px !important; border-radius: 8px !important;
        background: rgba(60,62,68,.92) !important; color: #fff !important; font: 700 16px Roboto, Arial, sans-serif !important; text-decoration: none !important; border: 1px solid #4a4d55 !important; }
      #thebody #ern-me .ern-gast-btn:hover { background: #4a4d55 !important; }
      #thebody #ern-me .ern-dd { display: none !important; position: fixed !important; z-index: 2147483000 !important; overflow-y: auto !important; top: calc(100% + 6px) !important; right: 0 !important; min-width: 240px !important;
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

    // Aufklapp-Pfeil wie bei JOYclub: schlanker Winkel, dreht sich beim Öffnen nach oben
    const PFEIL_SVG = (h) => `<svg class="ern-pfeil-svg" viewBox="0 0 24 24" width="${h}" height="${h}" aria-hidden="true"><path d="M5.5 9l6.5 6.5L18.5 9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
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
      const mehrA = link('Mehr', '#');
      mehrA.insertAdjacentHTML('beforeend', PFEIL_SVG(16));
      mehr.appendChild(mehrA);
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
      if (!nick) {
        const gast = document.createElement('div');
        gast.id = 'ern-me';
        gast.className = 'ern-gast';
        for (const [t, h, cls] of [['Registrieren', 'join.php', 'ern-gast-btn'], ['Login', 'login.php', 'ern-gast-btn ern-gast-login']]) {
          const a = document.createElement('a'); a.href = h; a.className = cls; a.textContent = t; gast.appendChild(a);
        }
        head1.appendChild(gast);
        return;
      }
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
      ich.append(init, Object.assign(document.createElement('span'), { textContent: nick }), Object.assign(document.createElement('span'), { className: 'ern-pfeil', innerHTML: PFEIL_SVG(20) }));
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
      // 0.8.15: Menü schwebt über allem (fest am Bildschirm, vorher lagen Teile der Seite wie „EroMatch“ darüber)
      ich.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const auf = me.classList.toggle('ern-offen');
        if (auf) { const r = ich.getBoundingClientRect(); menu.style.setProperty('top', Math.round(r.bottom + 6) + 'px', 'important'); menu.style.setProperty('right', Math.round(document.documentElement.clientWidth - r.right) + 'px', 'important'); menu.style.setProperty('max-height', `calc(100vh - ${Math.round(r.bottom + 16)}px)`, 'important'); }
      });
      window.addEventListener('scroll', () => me.classList.remove('ern-offen'), { passive: true });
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
      // Geschlecht je Konto: nach einem Kontowechsel immer neu nachsehen (Opa- oder Oma-Schutz)
      if (c && c.nick === nick && Date.now() - c.at < 864e5 && ichTyp(nick)) return;
      try {
        const h = await fetch('profil.php?n=' + encodeURIComponent(nick), { credentials: 'same-origin' }).then((r) => r.text());
        const d = new DOMParser().parseFromString(h, 'text/html');
        const img = d.querySelector('.content_box img.gallerythumbnail');
        // eigenes Geschlecht merken (Männerprofil: Oma-Schutz)
        try { const lab = [...d.querySelectorAll('.content_box .labelfont')].find((y) => y.textContent.trim() === 'Geschlecht'); const ty = lab && lab.nextElementSibling ? typCode(lab.nextElementSibling.textContent) : ''; if (ty) ichTypSetzen(nick, ty); } catch (e) { /* egal */ }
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
      `${OPA_G()}</svg>`;
    // Symbole wie auf poppen.de: Figur mit Stift (Einstellungen) und Figur im Kreis (Schalter; an = mit Schrägstrich)
    const PEN_PATH_E = 'M21.988 2.514C21.14 1.698 19.395.258 18.273.057c-1.873-.328-3.069.826-4.222 1.938-1.82 1.758-3.62 3.6-5.365 5.38-2.19 2.244-4.455 4.553-6.794 6.734-.836.922-.846 1.673-.857 2.626 0 .202 0 .403-.01.625-.053 1.165-.085 2.542 0 3.908.116 1.99.687 2.541 2.74 2.658A42 42 0 0 0 6.326 24c.836 0 1.661-.021 2.392-.074.952-.064 1.534-.307 2.158-.868 2.074-1.885 4.085-3.993 6.032-6.026 2.064-2.16 4.19-4.395 6.413-6.375 1.069-.964 1.63-2.001 1.65-3.092.032-1.906-1.565-3.707-2.973-5.051zm-1.778 8.672-9.789 9.732-.127-.052c-1.598-2.097-3.576-4.078-6.2-6.238l9.745-9.838c.37.138 2.074 1.494 2.54 1.896 1.249 1.112 2.35 2.33 3.196 3.516l.137.2s.085.107.138.17c.106.127.423.52.37.604zM15.194 3.52a7 7 0 0 1 .444-.52c1.037-1.111 1.937-1.408 2.847-.931.444.233 1.185.826 1.735 1.302l.477.435c.846.815 2.18 2.53 2.338 3.61.127.9-.624 1.578-1.29 2.182-.075.064-.149.138-.223.201l-1.714-2.181c-1.45-1.567-2.91-2.88-4.487-4.024a.6.6 0 0 0-.138-.074zM8.982 22.062h-.37c-1.418.074-2.89.127-4.318.064-.074 0-.137-.021-.211-.032-.074-.021-.149-.032-.223-.043h-.306c-.35.022-.604.022-.635-.137-.106-2.298-.117-4.183-.011-5.93.064.042.148.106.275.211 1.905 1.515 3.556 3.145 5.185 5.126l.096.116s.042.053.084.096c.212.243.36.413.445.53h-.01Z';
    const OPA_STIFT_SVG = (h) => `<span style="position:relative;display:inline-flex;vertical-align:-3px;margin-right:6px;width:${h}px;height:${h}px;justify-content:center">` +
      `<svg viewBox="0 0 640 1280" width="${h / 2}" height="${h}" fill="currentColor">${OPA_G()}</svg>` +
      `<svg viewBox="0 0 25 24" width="${Math.round(h * 0.62)}" height="${Math.round(h * 0.62)}" style="position:absolute;right:-3px;bottom:-2px;overflow:visible"><path d="${PEN_PATH_E}" fill="none" stroke="#24262b" stroke-width="5" stroke-linejoin="round"/><path d="${PEN_PATH_E}" fill="currentColor"/></svg></span>`;
    const SCHUTZ_SVG = (h) => `<svg viewBox="0 0 1600 1600" width="${h}" height="${h}" fill="currentColor" style="vertical-align:-3px;margin-right:6px"><circle cx="800" cy="800" r="735" stroke="currentColor" stroke-width="120" fill="none"/>` +
      `<g transform="translate(506,226) scale(0.9)">${OPA_G()}</g>${R.isOn() ? '<line x1="280" y1="1320" x2="1320" y2="280" stroke="currentColor" stroke-width="120" stroke-linecap="round"/>' : ''}</svg>`;
    // eigenes Männerprofil: Oma-Schutz (Symbol und Texte), wie bei JOYclub
    const OMA_PARTS = '<circle cx="9.6" cy="9.2" r="3.3"/><circle cx="15.2" cy="12.4" r="5"/><path d="M8.4 16.2 C5.6 19.6 5.8 26 8.2 32 L4.6 53 L22.8 53 L19 33 C20.6 29 21 24.6 19.2 20.4 C16.6 17.2 12.2 15.4 8.4 16.2Z"/><path d="M17.4 21.6 C20.6 23.4 23.2 26 25.4 29.2 L23.8 30.4 C21.4 28 19 26 16.4 24.6Z"/><path d="M24.8 29.6 L24.8 62" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/><path d="M24.8 29.6 C24.8 26.4 28.8 26.4 28.8 29.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/><rect x="9.6" y="52" width="3.2" height="9" rx="1"/><rect x="14.6" y="52" width="3.2" height="9" rx="1"/><path d="M8.2 60 h5.6 v2.6 h-6.6 z"/><path d="M13.6 60 h6 v2.6 h-6 z"/>';
    // 0.8.15: eigenes Geschlecht je Konto (vorher eins für alle – nach einem Kontowechsel stand im Männerprofil weiter „Opa“)
    const ichTyp = (nick) => { const m = SC.gm('ern_ich_typen', {}) || {}; return m[nk(nick || ichNick())] || ''; };
    const ichMann = () => ichTyp() === 'm';
    function ichTypSetzen(nick, ty) {
      const m = SC.gm('ern_ich_typen', {}) || {};
      const k = nk(nick);
      if (!k || m[k] === ty) return;
      const warMann = m[k] === 'm';
      m[k] = ty; SC.gs('ern_ich_typen', m);
      // Symbole und Menü sind schon gezeichnet: bei Wechsel zwischen Opa und Oma einmal neu laden
      if (warMann !== (ty === 'm') && nk(nick) === nk(ichNick())) setTimeout(() => location.reload(), 300);
    }
    const OPA_G = () => (ichMann() ? `<g transform="scale(20)">${OMA_PARTS}</g>` : `<g transform="translate(0,1280) scale(0.1,-0.1)"><path d="${OPA_PATH}"/></g>`);
    const omaT = (s) => (ichMann() ? String(s).replace(/Opa-(Scan|Schutz|Liste)/g, 'Oma-$1').replace(/blockierte Opas/g, 'blockierte Omas') : String(s));
    function omaTexte() {
      if (!ichMann()) return;
      for (const root of document.querySelectorAll('[id^="ern"], [class*="ern-"]')) {
        if (root.closest('input,textarea') || root.__ernOma === root.textContent) continue;
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (/Opa/.test(n.nodeValue)) { const v = omaT(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
        for (const e of [root, ...root.querySelectorAll('[title]')]) { const ti = e.getAttribute && e.getAttribute('title'); if (ti && /Opa/.test(ti)) e.setAttribute('title', omaT(ti)); }
        root.__ernOma = root.textContent;
      }
      if (/Opa/.test(document.title)) document.title = omaT(document.title);
    }
    // "Opa mit Lupe" (Mitgliedersuche)
    const OPA_LUPE_SVG = (s) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" style="fill:currentColor;flex:none" aria-hidden="true"><defs><mask id="ernml" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">` +
      '<rect width="24" height="24" fill="white"/><circle cx="15.5" cy="15" r="6.6" fill="black"/><line x1="18.81" y1="18.31" x2="21.8" y2="21.6" stroke="black" stroke-width="4.9" stroke-linecap="round"/></mask></defs>' +
      `<g mask="url(#ernml)"><svg x="0" y="0" width="12" height="24" viewBox="0 0 640 1280">${OPA_G()}</svg></g>` +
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
      d.className = 'ern-toast';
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
    // ein Opa-Scan fuer alles: Quellen und Probelauf/Blockieren waehlt erst das Popup (scanPopup, Abschnitt 5)
    function opaScanFrage() { scanPopup(); }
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
      // 1. Banner: Opa-Symbol links vom Brief schaltet den Opa-Schutz an/aus (aus = blass)
      const z = document.createElement('a');
      z.href = '#';
      z.className = 'ern-opa-zahl';
      z.innerHTML = `<b>${OPA_SVG(26)}</b>`; // ohne Zahl: die wird zu gross
      const malen = () => { const an = R.isOn(); z.style.setProperty('opacity', an ? '1' : '.45', 'important'); z.title = omaT(an ? 'Opa-Schutz aktiv – Klick schaltet aus' : 'Opa-Schutz aus – Klick schaltet ein'); };
      malen();
      z.addEventListener('click', (e) => { e.preventDefault(); R.setOn(!R.isOn()); malen(); toastErn(omaT(R.isOn() ? 'Opa-Schutz aktiv' : 'Opa-Schutz aus – nichts wird automatisch gesperrt')); setTimeout(() => location.reload(), 900); });
      me.prepend(z);
      // 2. Menue am Avatar: Opa-Schutz an/aus, Einstellungen, Opa-Scan
      const dd = me.querySelector('.ern-dd');
      const raus = [...dd.querySelectorAll('a')].pop();
      const trenn = raus && raus.previousElementSibling;
      const vor = trenn && trenn.classList.contains('ern-trenn') ? trenn : raus;
      const gehe = (ziel) => () => { location.href = ziel; };
      // Fickliste und Opa-Scan direkt unter „Mein Profil“, Opa-Schutz als erster Unterpunkt von „Einstellungen“;
      // an/aus nur noch über das Symbol in der Leiste; Quallen nur für Moppel-Liebhaber
      const eintrag = (text, tun, fl, cls) => {
        const a = link(text, '#', cls);
        // Symbol abgesetzt HINTER dem Text (eroNity); auf den anderen Plattformen davor
        const ico = document.createElement('span');
        ico.className = 'ern-dd-ico';
        ico.style.cssText = 'display:inline-flex;align-items:center;margin-left:10px;vertical-align:-3px';
        ico.innerHTML = fl === 'stift' ? OPA_STIFT_SVG(16) : fl === 2 ? QUALLE_SVG(16) : fl ? FL_SVG(16, true) : OPA_SVG(14, ' style="fill:currentColor"');
        ico.querySelectorAll('svg').forEach((x) => { x.style.setProperty('margin', '0', 'important'); x.style.setProperty('vertical-align', 'middle', 'important'); });
        a.appendChild(ico);
        a.addEventListener('click', (e) => { e.preventDefault(); me.classList.remove('ern-offen'); tun(); });
        return a;
      };
      const oben = [...dd.querySelectorAll(':scope > a:not(.ern-sub)')];
      const profil = oben.find((a) => /^profil\.php/.test(a.getAttribute('href') || ''));
      const neu = [eintrag('Fickliste', gehe(SEITE_FL), 1)];
      if (moppelAn()) neu.push(eintrag(quallenName() + '-Liste', gehe(SEITE_QU), 2));
      neu.push(eintrag('Opa-Scan', opaScanFrage));
      if (profil) profil.after(...neu); else dd.prepend(...neu);
      const einst = oben.find((a) => /^settings\.php$/.test(a.getAttribute('href') || ''));
      const schutz = eintrag('Opa-Schutz', gehe(SEITE_OPA), 'stift', 'ern-sub');
      if (einst) einst.after(schutz); else dd.insertBefore(schutz, vor);
      // Quallen-Suche ist (wie auf poppen.de) ein an-/abwählbarer Teil des Opa-Scans; „Gedächtnis exportieren“ nur in den Einstellungen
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
      // 6. Mitglieder: Schilder mit echten Daten setzt schilderSetzen() (Abschnitt 6)
      // 7. fremdes Profil: Leiste mit Einstufung und Knoepfen
      if (datei === 'profil.php') {
        const nick = (document.querySelector('#idlogin .logincheck a[href^="profil.php"]')?.textContent || '').trim();
        const n = new URLSearchParams(location.search).get('n');
        const h3 = [...document.querySelectorAll('.content_box h3')].find((h) => n && h.textContent.trim().startsWith(n));
        if (n && n !== nick && h3) {
          const l = document.createElement('div');
          l.className = 'ern-opa-profil';
          l.innerHTML = `<span style="color:#ef6c00;display:inline-flex">${OPA_SVG(22)}</span>`;
          const info = profilLesen() || {};
          const alter = String(info.alter || '').split('/').map(Number).filter(Boolean);
          const st = alter.length && info.typ ? einstufen(info.typ, alter, 'suche') : null;
          const ign = ignoriert()[nk(n)];
          const grund = schutzGrund(n);
          const wl = !!grund;
          const aufListe = aufNamensliste(n);
          if (ign) l.append(schild(OPA_FARBE.rot, 'blockiert'), Object.assign(document.createElement('span'), { textContent: 'steht auf Deiner eroNity-Ignore-Liste' }));
          else if (wl) { const w = schild('#ffffff', grund); w.style.setProperty('color', '#000', 'important'); l.append(w, Object.assign(document.createElement('span'), { textContent: (st ? `${st.label} \u00b7 ${alter.join('/')} \u2013 ` : '') + 'wird nie blockiert' })); }
          else if (st) l.append(schild(st.ign ? OPA_FARBE.rot : st.farbe, `${st.label} \u00b7 ${alter.join('/')}`), Object.assign(document.createElement('span'), { textContent: st.ign ? 'w\u00fcrde blockiert: \u201eIgnorieren ab\u201c erreicht' : 'unter der Grenze' }));
          else l.append(Object.assign(document.createElement('span'), { textContent: info.typ ? 'Profiltyp nicht eingeteilt' : 'Alter unbekannt' }));
          const frei = SC.gm(K_BLOCK_FREI, true) !== false;
          const bk = opaKnopf('Blockieren');
          bk.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (frei && !ign && !wl) blockStarten([{ n }], true); }, true);
          if (!frei || ign || wl) { bk.style.setProperty('opacity', '.45', 'important'); bk.title = ign ? 'schon blockiert' : wl ? `geschützt (${grund})` : 'Blockieren ist noch nicht freigegeben'; }
          const wlk = opaKnopf(aufListe ? 'Von der Whitelist nehmen' : 'Auf die Whitelist');
          wlk.addEventListener('click', (e) => {
            e.preventDefault(); e.stopImmediatePropagation();
            const s = R.load();
            const namen = ((s.whitelist && s.whitelist.names) || []).filter((x) => nk(x && (x.n || x)) !== nk(n));
            if (!aufListe) namen.push({ n, at: Date.now(), pf: 'eronity' });
            R.patch({ 'whitelist.names': namen });
            toastErn(aufListe ? `${n} ist nicht mehr auf der Whitelist` : `${n} steht jetzt auf der Whitelist`);
            setTimeout(() => location.reload(), 900);
          }, true);
          l.append(bk, wlk);
          // Fickliste/Kontakte noch nicht bekannt (erster Besuch): nachsehen und bei Schutz neu zeichnen
          if (!wl && !ign) schutzlistenAktuell().then(() => { if (aufWhitelist(n)) location.reload(); }).catch(() => {});
          (h3.closest('.ern-kopf') || h3).after(l);
          // Fickliste: eroNity kennt "hatten schon Sex" (angezeigt als "haben schon miteinander gefickt" (Beziehungsstatus Sexpartner in den Kontakten) -> zaehlt als gefickt
          const gefickt = [...document.querySelectorAll('.content_box .h5box')].some((b) => /hatten schon Sex|haben schon miteinander gefickt/.test(b.textContent) && b.textContent.includes(nick));
          const f = document.createElement('div');
          f.className = 'ern-opa-profil ern-fl-profil';
          f.innerHTML = `<span style="display:inline-flex">${FL_SVG(26, gefickt, gefickt ? '#e01b1b' : '#c9cbd1')}</span>`;
          const fk = (text, tun) => { const b = document.createElement('a'); b.href = '#'; b.className = 'ern-opa-btn'; b.innerHTML = FL_SVG(16, true); b.appendChild(Object.assign(document.createElement('span'), { textContent: text })); b.addEventListener('click', (e) => { e.preventDefault(); (tun || muster)(e); }); return b; };
          // Auswahl wie bei JOYclub: "Ficken? ▾" mit den vier Zustaenden
          const wahl = document.createElement('span');
          wahl.className = 'ern-fl-wahl';
          const wk = fk(gefickt ? 'Gefickt \u25be' : 'Ficken? \u25be', (e) => { e.stopPropagation(); wahl.classList.toggle('ern-offen'); });
          const menue = document.createElement('div');
          menue.className = 'ern-fl-menue';
          for (const [t2, voll, farbe] of [['Will ich ficken', false, '#c9cbd1'], ['Gefickt', true, '#e01b1b'], ['Nein, danke!', false, '#8a8f94'], ['Nie wieder!', true, '#c9cbd1']]) {
            const a = document.createElement('a');
            a.href = '#';
            a.innerHTML = FL_SVG(16, voll, farbe);
            a.append(t2);
            const code = { 'Will ich ficken': 'want', 'Gefickt': 'done', 'Nein, danke!': 'no', 'Nie wieder!': 'never' }[t2];
            a.addEventListener('click', async (e) => {
              e.preventDefault(); wahl.classList.remove('ern-offen');
              try {
                await flStatus(n, code); toastErn(`Fickliste: ${n} \u2192 ${t2}`); flStand();
                document.dispatchEvent(new CustomEvent('sc-fickliste', { detail: JSON.stringify({ nick: n, status: code }) }));
              } catch (err) { toastErn(err.message); }
            });
            menue.appendChild(a);
          }
          wahl.append(wk, menue);
          document.addEventListener('click', () => wahl.classList.remove('ern-offen'));
          const oeffnen = fk('Fickliste', () => { location.href = SEITE_FL; });
          const standText = Object.assign(document.createElement('span'), { textContent: '\u2026' });
          f.append(standText, wahl, oeffnen);
          l.after(f);
          // Stand aus der gemeinsamen Fickliste; "haben schon miteinander gefickt" zaehlt als gefickt
          const flStand = async () => {
            try {
              let r = flPerson(await flAlle(), n);
              if (gefickt && (!r || !r.status)) { await flStatus(n, 'done', 'eroNity: \u201ehaben schon miteinander gefickt\u201c'); r = flPerson(await flAlle(), n); }
              const s2 = r && r.status;
              standText.textContent = s2 ? FL_STATUS[s2] + (gefickt && s2 === 'done' ? ' (eroNity: \u201ehaben schon miteinander gefickt\u201c)' : '') : 'Nicht auf der Fickliste';
              wk.querySelector('span').textContent = (s2 ? FL_STATUS[s2] : 'Ficken?') + ' \u25be';
              f.querySelector('span').innerHTML = FL_SVG(26, s2 === 'done' || s2 === 'never', s2 === 'done' ? '#e01b1b' : '#c9cbd1');
            } catch (e) { standText.textContent = 'Fickliste nicht lesbar'; }
          };
          flStand();
          // P6 Companion hat die Person markiert: anbieten, sie von der Fickliste zu nehmen
          document.addEventListener('p6c-markiert', async (e) => {
            let d = {};
            try { d = JSON.parse(e.detail || '{}'); } catch (err) { return; }
            if (nk(d.nick) !== nk(n)) return;
            try {
              const r = flPerson(await flAlle(), n);
              if (!r || !r.status) return;
              if (!confirm(`${n} steht auf der Fickliste (${FL_STATUS[r.status]}). Von der Fickliste nehmen?`)) return;
              await flStatus(n, null, 'in P6 Companion markiert'); toastErn(`Fickliste: ${n} entfernt`); flStand();
            } catch (err) { toastErn(err.message); }
          });
        }
      }
    }

    // ------------------------------------------------------------------ 6. Opa-Schutz und Fickliste mit Leben (Swinger Companion 0.8.15)
    // Regeln: gemeinsam (SC.Regeln). Alter: aus „Alle Mitglieder“ (amateure.php, Alter steht in der Liste) und aus
    // Profilen, die man selbst öffnet – gemerkt in ern_mitglieder { nick(klein): [Typ, Alter(e), Tag, Nick] }.
    // Ignore-Liste: ignore.php (eroNity „Mitglied blocken“), gemerkt in ern_ignoriert. Blockieren: erst nach Freigabe.
    const R = SC.Regeln;
    const K_MIT = 'ern_mitglieder';
    const K_IGN = 'ern_ignoriert';
    const K_SCAN = 'ern_oscan';
    const K_TREFFER = 'ern_oscan_treffer';
    const K_BLOCK_FREI = 'ern_block_frei';   // 0.8.15: freigegeben (Probelauf-Treffer am 01.12.2026 geprüft); false = gesperrt
    const QUELLEN_E = [['interaktionen', 'Interaktionen', 'Posteingang, Fans, Ereignisse'], ['party', 'Events', ''], ['gruppen', 'Gruppen', ''], ['suche', 'Mitgliedersuche', 'auch „Alle Mitglieder“ und Online-Liste']];
    const TYPEN_E = [['m', 'Mann'], ['w', 'Frau'], ['p', 'Paar'], ['ts', 'Transsexuell'], ['tv', 'Transvestit']];
    const STUFE_FARBE = [null, '#43a047', '#ffb74d', '#ef6c00'];
    const heute = () => Math.floor(Date.now() / 864e5);
    const nk = (n) => String(n || '').trim().toLowerCase();
    const ichNick = () => (document.querySelector('#idlogin .logincheck a[href^="profil.php"]')?.textContent || '').trim();
    function typCode(t) {
      t = String(t || '').toLowerCase();
      if (/paar/.test(t)) return 'p';
      if (/transsex/.test(t)) return 'ts';
      if (/transvest/.test(t)) return 'tv';
      if (/frau/.test(t)) return 'w';
      if (/mann/.test(t)) return 'm';
      return '';
    }
    // ---- Gedächtnis
    let mitCache = null;
    const mitglieder = () => mitCache || (mitCache = SC.gm(K_MIT, {}) || {});
    let mitTimer = 0;
    function merken(nick, typ, alter) {
      if (!nick || !typ || !alter) return;
      const m = mitglieder();
      const alt = m[nk(nick)];
      const neu = [typ, String(alter), heute(), nick];
      if (alt && alt[0] === neu[0] && alt[1] === neu[1] && alt[2] === neu[2]) return;
      m[nk(nick)] = neu;
      clearTimeout(mitTimer); mitTimer = setTimeout(() => SC.gs(K_MIT, mitglieder()), 400);
    }
    function wissen(nick) {
      const e = mitglieder()[nk(nick)];
      if (!e) return null;
      const alter = String(e[1]).split('/').map(Number).filter(Boolean);
      const jahre = Math.floor((heute() - e[2]) / 365.25);   // seitdem gealtert
      return { typ: e[0], alter: alter.map((a) => a + jahre), tag: e[2] };
    }
    const ignoriert = () => SC.gm(K_IGN, {}) || {};
    // ---- Einstufung nach den gemeinsamen Regeln
    function einstufen(typ, alter, quelle, s = R.load()) {
      const g = ['m', 'w', 'p'].find((k) => (s.groups[k].types || [k]).includes(typ));
      if (!g || !alter || !alter.length) return null;
      const G = s.groups[g];
      const key = s.expert && s.expert.sharedLimits ? 'global' : quelle;
      const lim = (src) => ((src && (src[key] || src.global)) || [99, 99, 100]);
      let stufe, ign;
      const auswerten = (a, l) => ({ st: a <= l[0] ? 1 : a <= l[1] ? 2 : 3, ign: l[2] < R.AGE_AUS && a >= l[2] });
      if (g === 'p' && alter.length > 1) {
        const [w, m] = [auswerten(alter[0], lim(G.separate ? G.srcW : G.src)), auswerten(alter[1], lim(G.separate ? G.srcM : G.src))];
        const einer = G.coupleMode !== 'all';
        stufe = einer ? Math.max(w.st, m.st) : Math.min(w.st, m.st);
        ign = einer ? (w.ign || m.ign) : (w.ign && m.ign);
      } else {
        const r = auswerten(alter[0], lim(G.src));
        stufe = r.st; ign = r.ign;
      }
      const lab = (G.labels || R.DEFAULTS.groups[g].labels)[(stufe - 1) * 2];
      return { g, stufe, ign: ign && !!G.ignore, sichtbar: !!G.visual, label: lab, farbe: STUFE_FARBE[stufe] };
    }
    // Nie einstufen oder blockieren (wie auf xHamster „immer ausgenommen“): ich selbst, Whitelist, Kontakte (Freundschaft)
    // und alle Personen der Fickliste (auch mit gleichem Nick auf einer anderen Plattform)
    function aufNamensliste(nick, s = R.load()) {
      const n = nk(nick);
      const wl = s.whitelist || {};
      return !!n && ((wl.names || []).some((x) => nk(x && (x.n || x)) === n) || (wl.prefixes || []).some((p) => p && n.startsWith(nk(p))));
    }
    function schutzGrund(nick, s = R.load()) {
      const n = nk(nick);
      if (!n) return '';
      if (n === nk(ichNick())) return 'Du selbst';
      if (aufNamensliste(nick, s)) return 'Whitelist';
      if ((SC.gm('ern_fl_nicks', {}) || {})[n]) return 'Fickliste';
      if ((SC.gm('ern_kontakte', {}) || {})[n]) return 'Kontakt';
      if (p6Nicks()[n]) return 'P6';
      return '';
    }
    // P6 Companion (eigenes Userscript): seine markierten eroNity-Nicks stehen im localStorage der Seite
    function p6Nicks() { try { return JSON.parse(localStorage.getItem('p6c_nicks') || '{}') || {}; } catch (e) { return {}; } }
    const aufWhitelist = (nick, s) => !!schutzGrund(nick, s);
    // Zwischenspeicher: Nicks der Fickliste (alle Plattformen) und eroNity-Kontakte
    async function flNicksMerken() {
      const m = {};
      for (const r of await flAlle()) for (const x of [r.main, ...(r.profiles || [])]) { const n = x && (x.nick || x.name); if (n && !/\.(php|html?)$/i.test(n)) m[nk(n)] = 1; }
      SC.gs('ern_fl_nicks', m); SC.gs('ern_fl_nicks_at', Date.now());
      return m;
    }
    async function kontakteMerken() {
      const m = {};
      for (let start = 0, i = 0; i < 50; i++, start += 20) {
        const d = new DOMParser().parseFromString(await fetch('mycontacts.php' + (start ? '?start=' + start : ''), { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
        const neu = [...d.querySelectorAll('.content_box .UniversialBox_type_user .UniversialBox_title a[href^="profil.php"]')].map((a) => nk(a.textContent)).filter((n) => n && !m[n]);
        neu.forEach((n) => { m[n] = 1; });
        if (!neu.length || !d.querySelector('.content_box a[href*="mycontacts.php"][href*="start="]')) break;
        await SC.sleep(800);
      }
      SC.gs('ern_kontakte', m); SC.gs('ern_kontakte_at', Date.now());
      return m;
    }
    async function schutzlistenAktuell(max = 10 * 60000) {
      const jobs = [];
      if (Date.now() - (SC.gm('ern_fl_nicks_at', 0) || 0) > max) jobs.push(flNicksMerken().catch(() => {}));
      if (Date.now() - (SC.gm('ern_kontakte_at', 0) || 0) > Math.max(max, 6 * 3600000)) jobs.push(kontakteMerken().catch(() => {}));
      await Promise.all(jobs);
    }
    // ---- Listen lesen: „Alle Mitglieder“ und andere Listen mit „Mann, 38“
    const ALTER_RE = /(Mann|Frau|Paar(?: schwul| lesbisch)?|Transvestit|Transsexuell)\s*,\s*(\d{2})(?:\s*[/&+]\s*(\d{2}))?/;
    function listeLesen(doc) {
      const out = [];
      for (const a of doc.querySelectorAll('.content_box a[href^="profil.php?n="]')) {
        const row = a.closest('.row, .listing');
        if (!row || row.dataset.ernGelesen) continue;
        const m = ALTER_RE.exec(row.textContent);
        if (!m) continue;
        const nick = a.textContent.trim();
        const typ = typCode(m[1]);
        const alter = m[3] ? `${m[2]}/${m[3]}` : m[2];
        out.push({ nick, typ, alter });
      }
      return out;
    }
    // ---- Ignore-Liste (ignore.php)
    async function ignoreAbgleichen() {
      const d = new DOMParser().parseFromString(await fetch('ignore.php', { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
      const liste = {};
      for (const del of d.querySelectorAll('.content_box a[href*="job=igdel"]')) {
        const id = (/ignored_user=(\d+)/.exec(del.getAttribute('href')) || [])[1] || '';
        let box = del;
        let a = null;
        for (let i = 0; i < 5 && box && !a; i++) { box = box.parentElement; a = box && box.querySelector('a[href^="profil.php?n="]'); }
        const nick = a ? a.textContent.trim() : '';
        if (nick) liste[nk(nick)] = { nick, id, at: Date.now() };
      }
      SC.gs(K_IGN, liste);
      SC.gs('ern_ign_at', Date.now());
      return liste;
    }
    function ignoreBeiBedarf() {
      if (Date.now() - (SC.gm('ern_ign_at', 0) || 0) > 30 * 60000) ignoreAbgleichen().catch(() => {});
    }
    // ---- Schilder an Mitgliedern (echte Daten)
    function schildFuer(nick, quelle) {
      const ign = ignoriert()[nk(nick)];
      const w = wissen(nick);
      const st = w ? einstufen(w.typ, w.alter, quelle) : null;
      if (ign) return { farbe: OPA_FARBE.rot, text: (w ? w.alter.join('/') + ' · ' : '') + 'blockiert', kreuz: true, st };
      if (!st || !st.sichtbar) return null;
      const grund = schutzGrund(nick);
      if (grund) return { farbe: '#ffffff', text: grund, fg: '#000', st };
      return { farbe: st.ign ? OPA_FARBE.rot : st.farbe, text: `${st.label} · ${w.alter.join('/')}${st.ign ? ' · zu alt' : ''}`, kreuz: false, st };
    }
    function schilderSetzen() {
      if (!gm(K_ON, true) || !R.isOn()) return;
      // Posteingang
      for (const box of document.querySelectorAll('.single_pn_box:not([data-ern-schild])')) {
        const a = box.querySelector('.pn_title a[href^="profil.php"], .pn_title a.mann, .pn_title a.frau, .pn_title a.paar');
        if (!a) continue;
        box.dataset.ernSchild = '1';
        const s = schildFuer(a.textContent.trim(), 'interaktionen');
        if (!s) continue;
        box.style.setProperty('outline', `2px solid ${s.farbe}`, 'important');
        const sch = schild(s.farbe, s.text);
        if (s.fg) sch.style.setProperty('color', s.fg, 'important');
        a.after(sch);
        if (s.kreuz) { const av = box.querySelector('.ern-av'); if (av) { const w = document.createElement('span'); w.style.cssText = 'position:relative;display:inline-flex;flex:none'; av.before(w); w.appendChild(av); kreuz(w); } }
      }
      // Online-Listen: Symbol in Stufenfarbe vor dem Namen
      for (const a of document.querySelectorAll('a.olist:not([data-ern-schild])')) {
        a.dataset.ernSchild = '1';
        const s = schildFuer(a.textContent.trim(), 'suche');
        if (!s) continue;
        const i = document.createElement('span');
        i.style.cssText = `color:${s.farbe === '#ffffff' ? '#ddd' : s.farbe};display:inline-flex;vertical-align:-2px;margin-right:4px`;
        i.title = 'Opa-Schutz: ' + s.text;
        i.innerHTML = OPA_SVG(14);
        a.prepend(i);
        if (s.kreuz) a.style.setProperty('text-decoration', 'line-through', 'important');
      }
      // Kacheln (Dates, Events, Gruppen, Ereignisse) und Fans-Karten
      for (const it of document.querySelectorAll('.content_box .mod_userbox_item:not([data-ern-schild]), .content_box .UniversialBox_type_user:not([data-ern-schild]), .ern-fan:not([data-ern-schild])')) {
        it.dataset.ernSchild = '1';
        const a = it.matches('a.ern-fan') ? it : it.querySelector('a[href^="profil.php?n="]');
        if (!a) continue;
        const nick = it.matches('a.ern-fan') ? it.querySelector('b')?.textContent.trim() : a.textContent.trim();
        const s = schildFuer(nick, it.matches('a.ern-fan') ? 'interaktionen' : 'suche');
        if (!s) continue;
        it.style.setProperty('outline', `2px solid ${s.farbe}`, 'important');
        const sch = schild(s.farbe, s.text);
        if (s.fg) sch.style.setProperty('color', s.fg, 'important');
        if (it.matches('a.ern-fan')) { sch.style.cssText += ';position:absolute;top:6px;left:6px;z-index:5'; it.style.position = 'relative'; it.prepend(sch); } else it.prepend(sch);
        if (s.kreuz) kreuz(it);
      }
    }
    // Listen mit Alter (Alle Mitglieder u. a.) beim Ansehen merken
    function listeMerken() {
      for (const x of listeLesen(document)) merken(x.nick, x.typ, x.alter);
    }
    // eigenes oder fremdes Profil: Typ und Alter aus den Profilangaben
    function profilLesen() {
      if (location.pathname !== '/profil.php') return null;
      const n = new URLSearchParams(location.search).get('n');
      const wert = (l) => { const x = [...document.querySelectorAll('.content_box .labelfont')].find((y) => y.textContent.trim() === l); return x && x.nextElementSibling ? x.nextElementSibling.textContent.trim() : ''; };
      const typ = typCode(wert('Geschlecht'));
      const alter = (wert('Alter').match(/\d{2}/g) || []).join('/');
      const groesse = +(wert('Grösse').match(/\d{3}/) || [0])[0] || +(wert('Größe').match(/\d{3}/) || [0])[0];
      const gewicht = +(wert('Gewicht').match(/\d{2,3}/) || [0])[0];
      if (n && typ && alter) merken(n, typ, alter);
      if (n && typ && nk(n) === nk(ichNick())) ichTypSetzen(n, typ);
      return { nick: n, typ, alter, groesse, gewicht, koerper: wert('Körperbau') };
    }

    // ---- Opa-Scan über „Alle Mitglieder“ (Probelauf; Blockieren erst nach Freigabe)
    let scanLaeuft = false;
    let scanStopp = false;   // Stopp-Knopf in diesem Tab
    function scanStand() { return SC.gm(K_SCAN, null); }
    function scanPanel(text, fertig) {
      let p = document.getElementById('ern-scan-panel');
      if (!p) {
        p = el('div', { id: 'ern-scan-panel' });
        document.body.append(p);
      }
      p.replaceChildren(...[el('span', { html: OPA_SVG(20) }), el('span', { text }),
        fertig ? knopf('Treffer', { tun: () => { trefferPopup(); } }) : knopf('Stopp', { tun: () => { scanStopp = true; const st = scanStand(); if (st) { st.running = false; st.why = 'angehalten'; SC.gs(K_SCAN, st); } } }),
        fertig ? el('a', { href: '#', text: '✕', onclick: (e) => { e.preventDefault(); p.remove(); } }) : null].filter(Boolean));
    }
    async function opaScanStarten(modus, quellen = { alle: true }) {
      scanStopp = false;
      const st = { running: true, modus, start: 0, seiten: 0, gesehen: 0, treffer: 0, at: Date.now(), tab: SC.TAB_ID, why: '',
        alle: quellen.alle !== false, phase: quellen.alle !== false ? 'alle' : 'qu',
        qu: quellen.quallen ? { schritte: quSchritte(R.load()), i: 0, start: 0, cry: '', max: 0, gefunden: 0, neu: 0, mi: 0, gemessen: 0, mess: null } : null };
      SC.gs(K_SCAN, st);
      SC.gs(K_TREFFER, []);
      try { await ignoreAbgleichen(); } catch (e) { /* weiter mit altem Stand */ }
      await schutzlistenAktuell(0);   // Fickliste und Kontakte frisch: die werden nie Treffer
      opaScanLauf();
    }
    async function opaScanLauf() {
      if (scanLaeuft) return;
      let st = scanStand();
      if (!st || !st.running) return;
      if (st.tab !== SC.TAB_ID && Date.now() - (st.puls || 0) < 30000) return;   // läuft in einem anderen Tab
      scanLaeuft = true;
      st.tab = SC.TAB_ID;
      try {
        const s = R.load();
        let max = st.max || 0;
        while (st.running && st.alle !== false && st.phase !== 'qu') {
          // angehalten (Knopf hier oder in einem anderen Tab, gespeicherter Stand gelöscht)? Erst prüfen, dann schreiben
          const jetzt = scanStand();
          if (scanStopp || !jetzt || !jetzt.running) { st.running = false; st.why = (jetzt && jetzt.why) || 'angehalten'; break; }
          st.puls = Date.now(); SC.gs(K_SCAN, st);
          scanPanel(`Opa-Scan (${st.modus === 'block' ? 'Blockieren' : 'Probelauf'}): Seite ${st.seiten + 1}${max ? ' von ' + max : ''} · ${st.gesehen} gesehen · ${st.treffer} Treffer`);
          const html = await fetch(`amateure.php?start=${st.start}`, { credentials: 'same-origin' }).then((r) => r.text());
          const d = new DOMParser().parseFromString(html, 'text/html');
          if (!max) {
            const starts = [...d.querySelectorAll('.content_box a[href*="start="]')].map((a) => +(/start=(\d+)/.exec(a.getAttribute('href')) || [0, 0])[1]);
            max = st.max = Math.floor(Math.max(0, ...starts) / 50) + 1;
          }
          const liste = listeLesen(d);
          if (!liste.length) break;
          const ign = ignoriert();
          const treffer = SC.gm(K_TREFFER, []) || [];
          for (const x of liste) {
            merken(x.nick, x.typ, x.alter);
            st.gesehen++;
            const e = einstufen(x.typ, String(x.alter).split('/').map(Number), 'suche', s);
            if (!e || !e.ign || aufWhitelist(x.nick, s) || ign[nk(x.nick)]) continue;
            treffer.push({ n: x.nick, t: x.typ, a: x.alter, l: e.label });
            st.treffer++;
          }
          SC.gs(K_TREFFER, treffer);
          st.seiten++; st.start += 50;
          const neu = scanStand();
          if (neu && !neu.running) { st.running = false; st.why = neu.why || 'angehalten'; break; }
          if (st.seiten >= max) break;
          await SC.sleep(1500 + Math.random() * 2000);
        }
        // Quallen-Suche als letzte Quelle (wie die XXL-Suche auf poppen.de)
        if (st.running && st.qu) { st.phase = 'qu'; SC.gs(K_SCAN, st); await quallenPhase(st); }
        if (st.running) { st.running = false; st.why = 'fertig'; }
        if (st.why === 'fertig' && st.modus === 'block') setTimeout(() => blockStarten(SC.gm(K_TREFFER, []) || []), 500);
        st.ende = Date.now();
        SC.gs(K_SCAN, st);
        SC.gs(K_MIT, mitglieder());
        scanPanel(omaT(`Opa-Scan ${st.why}: ${st.gesehen} gesehen, ${st.treffer} Treffer`) + (st.qu ? ` · ${quallenName()}: ${st.qu.gefunden} gefunden (${st.qu.neu} neu), ${st.qu.gemessen} vermessen` : ''), true);
      } catch (e) {
        st.running = false; st.why = 'Fehler: ' + e.message; SC.gs(K_SCAN, st);
        scanPanel('Opa-Scan abgebrochen: ' + e.message, true);
      } finally { scanLaeuft = false; }
    }
    // ---- Medien der Fickliste (wie auf poppen.de und xHamster): Vorschaubild, Bilder und Videos der eroNity-Profile
    // Sammeln: je Person höchstens einmal am Tag – Galerien (amateurpics.php → gallery.php) und Videos (uservideos.php → video.php),
    // jeweils nur, wenn die Seite wirklich dieser Person gehört (Name in der Überschrift). Nie etwas entfernen.
    // Senden: eroNity schickt seine Bilder und Videos selbst an Home Assistant (Video-Adressen tragen eine Zeit und
    // werden direkt vor dem Senden frisch geholt); das JOYclub-Skript lässt pf „eronity“ aus.
    const M_DONE = 'ern_media_done', M_WAIT = 'ern_media_wait', M_SCAN = 'ern_media_scan', M_THUMB = 'ern_media_thumb';
    const mLock = () => { const l = SC.gm('ern_media_lock', null); return !l || l.tab === SC.TAB_ID || Date.now() - l.at > 120000; };
    const mLockSetzen = () => SC.gs('ern_media_lock', { tab: SC.TAB_ID, at: Date.now() });
    const absUrl = (u) => new URL(u, location.origin).href;
    const ernDoc = async (u) => new DOMParser().parseFromString(await fetch(u, { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
    const ernProfil = (rec) => [rec.main, ...(rec.profiles || [])].find((x) => x && x.pf === 'eronity' && !x.dead && x.nick);
    const gehoert = (d, nick) => [...d.querySelectorAll('.content_box h1 a[href^="profil.php?n="]')].some((a) => nk(a.textContent) === nk(nick));
    function b64Bytes(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
    async function verkleinern(url, max = 150) {
      const blob = await fetch(url, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); });
      const bm = await createImageBitmap(blob);
      const f = Math.min(1, max / Math.max(bm.width, bm.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bm.width * f)); c.height = Math.max(1, Math.round(bm.height * f));
      c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82);
    }
    async function flPut(v, rev) {
      const r = await SC.SH.call('put', { s: 'fick', v, expect: rev || 0, by: { pf: 'eronity', ver: SC.VER, acc: ichNick() } });
      return r && r.ok;
    }
    async function medienSammeln(rec) {
      const p = ernProfil(rec);
      if (!p) return;
      const nick = p.nick;
      const have = new Set((rec.pics || []).map((x) => x.k));
      const neu = [];
      let erstesBild = '';
      // Galerien (eine Galerie = ein Upload mit einem oder mehreren Bildern)
      const gids = new Set();
      let seite = await ernDoc('amateurpics.php?n=' + encodeURIComponent(nick));
      const weitere = [...new Set([...seite.querySelectorAll('.content_box a[href*="amateurpics.php"][href*="start="]')].map((a) => a.getAttribute('href')))].slice(0, 30);
      const sammle = (d) => d.querySelectorAll('.content_box a[href*="gallery.php?id="]').forEach((a) => { const m = /gallery\.php\?id=(\d+)/.exec(a.getAttribute('href')); if (m) gids.add(m[1]); });
      sammle(seite);
      for (const u of weitere) { await SC.sleep(1200 + Math.random() * 1500); sammle(await ernDoc(u)); }
      for (const gid of gids) {
        if ([...have].some((k) => k.startsWith('eronity-' + gid + '-'))) { if (!erstesBild) erstesBild = (rec.pics || []).find((x) => x.k.startsWith('eronity-' + gid + '-'))?.src || ''; continue; }
        await SC.sleep(1200 + Math.random() * 1500);
        const d = await ernDoc('gallery.php?id=' + gid);
        if (!gehoert(d, nick)) continue;
        // Bilder liegen als /content/galleries/…/<id>-<n>.jpg oder hinter pic.php?pic=<Schlüssel> (Schlüssel kann sich ändern:
        // beim Senden wird die Galerie dann neu gelesen)
        [...d.querySelectorAll('.content_box img.thumbnailingallery')].forEach((im, i) => {
          const src = im.getAttribute('src') || '';
          if (!/\/content\/galleries\/|pic\.php\?pic=/.test(src)) return;
          const k = 'eronity-' + gid + '-' + (i + 1);
          if (!erstesBild) erstesBild = absUrl(src);
          if (have.has(k)) return;
          have.add(k);
          neu.push({ k, src: absUrl(src), pf: 'eronity', at: Date.now(), gid, i });
        });
      }
      // Videos
      const vs = await ernDoc('uservideos.php?n=' + encodeURIComponent(nick));
      const vids = [...new Set([...vs.querySelectorAll('.content_box a[href*="video.php?id="]')].map((a) => (/[?&]id=(\d+)/.exec(a.getAttribute('href')) || [])[1]).filter(Boolean))];
      for (const vid of vids) {
        const k = 'eronity-v' + vid;
        if (have.has(k)) continue;
        await SC.sleep(1200 + Math.random() * 1500);
        const d = await ernDoc('video.php?id=' + vid);
        if (!gehoert(d, nick) || !d.querySelector('video source[src*=".mp4"], video[src*=".mp4"]')) continue;
        have.add(k);
        neu.push({ k, src: '', pf: 'eronity', at: Date.now(), v: 1, vid });
      }
      // Vorschaubild: Profilbild (sonst erstes Galeriebild); bei eroNity als Hauptprofil oder ohne Bild, höchstens wöchentlich
      const profs = [rec.main, ...(rec.profiles || [])].filter(Boolean);
      let thumb = '';
      const tm = SC.gm(M_THUMB, {}) || {};
      if ((!rec.thumb || SC.vorrangPf(profs) === 'eronity') && Date.now() - (tm[rec.id] || 0) > 7 * 864e5) {
        try {
          const pd = await ernDoc('profil.php?n=' + encodeURIComponent(nick));
          const av = pd.querySelector('.content_box img.gallerythumbnail');
          const u = av && /\/content\//.test(av.getAttribute('src') || '') ? absUrl(av.getAttribute('src')) : erstesBild;
          if (u) thumb = await verkleinern(u);
        } catch (e) { /* ohne Vorschaubild */ }
        tm[rec.id] = Date.now(); SC.gs(M_THUMB, tm);
      }
      if (!neu.length && (!thumb || thumb === rec.thumb)) return;
      for (let i = 0; i < 3; i++) {
        const cur = (await flAlle()).find((r) => r.id === rec.id);
        if (!cur) return;
        const v = R.clone(cur);
        const da = new Set((v.pics || []).map((x) => x.k));
        v.pics = (v.pics || []).concat(neu.filter((x) => !da.has(x.k)));   // nie entfernen
        if (thumb) v.thumb = thumb;
        if (await flPut(v, cur.rev)) { if (neu.length) toastErn(`Fickliste: ${neu.length} Bilder/Videos von ${nick} übernommen`); return; }
      }
    }
    async function medienSenden() {
      if (!SC.haAdresse(SC.haUrl())) return;
      const t0 = Date.now();
      const done = new Set(SC.gm(M_DONE, []) || []);
      const wait = SC.gm(M_WAIT, {}) || {};
      const frage = (obj) => SC.haFrage(SC.haUrl(), obj);
      // Home Assistant kennt die Person unter der ID der Fickliste (manchmal ohne Vorsilbe)
      const mitPid = async (rec, fn) => { let last = { ok: false, error: 'unknown picture' }; for (const pid of [...new Set([rec.id, String(rec.id).replace(/^[a-z]+:/i, '')])]) { last = await fn(pid); if (last.ok || !/unknown picture/.test(last.error || '')) return last; } return last; };
      for (const rec of await flAlle()) {
        for (const p of rec.pics || []) {
          if (Date.now() - t0 > 240000) return;
          if (!p || p.pf !== 'eronity' || !p.k || p.off || done.has(p.k) || (wait[p.k] && Date.now() - wait[p.k] < 3600000)) continue;
          mLockSetzen();
          let ok = false, why = '';
          try {
            if (!p.v) {
              const holen = (u) => fetch(u, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); });
              let blob = await holen(p.src).catch(() => null);
              if ((!blob || !/^image\//.test(blob.type)) && p.gid) {
                const gd = await ernDoc('gallery.php?id=' + p.gid);
                const im = [...gd.querySelectorAll('.content_box img.thumbnailingallery')][p.i || 0];
                if (im) blob = await holen(absUrl(im.getAttribute('src')));
              }
              if (!blob || !/^image\//.test(blob.type)) throw new Error('Bild nicht ladbar');
              const mime = /^image\//.test(blob.type) ? blob.type : 'image/jpeg';
              const data = b64Bytes(new Uint8Array(await blob.arrayBuffer()));
              const r = await mitPid(rec, (pid) => frage({ kind: 'pic', pid, k: p.k, mime, data }));
              ok = !!r.ok; why = r.error || '';
            } else {
              // frische Adresse aus der Videoseite (sie trägt eine Zeit)
              const d = await ernDoc('video.php?id=' + p.vid);
              const q = d.querySelector('video source[src*=".mp4"], video[src*=".mp4"]');
              if (!q) throw new Error('keine Video-Adresse');
              const buf = new Uint8Array(await fetch(absUrl(q.getAttribute('src')), { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }));
              let pid = '';
              const rr = await mitPid(rec, async (x) => { const r = await frage({ kind: 'vidresume', pid: x, k: p.k }); if (r.ok) pid = x; return r; });
              if (!rr.ok) throw new Error(rr.error || 'abgelehnt');
              const PART = 5 << 20, resume = Number(rr.next) || 0;
              for (let off = 0, i = 0; off < buf.length; off += PART, i++) {
                if (i < resume) continue;
                const last = off + PART >= buf.length;
                const r = await frage({ kind: 'vidpart', pid, k: p.k, i, last, mime: 'video/mp4', data: b64Bytes(buf.subarray(off, off + PART)) });
                if (!r.ok) throw new Error(r.error || 'Video abgelehnt');
                if (last) ok = true;
              }
            }
          } catch (e) { why = String((e && e.message) || e); }
          if (ok) { done.add(p.k); delete wait[p.k]; SC.gs(M_DONE, [...done].slice(-20000)); }
          else { wait[p.k] = Date.now(); if (why && !/unknown picture/.test(why)) console.warn('[eroNity-SC] Medien an Home Assistant', p.k, why); }
          SC.gs(M_WAIT, wait);
          await SC.sleep(800);
        }
      }
    }
    let medienBusy = false, medienTimer = 0;
    async function medienLauf() {
      if (medienBusy || !mLock()) return;
      medienBusy = true;
      try {
        const scan = SC.gm(M_SCAN, {}) || {};
        const due = (await flAlle()).filter((r) => ernProfil(r) && Date.now() - (scan[r.id] || 0) > 24 * 3600000);
        if (due.length) {
          mLockSetzen();
          scan[due[0].id] = Date.now(); SC.gs(M_SCAN, scan);
          try { await medienSammeln(due[0]); } catch (e) { console.warn('[eroNity-SC] Medien sammeln', e); }
        }
        await medienSenden();
      } finally { medienBusy = false; }
    }
    function medienStart() {
      if (medienTimer || window.top !== window) return;
      medienTimer = setInterval(() => { medienLauf().catch(() => {}); }, 5 * 60000);
      setTimeout(() => { medienLauf().catch(() => {}); }, 20000);
    }
    // ---- Quallen-Suche (Teil des Opa-Scans, nur für Moppel-Liebhaber)
    // Mitgliedersuche mit Körperbau Mollig (10) / Übergewichtig (11), je Frauen und Paare, bis „Ignorieren ab“ − 1.
    // eroNity zeigt höchstens 1000 Treffer (100 Seiten à 10): größere Suchen werden nach Alter geteilt.
    // Danach (Schalter „selbst vermessen“) jedes Profil einmal aufrufen: BMI aus Grösse/Gewicht, sonst Stufe laut Körperbau.
    const K_QU = 'ern_quallen';    // { nick klein: { n, t, a, ort, img, kb, bmi, paar, vm, first, at } }
    const quallen = () => SC.gm(K_QU, {}) || {};
    const QU_SEX = { w: 'Frau', p: 'Paar' };
    const QU_KB = { 10: 'Mollig', 11: 'Übergewichtig' };
    function quStufe(x, s = R.load()) {
      const b = (s.moppel && s.moppel.bmi) || [30, 35, 40];
      if (x.bmi) return x.bmi >= b[2] ? 3 : x.bmi >= b[1] ? 2 : x.bmi >= b[0] ? 1 : 0;
      return x.kb === 11 ? 2 : x.kb === 10 ? 1 : 0;
    }
    function quSchritte(s) {
      const out = [];
      for (const t of ['w', 'p']) {
        const G = s.groups[t];
        const lim = (s.expert && s.expert.sharedLimits ? G.src.global : G.src.suche) || G.src.interaktionen || [99, 99, 100];
        const bis = G.ignore && lim[2] < 100 ? Math.max(18, lim[2] - 1) : 99;
        for (const kb of [10, 11]) out.push({ t, kb, von: 18, bis });
      }
      return out;
    }
    function quListe(d) {
      const out = [];
      for (const b of d.querySelectorAll('.content_box .UniversialBox_type_user')) {
        const a = b.querySelector('.UniversialBox_title a[href^="profil.php"]');
        if (!a) continue;
        const wert = (l) => { const x = [...b.querySelectorAll('.mod_userbox_label')].find((y) => y.textContent.trim() === l); return x && x.nextElementSibling ? x.nextElementSibling.textContent.trim() : ''; };
        const im = b.querySelector('img.thumbnail');
        const img = (im && im.getAttribute('src')) || '';
        // „Ort“ ist auf eroNity das Land, „Region“ das Bundesland, „Stadt“ die Stadt
        out.push({ n: a.textContent.trim(), a: wert('Alter'), ort: wert('Stadt'), rg: wert('Region'), land: wert('Ort'), img: /\/content\//.test(img) ? img : '' });
      }
      return out;
    }
    const quHalt = (st) => { const j = scanStand(); if (scanStopp || !j || !j.running) { st.running = false; st.why = (j && j.why) || 'angehalten'; return true; } return false; };
    async function quallenPhase(st) {
      const q = st.qu;
      const db = quallen();
      const name = quallenName();
      while (q.i < q.schritte.length) {
        if (quHalt(st)) return;
        st.puls = Date.now(); SC.gs(K_SCAN, st);
        const sch = q.schritte[q.i];
        scanPanel(`${name}-Suche: ${QU_SEX[sch.t]}, ${QU_KB[sch.kb]}, ${sch.von}–${sch.bis} Jahre · Seite ${q.start / 10 + 1}${q.max ? ' von ' + (q.max / 10 + 1) : ''} · ${q.gefunden} gefunden (${q.neu} neu)`);
        let html;
        if (!q.start || !q.cry) {
          const fd = new URLSearchParams();
          fd.append('job', 'search'); fd.append('search_sex[]', QU_SEX[sch.t]); fd.append('country', 'DE'); fd.append('search_bodytype', String(sch.kb));
          fd.append('search_s_age_min', String(sch.von)); fd.append('search_s_age_max', String(sch.bis));
          html = await fetch('search.php', { method: 'POST', credentials: 'same-origin', body: fd }).then((r) => r.text());
        } else html = await fetch(`search.php?start=${q.start}&cryget=${encodeURIComponent(q.cry)}`, { credentials: 'same-origin' }).then((r) => r.text());
        const d = new DOMParser().parseFromString(html, 'text/html');
        if (!q.start) {
          const links = [...d.querySelectorAll('.content_box a[href*="start="][href*="cryget="]')].map((a) => a.getAttribute('href'));
          q.cry = links.length ? decodeURIComponent((/cryget=([^&]+)/.exec(links[0]) || [])[1] || '') : '';
          q.max = Math.max(0, ...links.map((h) => +(/start=(\d+)/.exec(h) || [0, 0])[1]));
          // mehr als 1000 Treffer: Altersspanne teilen, sonst fehlen welche
          if (q.max >= 990 && sch.bis > sch.von) {
            const mitte = Math.floor((sch.von + sch.bis) / 2);
            q.schritte.splice(q.i, 1, Object.assign({}, sch, { bis: mitte }), Object.assign({}, sch, { von: mitte + 1 }));
            q.cry = ''; q.max = 0;
            SC.gs(K_SCAN, st);
            await SC.sleep(1500 + Math.random() * 2000);
            continue;
          }
        }
        const jetzt = Date.now();
        for (const x of quListe(d)) {
          const k = nk(x.n);
          const alt = db[k];
          if (!alt) q.neu++;
          q.gefunden++;
          const altOrt = alt && alt.ort && !/^(Deutschland|Österreich|Oesterreich|Schweiz)$/i.test(alt.ort) ? alt.ort : '';
          db[k] = Object.assign({}, alt || { first: jetzt }, { n: x.n, t: sch.t, a: x.a || (alt && alt.a) || '', ort: x.ort || altOrt, rg: x.rg || (alt && alt.rg) || '', land: x.land || (alt && alt.land) || '', img: x.img || (alt && alt.img) || '', kb: Math.max(sch.kb, (alt && alt.kb) || 0), at: jetzt });
          merken(x.n, sch.t, x.a);
        }
        SC.gs(K_QU, db);
        if (!q.cry || q.start >= q.max) { q.i++; q.start = 0; q.cry = ''; q.max = 0; } else q.start += 10;
        SC.gs(K_SCAN, st);
        await SC.sleep(1500 + Math.random() * 2000);
      }
      // selbst vermessen: jedes Profil einmal (erneut nach 90 Tagen)
      if (SC.gm('ern_vermessen', true) === false) return;
      if (!q.mess) { q.mess = Object.keys(db).filter((k) => !db[k].vm || Date.now() - db[k].vm > 90 * 864e5); q.mi = 0; SC.gs(K_SCAN, st); }
      while (q.mi < q.mess.length) {
        if (quHalt(st)) return;
        st.puls = Date.now(); SC.gs(K_SCAN, st);
        const k = q.mess[q.mi];
        const x = db[k];
        scanPanel(`${name}-Suche: vermessen ${q.mi + 1} von ${q.mess.length} · ${q.gemessen} mit BMI`);
        if (x) {
          try {
            const pd = new DOMParser().parseFromString(await fetch('profil.php?n=' + encodeURIComponent(x.n), { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
            const wert = (l) => { const y = [...pd.querySelectorAll('.content_box .labelfont')].find((z) => z.textContent.trim() === l); return y && y.nextElementSibling ? y.nextElementSibling.textContent : ''; };
            const hs = (wert('Grösse') || wert('Größe')).match(/\d{3}/g) || [], ws = wert('Gewicht').match(/\d{2,3}/g) || [];
            const bmis = hs.map((h, i) => (ws[i] && +h >= 120 && +h <= 230 ? +ws[i] / ((+h / 100) ** 2) : 0)).filter((b) => b > 10 && b < 120);
            x.vm = Date.now();
            if (bmis.length) { x.bmi = Math.round(Math.max(...bmis) * 10) / 10; x.paar = bmis.length > 1; q.gemessen++; }
          } catch (e) { /* nächstes Profil */ }
          if (q.mi % 5 === 4) SC.gs(K_QU, db);
        }
        q.mi++;
        SC.gs(K_SCAN, st);
        await SC.sleep(1500 + Math.random() * 2000);
      }
      SC.gs(K_QU, db);
    }
    // Treffer mit den heutigen Regeln und Schutzlisten neu prüfen (Einstellungen können sich seit dem Scan geändert haben)
    function nochTreffer(x, s = R.load()) {
      if (!x || !x.n || aufWhitelist(x.n, s) || ignoriert()[nk(x.n)]) return null;
      const w = wissen(x.n);
      const typ = (w && w.typ) || x.t, alter = w ? w.alter : String(x.a || '').split('/').map(Number).filter(Boolean);
      const e = typ && alter && alter.length ? einstufen(typ, alter, 'suche', s) : null;
      return e && e.ign ? Object.assign({}, x, { t: typ, l: e.label }) : null;
    }
    function trefferPopup() {
      const s0 = R.load();
      const t = (SC.gm(K_TREFFER, []) || []).map((x) => nochTreffer(x, s0)).filter(Boolean);
      const st = scanStand() || {};
      const tab = el('div', { style: 'max-height:50vh;overflow:auto' }, ...t.slice(0, 500).map((x) => el('div', { style: 'display:grid;grid-template-columns:1fr 90px 120px;gap:8px;padding:3px 0;border-bottom:1px solid #2e3036' },
        el('a', { href: 'profil.php?n=' + encodeURIComponent(x.n), text: x.n, target: '_blank' }), el('span', { text: `${({ m: 'Mann', w: 'Frau', p: 'Paar', ts: 'Trans', tv: 'Transvestit' })[x.t] || x.t}, ${x.a}` }), el('span', { text: x.l }))));
      const frei = SC.gm(K_BLOCK_FREI, true) !== false;
      popup(`Opa-Scan: ${t.length} Treffer`, [
        el('p', { class: 'ern-s-intro', text: `${st.gesehen || 0} Mitglieder gesehen${st.ende ? ' bis ' + new Date(st.ende).toLocaleString('de-DE') : ''}. Diese Treffer würden blockiert – nach den heutigen Regeln geprüft: „Ignorieren ab“ erreicht, nicht auf Whitelist, Fickliste oder Kontaktliste, noch nicht blockiert.${(SC.gm(K_TREFFER, []) || []).length > t.length ? ` ${(SC.gm(K_TREFFER, []) || []).length - t.length} Treffer des Scans fallen inzwischen weg.` : ''}` }),
        t.length ? tab : grau('Keine Treffer.'),
        frei ? null : el('p', { class: 'ern-scan-hinweis', text: 'Blockieren ist noch gesperrt: erst wenn Du die Treffer geprüft und freigegeben hast.' }),
      ], [knopf('Schließen', { tun: () => document.querySelector('.ern-pop-hg')?.remove() }), knopf(`Treffer blockieren (${t.length})`, { aus: !frei || !t.length, rot: true, tun: () => { document.querySelector('.ern-pop-hg')?.remove(); blockStarten(t); } })]);
    }

    // ---- Blockieren über eroNitys „Mitglied blocken“ (ignore.php): Grund bleibt leer (ihn sähe die ignorierte Person)
    const K_BQ = 'ern_block_queue';     // [{ n, a, l }] noch zu blockieren
    const K_BST = 'ern_block_stand';    // { running, done, fail, start, puls, tab, why, fehler }
    let bqLaeuft = false;
    let bqStopp = false;
    async function blockiere(nick) {
      const h = await fetch('ignore.php', { credentials: 'same-origin' }).then((r) => r.text());
      const d = new DOMParser().parseFromString(h, 'text/html');
      const f = d.querySelector('.content_box form[action="ignore.php"], .content_box form');
      const tok = f && f.querySelector('input[name="csrf_token"]');
      if (!f || !tok) throw new Error('Formular „Mitglied blocken“ nicht gefunden (abgemeldet?)');
      const fd = new FormData();
      fd.append('job', (f.querySelector('input[name="job"]') || {}).value || 'ignoreuser');
      fd.append('csrf_token', tok.value);
      fd.append('username', nick);
      fd.append('reason', '');
      const h2 = await fetch('ignore.php', { method: 'POST', body: fd, credentials: 'same-origin' }).then((r) => r.text());
      const d2 = new DOMParser().parseFromString(h2, 'text/html');
      const drin = [...d2.querySelectorAll('.content_box a[href*="job=igdel"]')].some((del) => {
        let b = del; let a = null;
        for (let i = 0; i < 5 && b && !a; i++) { b = b.parentElement; a = b && b.querySelector('a[href^="profil.php?n="]'); }
        return a && nk(a.textContent) === nk(nick);
      });
      const meldung = (d2.querySelector('.content_box .tellerror, .content_box .tellinfo, .content_box .tellhint, .content_box .tellok') || {}).textContent || '';
      // Erfolg: Name steht in der Liste (erste Seite) oder eroNity meldet Erfolg ohne Fehlermeldung (lange, geblätterte Listen)
      const ok = drin || (!!d2.querySelector('.content_box .tellok') && !d2.querySelector('.content_box .tellerror'));
      if (!ok) return { ok: false, msg: meldung.replace(/\s+/g, ' ').trim().slice(0, 160) || 'nicht in der Liste' };
      const ign = ignoriert(); ign[nk(nick)] = { nick, at: Date.now(), von: 'eronity-sc' }; SC.gs(K_IGN, ign);
      return { ok: true };
    }
    function blockPanel(text, fertig) {
      let p = document.getElementById('ern-scan-panel');
      if (!p) { p = el('div', { id: 'ern-scan-panel' }); document.body.append(p); }
      p.replaceChildren(...[el('span', { html: OPA_SVG(20) }), el('span', { text }),
        fertig ? el('a', { href: '#', text: '✕', onclick: (e) => { e.preventDefault(); p.remove(); } })
          : knopf('Stopp', { tun: () => { bqStopp = true; const st = SC.gm(K_BST, null); if (st) { st.running = false; st.why = 'angehalten'; SC.gs(K_BST, st); } } })].filter(Boolean));
    }
    async function blockStarten(liste, einzeln) {
      await schutzlistenAktuell(0);
      const ign = ignoriert();
      const s0 = R.load();
      // aus einem Scan: nur, wer nach den heutigen Regeln noch Treffer ist; einzeln (Profil): nur Schutzlisten
      const q = liste.filter((x) => x && x.n && !ign[nk(x.n)] && !aufWhitelist(x.n, s0) && (einzeln || nochTreffer(x, s0)));
      if (!q.length) { toastErn('Niemand zu blockieren'); return; }
      const std = (q.length * 3.75 / 3600);
      const zu = popup(omaT(`${q.length} Mitglieder blockieren?`), [
        el('p', { class: 'ern-s-intro', text: `Das Skript trägt sie nacheinander bei eroNity unter „Mitglied blocken“ ein, mit Pausen von 2–5 Sekunden – das dauert etwa ${std < 1 ? (Math.ceil(std * 60) === 1 ? 'eine Minute' : Math.ceil(std * 60) + ' Minuten') : std.toFixed(1).replace('.', ',') + ' Stunden'}. Der Grund bleibt leer (den würde die blockierte Person sehen). Anhalten jederzeit mit „Stopp“; nach einem Neuladen geht es weiter.` }),
        el('p', { class: 'ern-s-intro', text: 'Zurücknehmen geht einzeln in der Ignore-Liste (Kontakte › Ignoriert).' }),
      ], [knopf('Abbrechen', { tun: () => zu() }), knopf('Blockieren', { rot: true, tun: () => {
        zu();
        SC.gs(K_BQ, q.map((x) => (einzeln ? Object.assign({}, x, { e: 1 }) : x)));
        SC.gs(K_BST, { running: true, done: 0, fail: 0, start: Date.now(), tab: SC.TAB_ID, why: '', gesamt: q.length });
        bqStopp = false;
        blockLauf();
      } })]);
    }
    async function blockLauf() {
      if (bqLaeuft) return;
      let st = SC.gm(K_BST, null);
      if (!st || !st.running) return;
      if (st.tab !== SC.TAB_ID && Date.now() - (st.puls || 0) < 30000) return;
      bqLaeuft = true; st.tab = SC.TAB_ID;
      try {
        let fehlerFolge = 0;
        while (true) {
          const jetzt = SC.gm(K_BST, null);
          if (bqStopp || !jetzt || !jetzt.running) { st.running = false; st.why = (jetzt && jetzt.why) || 'angehalten'; break; }
          const q = SC.gm(K_BQ, []) || [];
          if (!q.length) { st.running = false; st.why = 'fertig'; break; }
          const x = q[0];
          // inzwischen geschützt (Fickliste, Kontakt, Whitelist)? auslassen
          if (aufWhitelist(x.n) || (!x.e && !nochTreffer(x))) { SC.gs(K_BQ, q.slice(1)); st.gesamt = Math.max(0, (st.gesamt || 0) - 1); continue; }
          st.puls = Date.now(); SC.gs(K_BST, st);
          blockPanel(omaT(`Opa-Schutz blockiert: ${st.done + 1} von ${st.gesamt || st.done + q.length}${st.fail ? ` · ${st.fail} Fehler` : ''} · ${x.n}`));
          let r;
          try { r = await blockiere(x.n); } catch (e) { r = { ok: false, msg: e.message, hart: true }; }
          if (r.ok) { st.done++; fehlerFolge = 0; } else {
            st.fail++; fehlerFolge++; st.fehler = `${x.n}: ${r.msg}`;
            // gleich der erste scheitert, das Formular fehlt oder dreimal hintereinander: anhalten statt weiterzuhämmern
            if (r.hart || fehlerFolge >= 3 || st.done === 0) { st.running = false; st.why = 'angehalten nach Fehler: ' + st.fehler; SC.gs(K_BQ, q); break; }
          }
          SC.gs(K_BQ, q.slice(1));
          SC.gs(K_BST, st);
          await SC.sleep(2000 + Math.random() * 3000);
        }
      } finally {
        st.ende = Date.now(); SC.gs(K_BST, st); bqLaeuft = false;
        blockPanel(omaT(`Opa-Schutz: ${st.done} blockiert${st.fail ? `, ${st.fail} Fehler` : ''} – ${st.why}`), true);
        if (/Fehler/.test(st.why)) toastErn(st.why);
      }
    }

    // ---- Fickliste (gemeinsame Ablage „fick“)
    const FL_STATUS = { want: 'Will ich', done: 'Gefickt', no: 'Nein, danke!', never: 'Nie wieder!' };
    const flId = (nick) => 'er:' + nk(nick);
    const flUrl = (nick) => location.origin + '/profil.php?n=' + encodeURIComponent(nick);
    const istEr = (pr, nick) => !!pr && pr.pf === 'eronity' && nk(pr.nick) === nk(nick);
    async function flAlle() { return ((await SC.SH.call('all', { s: 'fick' })) || []).filter((x) => x && !x.deleted); }
    function flFinden(liste, nick) { return liste.find((r) => istEr(r.main, nick) || (r.profiles || []).some((x) => istEr(x, nick))) || null; }
    // gleicher Nick auf einer anderen Plattform gilt als dieselbe Person (eroNity-Profil wird angehängt statt doppelt angelegt)
    function flPerson(liste, nick) { return flFinden(liste, nick) || liste.find((r) => [r.main, ...(r.profiles || [])].some((x) => x && !x.dead && nk(x.nick) === nk(nick))) || null; }
    async function flStatus(nick, status, warum) {
      for (let i = 0; i < 3; i++) {
        const liste = await flAlle();
        const cur = flPerson(liste, nick);
        const at = Date.now();
        let v, expect;
        if (cur) {
          v = R.clone(cur); expect = cur.rev || 0;
          const neuProfil = !flFinden([cur], nick);
          if (neuProfil) v.profiles = (v.profiles || []).concat([{ pf: 'eronity', nick, url: flUrl(nick), added: at }]);
          if (!neuProfil && (v.status || null) === (status || null)) return { ok: true, v };
          if (status !== undefined && (v.status || null) !== (status || null) && !(neuProfil && !status)) { v.status = status; v.statusAt = at; }
        }
        else { if (!status) return { ok: true }; expect = null; v = { id: flId(nick), main: { pf: 'eronity', nick, url: flUrl(nick) }, profiles: [], status, statusAt: at, created: at, history: [] }; }
        v.history = (v.history || []).concat([{ at, what: (warum || (status ? `Status „${FL_STATUS[status]}“` : 'Status entfernt')) + ' (eroNity)' }]).slice(-200);
        const r = await SC.SH.call('put', { s: 'fick', v, expect, by: { pf: 'eronity', ver: SC.VER, acc: ichNick() } });
        if (r && r.ok) { try { SC.haFickliste('eronity', { nick: ichNick() }); } catch (e) { /* egal */ } flNicksMerken().catch(() => {}); return r; }
      }
      throw new Error('Fickliste: gleichzeitig geändert, bitte noch einmal');
    }

    // ---- Seite: Opa-Schutz-Einstellungen mit Leben (gemeinsame Regeln)
    function reglerEcht(werte, i0, anz, onChange) {
      // anz 2: Stufen (gruen/orange/rot), anz 1: Ignorieren ab (grau/rot, ganz rechts = aus)
      const s = el('div', { class: 'ern-sl', style: 'cursor:pointer;touch-action:none' });
      const bahn = el('div', { class: 'ern-sl-bahn' });
      s.append(bahn);
      const knoepfe = [];
      for (let k = 0; k < anz; k++) { const z = el('span', { class: 'ern-sl-z' }); const kn = el('span', { class: 'ern-sl-k' }); s.append(z, kn); knoepfe.push([z, kn]); }
      const zeichnen = () => {
        if (anz === 2) bahn.style.background = `linear-gradient(90deg,#43a047 0 ${pos(werte[i0])},#ffb74d ${pos(werte[i0])} ${pos(werte[i0 + 1])},#e53935 ${pos(werte[i0 + 1])} 100%)`;
        else bahn.style.background = werte[i0] >= 100 ? '#6b6e76' : `linear-gradient(90deg,#6b6e76 0 ${pos(werte[i0])},#e53935 ${pos(werte[i0])} 100%)`;
        knoepfe.forEach(([z, kn], k) => { const v = werte[i0 + k]; z.style.left = kn.style.left = pos(v); z.textContent = anz === 1 && v >= 100 ? 'aus' : String(v); });
      };
      const wert = (x) => Math.round(18 + Math.min(1, Math.max(0, (x - s.getBoundingClientRect().left) / s.getBoundingClientRect().width)) * 82);
      let k = -1;
      s.addEventListener('pointerdown', (e) => {
        const v = wert(e.clientX);
        k = anz === 2 ? (Math.abs(v - werte[i0]) <= Math.abs(v - werte[i0 + 1]) ? 0 : 1) : 0;
        s.setPointerCapture(e.pointerId); bewegen(e);
      });
      const bewegen = (e) => {
        if (k < 0) return;
        let v = wert(e.clientX);
        if (anz === 2) v = k === 0 ? Math.min(v, werte[i0 + 1]) : Math.max(v, werte[i0]);
        if (anz === 2) v = Math.min(v, 99);
        if (werte[i0 + k] !== v) { werte[i0 + k] = v; zeichnen(); onChange(); }
      };
      s.addEventListener('pointermove', bewegen);
      s.addEventListener('pointerup', () => { k = -1; });
      zeichnen();
      return s;
    }
    // unsichtbar, aber mit Platz: so bleiben die Spalten (visuell | ignorieren) untereinander
    const sichtbar = (e, an) => { if (!an) e.style.setProperty('visibility', 'hidden', 'important'); return e; };
    function seiteOpaEcht() {
      const d = R.load();
      let geaendert = false;
      const speichernKn = knopf('Speichern', { rot: true, tun: (e) => { e.preventDefault(); R.save(d); geaendert = false; stand.textContent = 'Gespeichert – gilt auf allen Plattformen.'; speichernKn.disabled = true; } });
      speichernKn.disabled = true;
      const stand = grau('Keine Änderungen');
      const neu = () => { geaendert = true; speichernKn.disabled = false; stand.textContent = 'Geändert – noch nicht gespeichert'; };
      const schalter = (an, text, setze) => { const t = tg(an, text); t.addEventListener('click', () => { setze(t.classList.contains('ern-an')); neu(); }); return t; };
      const zahlE = (v, setze) => { const z = zahl(v); z.addEventListener('input', () => { setze(+z.value || 0); neu(); }); return z; };
      const textE = (v, setze) => { const t = txt(v); t.addEventListener('input', () => { setze(t.value.trim()); neu(); }); return t; };
      const s = el('div', { class: 'ern-seite' });
      s.append(el('h1', {}, el('span', { html: OPA_SVG(30, ' style="fill:currentColor;align-self:center"') }), 'Opa-Schutz', el('small', { text: 'Swinger Companion ' + SC.VER })));
      const ign = ignoriert();
      s.append(el('div', { class: 'ern-s-info' }, el('span', { text: 'Derzeit blockiert (eroNity):' }), el('b', { text: String(Object.keys(ign).length) }),
        el('span', { text: 'Mitglieder mit bekanntem Alter:' }), el('b', { text: String(Object.keys(mitglieder()).length) })));

      const g = sektion('Grenzen und Blockieren');
      g.zeile('Opa-Schutz aktiv', 'aus = nichts wird automatisch gesperrt', schalter(d.on !== false, 'an', (v) => { d.on = v; }));
      g.zeile('Gemeinsame Grenzen für alle Quellen', '', schalter(!!(d.expert && d.expert.sharedLimits), 'eine Zeile „Alle Quellen“', (v) => { d.expert.sharedLimits = v; zeichneGruppen(); }));
      g.zeile('Warnalter', 'kurz vor der Grenze vormerken und später automatisch sperren', [zahlE(d.warnYears, (v) => { d.warnYears = v; }), el('span', { text: 'Jahr(e) vor „Ignorieren ab“' }), schalter(d.watch !== false, 'vormerken', (v) => { d.watch = v; })]);
      g.zeile('Automatik', 'beim Öffnen der Liste prüfen und Treffer auf die Warteliste setzen',
        [schalter(!!d.auto.interaktionen, 'Posteingang, Fans und Ereignisse', (v) => { d.auto.interaktionen = v; }), schalter(!!d.auto.suche, 'Mitgliedersuche und Online-Liste', (v) => { d.auto.suche = v; }), schalter(!!d.auto.party, 'Events', (v) => { d.auto.party = v; })]);
      const mo = d.moppel;
      // Moppel-Stufen und eroNity-Körperbau nur bei eingeschaltetem Moppel-Liebhaber
      const moLabs = el('div', { class: 'ern-s-labs' },
        ...[0, 1, 2].map((i) => el('div', { style: 'display:flex;align-items:center;gap:6px;min-width:0' }, el('span', { class: 'ern-s-grau', style: 'white-space:nowrap', text: 'ab BMI' }), zahlE(mo.bmi[i], (v) => { mo.bmi[i] = v; }))),
        ...[0, 1, 2].map((i) => textE(mo.labels[i * 2], (v) => { if (v) mo.labels[i * 2] = v; })), ...[0, 1, 2].map((i) => textE(mo.labels[i * 2 + 1], (v) => { if (v) mo.labels[i * 2 + 1] = v; })));
      let moKb = null;
      const moZeigen = () => { const an = mo.on === true; moLabs.style.setProperty('display', an ? '' : 'none', 'important'); if (moKb) moKb.style.setProperty('display', an ? '' : 'none', 'important'); };
      g.zeile('Moppel-Liebhaber', '', [schalter(mo.on === true, 'an', (v) => { mo.on = v; moZeigen(); }), moLabs]);
      g.zeile('eroNity-Körperbau', 'Stufen laut Profil, wenn nicht vermessen werden kann', [el('span', { text: 'Mollig = Stufe 1 · Übergewichtig = Stufe 2 · Stufe 3 nur durch Vermessen' }),
        (() => { const t = tg(SC.gm('ern_vermessen', true), 'selbst vermessen (BMI aus Größe/Gewicht)'); t.addEventListener('click', () => SC.gs('ern_vermessen', t.classList.contains('ern-an'))); return t; })()]);
      moKb = g.letzte;
      moZeigen();
      g.zeile('Ignore-Liste', 'eroNity „Mitglied blocken“', [el('span', { text: `${Object.keys(ign).length} blockiert` }), knopf('Jetzt abgleichen', { tun: async (e) => { e.preventDefault(); await ignoreAbgleichen(); eigeneSeiteNeu(); } }), el('a', { href: 'ignore.php', text: 'Liste öffnen' })]);
      s.append(g);

      const gruppenBox = el('div');
      s.append(gruppenBox);
      function zeichneGruppen() {
        gruppenBox.replaceChildren();
        const quellen = d.expert && d.expert.sharedLimits ? [['global', 'Alle Quellen', '']] : QUELLEN_E;
        for (const k of ['m', 'w', 'p']) {
          const G = d.groups[k];
          const sec = sektion({ m: 'Männer', w: 'Frauen', p: 'Paare' }[k]);
          // wie bei JOYclub: zwei Spalten – oben Visuelle Einstufung | Ignorieren aktiv, darunter jeweils „… altern mit mir“
          sec.zeile('', '', el('div', { class: 'ern-s-2sp' },
            schalter(!!G.visual, 'Visuelle Einstufung', (v) => { G.visual = v; zeichneGruppen(); }), schalter(!!G.ignore, 'Ignorieren aktiv', (v) => { G.ignore = v; zeichneGruppen(); }),
            sichtbar(schalter(!!G.ageVisual, 'Grenzen altern mit mir', (v) => { G.ageVisual = v; }), G.visual), sichtbar(schalter(!!G.ageIgnore, 'Grenze altert mit mir', (v) => { G.ageIgnore = v; }), G.ignore)));
          // Unterpunkte nur, wenn die Option an ist: Schieber der visuellen Einstufung nur bei „Visuelle Einstufung“, „Ignorieren ab“ nur bei „Ignorieren aktiv“; ist beides aus, bleibt nur die Schalterzeile
          if (!G.visual && !G.ignore) { gruppenBox.append(sec); continue; }
          // zwei gleich breite Spalten über die ganze Breite: links visuell, rechts ignorieren – Schalter, Überschriften und Regler genau untereinander
          const regler = (arr) => el('div', { class: 'ern-s-2sp' }, sichtbar(reglerEcht(arr, 0, 2, neu), G.visual), sichtbar(reglerEcht(arr, 2, 1, neu), G.ignore));
          sec.zeile('', '', el('div', { class: 'ern-s-2sp' }, sichtbar(el('span', { class: 'ern-s-grau', text: 'Stufe 1 bis · Stufe 2 bis' }), G.visual), sichtbar(grau('Ignorieren ab'), G.ignore)));
          for (const [q, label, desc] of quellen) {
            if (k === 'p' && G.separate) {
              sec.zeile(el('span', {}, label, ' ', grau('Frau')), desc, regler(G.srcW[q]));
              sec.zeile('Mann', '', regler(G.srcM[q]), true);
            } else sec.zeile(label, desc, regler(G.src[q]));
          }
          if (quellen.length > 1) sec.zeile('', '', knopf('Werte der ersten Zeile für alle Quellen übernehmen', { rund: true, tun: (e) => {
            e.preventDefault();
            for (const key of ['src', 'srcW', 'srcM']) if (G[key]) for (const [q] of quellen.slice(1)) G[key][q] = [...G[key][quellen[0][0]]];
            neu(); zeichneGruppen();
          } }));
          if (k === 'p') {
            const sel = el('select', {}, el('option', { value: 'all', text: 'beide über der Grenze' }), el('option', { value: 'any', text: 'einer über der Grenze' }));
            sel.value = G.coupleMode === 'all' ? 'all' : 'any';
            sel.addEventListener('change', () => { G.coupleMode = sel.value; neu(); });
            sec.zeile('Paar-Regel', '', sel);
            const cb = el('input', { type: 'checkbox', checked: !!G.separate });
            // beim Einschalten beginnen Frau und Mann mit den gemeinsamen Werten
            cb.addEventListener('change', () => { G.separate = cb.checked; if (cb.checked) for (const key of ['srcW', 'srcM']) G[key] = R.clone(G.src); neu(); zeichneGruppen(); });
            sec.zeile('Getrenntes Alter', '', el('label', {}, cb, ' Frau und Mann getrennt einstellen'));
            sec.zeile('Sugar Daddy', '', [schalter(!!G.sugarDaddy.on, '', (v) => { G.sugarDaddy.on = v; }), el('span', { text: 'ab' }), zahlE(G.sugarDaddy.gap, (v) => { G.sugarDaddy.gap = v; }), el('span', { text: 'Jahren Altersunterschied (Mann älter)' })]);
            sec.zeile('Sugar Mom', '', [schalter(!!G.sugarMom.on, '', (v) => { G.sugarMom.on = v; }), el('span', { text: 'ab' }), zahlE(G.sugarMom.gap, (v) => { G.sugarMom.gap = v; }), el('span', { text: 'Jahren Altersunterschied (Frau älter)' })]);
          }
          sec.zeile('Bezeichnungen', 'Einzahl/Mehrzahl', el('div', { class: 'ern-s-labs' }, ...[0, 2, 4, 1, 3, 5].map((i) => textE(G.labels[i], (v) => { if (v) G.labels[i] = v; }))));
          sec.zeile('Profiltypen', 'wie eroNity sie nennt', TYPEN_E.filter(([code]) => !['m', 'w', 'p'].includes(code) || code === k).map(([code, name]) => {
            // Mann, Frau, Paar fest in ihrer Gruppe: dort angehakt und gesperrt, in den anderen nicht wählbar
            const fest = ['m', 'w', 'p'].includes(code);
            const cb = el('input', { type: 'checkbox', checked: fest ? code === k : (G.types || []).includes(code), disabled: fest });
            cb.addEventListener('change', () => {
              G.types = (G.types || []).filter((x) => x !== code);
              if (cb.checked) { G.types.push(code); for (const o of ['m', 'w', 'p']) if (o !== k) d.groups[o].types = (d.groups[o].types || []).filter((x) => x !== code); }
              neu(); zeichneGruppen();
            });
            return el('label', {}, cb, ' ' + name);
          }));
          gruppenBox.append(sec);
        }
      }
      zeichneGruppen();

      const a = sektion('Allgemein');
      const wl = (d.whitelist && d.whitelist.names) || [];
      a.zeile('Whitelist', 'gemeinsam für alle Plattformen', [el('span', { text: `${wl.length} Mitglieder` }), knopf('Whitelist bearbeiten', { tun: (e) => { e.preventDefault(); whitelistPopupEcht(); } })]);
      const ha = el('input', { type: 'text', placeholder: 'https://…/api/webhook/…#Schlüssel', style: 'flex:1 1 100%' });
      ha.value = SC.haUrl() ? '(eingetragen)' : '';
      ha.addEventListener('focus', () => { if (ha.value === '(eingetragen)') ha.value = ''; });
      a.zeile('Home Assistant', 'Adresse aus der Integration „Swinger Companion“; Fickliste', [ha, knopf('Speichern', { tun: (e) => {
        e.preventDefault();
        const v = ha.value.trim();
        if (!v) return;
        if (!SC.haAdresse(v)) { toastErn('Das ist keine vollständige Adresse aus Home Assistant'); return; }
        SC.haUrlSet(v); ha.value = '(eingetragen)'; toastErn('Home-Assistant-Adresse gespeichert');
      } }), grau(SC.haStatus('eronity', ['fick']).map((x) => 'Fickliste: ' + x.text).join(''))]);
      s.append(a);
      s.append(el('div', { class: 'ern-s-fuss' }, stand, speichernKn));
      window.onbeforeunload = () => (geaendert ? 'Nicht gespeichert' : undefined);
      return s;
    }
    function whitelistPopupEcht() {
      const s = R.load();
      const namen = ((s.whitelist && s.whitelist.names) || []).map((x) => (typeof x === 'string' ? { n: x } : x)).filter((x) => x && x.n);
      const liste = el('div', { style: 'max-height:40vh;overflow:auto;margin-top:8px' });
      const zeichnen = () => liste.replaceChildren(...(namen.length ? namen.map((x, i) => el('div', { style: 'display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid #2e3036' },
        el('span', { text: x.n }), el('a', { href: '#', text: 'entfernen', onclick: (e) => { e.preventDefault(); namen.splice(i, 1); zeichnen(); } })))
        : [grau('Noch niemand auf der Whitelist.')]));
      const eing = txt('', 'Nickname …');
      zeichnen();
      const zu = popup('Whitelist', [
        el('p', { class: 'ern-s-intro', text: 'Wer auf der Whitelist steht, wird nie eingestuft oder blockiert – auf allen Plattformen.' }),
        el('div', { style: 'display:flex;gap:8px' }, eing, knopf('Hinzufügen', { tun: (e) => { e.preventDefault(); const n = eing.value.trim(); if (n && !namen.some((x) => nk(x.n) === nk(n))) { namen.push({ n, at: Date.now(), pf: 'eronity' }); eing.value = ''; zeichnen(); } } })),
        liste,
      ], [knopf('Abbrechen', { tun: () => zu() }), knopf('Speichern', { rot: true, tun: () => { R.patch({ 'whitelist.names': namen }); zu(); toastErn('Whitelist gespeichert'); } })]);
    }
    function eigeneSeiteNeu() { document.querySelector('.content_box > .ern-seite')?.remove(); eigeneSeite(); }

    // ---- Seite: Fickliste mit Leben
    const FL_THUMB_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
    const flThumb = (t) => (typeof t === 'string' && t.length < 200000 && FL_THUMB_RE.test(t) ? t : '');
    async function fickListeFuellen(s) {
      const box = s.querySelector('.ern-fl-liste');
      if (!box) return;
      let liste = [];
      try { liste = await flAlle(); } catch (e) { box.replaceChildren(grau('Fickliste nicht lesbar: ' + e.message)); return; }
      const filterN = s.querySelector('.ern-fl-filter input[type=text]');
      const plattform = s.querySelector('.ern-fl-filter select:nth-of-type(1)');
      const zeigen = () => {
        const q = nk(filterN ? filterN.value : '');
        const an = new Set([...s.querySelectorAll('.ern-fl-status input')].map((c, i) => c.checked && ['want', 'done', 'never', 'no'][i]).filter(Boolean));
        const zeilen = liste.filter((r) => an.has(r.status) || (!r.status && an.size === 4)).filter((r) => {
          const namen = [r.alias, r.main && r.main.nick, ...(r.profiles || []).map((x) => x.nick)].filter(Boolean).map(nk);
          return !q || namen.some((n) => n.includes(q));
        }).sort((a, b) => (b.statusAt || b.created || 0) - (a.statusAt || a.created || 0));
        s.querySelector('.ern-fl-zahl').textContent = `${zeilen.length} Einträge · Sortieren:`;
        box.replaceChildren(...zeilen.slice(0, 300).map((r) => {
          const name = r.alias || (r.main && r.main.nick) || '?';
          const prof = [r.main, ...(r.profiles || [])].filter(Boolean);
          const link = SC.namensLink(prof, 'eronity');
          const treffen = (r.meets || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
          // Vorschaubild aus der gemeinsamen Ablage (JOYclub/poppen legen es als data-URL in „thumb“ bzw. „ext.img“ ab);
          // eroNity-Profile: Bild aus der Quallen-Suche, sonst Ersatzbild
          const ern = prof.find((x) => x.pf === 'eronity');
          const bild = flThumb(r.thumb) || (r.ext && flThumb(r.ext.img)) || (ern && (quallen()[nk(ern.nick)] || {}).img) || '';
          return el('div', { class: 'ern-fl-zeile' }, el('img', { src: bild || ERSATZ.andere, alt: '', style: bild ? 'object-fit:cover' : 'object-fit:contain' }),
            el('div', {}, el('span', {}, link ? el('a', { href: link, text: name }) : el('b', { text: name }), ' ', el('span', { html: FL_SVG(14, r.status === 'done' || r.status === 'never', r.status === 'done' ? '#e01b1b' : '#c9cbd1') }), ' ', grau(FL_STATUS[r.status] || '')),
              el('span', { class: 'ern-s-grau', text: treffen ? [treffen.wo, treffen.club].filter(Boolean).join(' · ') || 'Treffen' : 'Kein Treffen eingetragen' })),
            el('span', { class: 'ern-s-grau', text: [...new Set(prof.map((x) => ({ joyclub: 'JOYclub', poppen: 'poppen', xhamster: 'xHamster', eronity: 'eroNity' })[x.pf] || x.pf))].join(', ') }),
            el('span', { class: 'ern-fl-datum' }, treffen && treffen.date ? treffen.date.split('-').reverse().join('.') : '', el('br'), grau(treffen && treffen.time || '')));
        }));
        const z = { want: 0, done: 0, never: 0, no: 0 };
        for (const r of liste) if (r.status in z) z[r.status]++;
        [...s.querySelectorAll('.ern-fl-status b:not(:first-child)')].forEach((b, i) => { b.textContent = String(z[['want', 'done', 'never', 'no'][i]]); });
      };
      filterN?.addEventListener('input', zeigen);
      plattform?.addEventListener('change', zeigen);
      s.querySelectorAll('.ern-fl-status input').forEach((c) => c.addEventListener('change', zeigen));
      zeigen();
    }

    // ------------------------------------------------------------------ 5. Seiten: Opa-Schutz-Einstellungen und Fickliste (Design, noch ohne Funktion)
    // Aufruf ueber settings.php#opa-schutz bzw. settings.php#fickliste (wie bei JOYclub: Konto-Seite + Anker).
    // Alles ist bedienbar wie eine echte Seite (Schalter klappen um), gespeichert wird nichts; "Speichern" ist ausgegraut.
    const SEITE_OPA = 'settings.php#opa-schutz';
    const SEITE_FL = 'settings.php#fickliste';
    const SEITE_QU = 'search.php#quallen';
    const quallenName = () => { try { return (R.load().moppel.labels || [])[5] || 'Quallen'; } catch (e) { return 'Quallen'; } };
    const moppelAn = () => { try { return !!(R.load().moppel || {}).on; } catch (e) { return false; } };
    const SEITEN_CSS = `
      #thebody .ern-seite { max-width: 980px !important; font: 15px/1.45 Roboto, Arial, sans-serif !important; color: #e4e4e7 !important; padding-bottom: 70px !important; }
      #thebody .ern-seite h1 { font: 700 28px Roboto, Arial, sans-serif !important; margin: 4px 0 2px !important; color: #f1f1f3 !important; display: flex !important; align-items: baseline !important; gap: 12px !important; flex-wrap: wrap !important; }
      #thebody .ern-seite h1 small { font: 14px Roboto, Arial, sans-serif !important; color: #9a9ca3 !important; }
      #thebody .ern-seite h1 a { font: 14px Roboto, Arial, sans-serif !important; }
      #thebody .ern-seite .ern-s-intro { color: #b8bac0 !important; margin: 0 0 12px !important; }
      #thebody .ern-s-info { display: inline-grid !important; grid-template-columns: auto auto !important; gap: 2px 24px !important; background: #24262b !important; border-radius: 8px !important; padding: 8px 14px !important; margin: 6px 0 16px !important; }
      #thebody .ern-s-info b { text-align: right !important; }
      #thebody .ern-s-sec { margin: 0 0 18px !important; border-radius: 8px !important; overflow: hidden !important; background: #1f2125 !important; border: 1px solid #2e3036 !important; }
      #thebody .ern-s-kopf { display: flex !important; justify-content: space-between !important; align-items: center !important; background: #740e06 !important; color: #fff !important; padding: 6px 12px !important; font: 600 18px Roboto, Arial, sans-serif !important; }
      #thebody .ern-s-kopf small { font: 12px Roboto, Arial, sans-serif !important; color: #ffb3a8 !important; }
      #thebody .ern-s-row { display: grid !important; grid-template-columns: 230px minmax(0, 1fr) !important; border-top: 1px solid #2e3036 !important; }
      #thebody .ern-s-row:first-of-type { border-top: 0 !important; }
      #thebody .ern-s-row > .ern-s-th { padding: 10px 12px !important; background: #1b1c20 !important; }
      #thebody .ern-s-row > .ern-s-td { padding: 8px 12px !important; background: #24262b !important; display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 8px 14px !important; }
      #thebody .ern-s-row.ern-s-sub > .ern-s-th { padding-left: 24px !important; color: #9a9ca3 !important; font-size: 13px !important; }
      #thebody .ern-s-desc { display: block !important; color: #8a8f94 !important; font-size: 12px !important; margin-top: 2px !important; }
      #thebody .ern-s-grau { color: #8a8f94 !important; font-size: 12px !important; }
      #thebody .ern-tg { display: inline-flex !important; align-items: center !important; gap: 8px !important; cursor: pointer !important; user-select: none !important; }
      #thebody .ern-tg i { width: 34px !important; height: 18px !important; border-radius: 9px !important; background: #4a4d55 !important; position: relative !important; flex: none !important; transition: background .15s !important; }
      #thebody .ern-tg i::after { content: '' !important; position: absolute !important; top: 2px !important; left: 2px !important; width: 14px !important; height: 14px !important; border-radius: 50% !important; background: #fff !important; transition: left .15s !important; }
      #thebody .ern-tg.ern-an i { background: #43a047 !important; }
      #thebody .ern-tg.ern-an i::after { left: 18px !important; }
      #thebody .ern-seite input[type=number], #thebody .ern-seite input[type=text], #thebody .ern-seite input[type=date], #thebody .ern-seite select {
        background: #1b1c20 !important; color: #e4e4e7 !important; border: 1px solid #3a3d44 !important; border-radius: 6px !important; padding: 5px 8px !important; font: 14px Roboto, Arial, sans-serif !important; }
      #thebody .ern-seite input[type=number] { width: 64px !important; }
      #thebody .ern-s-btn { display: inline-flex !important; align-items: center !important; gap: 6px !important; background: #3a3d44 !important; color: #f1f1f3 !important; border: 0 !important; border-radius: 6px !important;
        padding: 7px 14px !important; font: 600 14px Roboto, Arial, sans-serif !important; cursor: pointer !important; white-space: nowrap !important; }
      #thebody .ern-s-btn:hover { background: #4a4e57 !important; }
      #thebody .ern-s-btn.ern-rot { background: #b3261e !important; }
      #thebody .ern-s-btn.ern-rund { border-radius: 20px !important; background: transparent !important; border: 1px solid #5a5e66 !important; }
      #thebody .ern-s-btn[disabled] { opacity: .45 !important; cursor: not-allowed !important; }
      #thebody .ern-sl { position: relative !important; width: 220px !important; height: 30px !important; flex: none !important; }
      #thebody .ern-s-2sp { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 8px 48px !important; width: 100% !important; align-items: center !important; }
      #thebody .ern-s-2sp > .ern-sl { width: auto !important; margin: 0 7px !important; }
      #thebody .ern-sl .ern-sl-bahn { position: absolute !important; left: 0 !important; right: 0 !important; top: 19px !important; height: 3px !important; border-radius: 2px !important; }
      #thebody .ern-sl .ern-sl-k { position: absolute !important; top: 13px !important; width: 14px !important; height: 14px !important; margin-left: -7px !important; border-radius: 50% !important; background: #fff !important; box-shadow: 0 1px 3px rgba(0,0,0,.6) !important; }
      #thebody .ern-sl .ern-sl-z { position: absolute !important; top: -2px !important; transform: translateX(-50%) !important; font-size: 11px !important; color: #c9cbd1 !important; }
      #thebody .ern-s-labs { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important; gap: 6px !important; width: 100% !important; }
      #thebody .ern-s-labs input { width: 100% !important; box-sizing: border-box !important; }
      #thebody .ern-s-fuss { position: sticky !important; bottom: 0 !important; display: flex !important; align-items: center !important; gap: 14px !important; justify-content: flex-end !important;
        background: rgba(20,21,24,.95) !important; border-top: 1px solid #3a3d44 !important; padding: 10px 12px !important; margin-top: 10px !important; z-index: 20 !important; }
      #thebody .ern-fl-oben { display: grid !important; grid-template-columns: minmax(0, 1fr) 240px !important; gap: 16px !important; align-items: start !important; }
      #thebody .ern-fl-filter { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 8px 14px !important; background: #24262b !important; border-radius: 8px !important; padding: 12px 14px !important; }
      #thebody .ern-fl-filter label { display: flex !important; flex-direction: column !important; gap: 4px !important; font-size: 13px !important; color: #c9cbd1 !important; }
      #thebody .ern-fl-filter input, #thebody .ern-fl-filter select { width: 100% !important; box-sizing: border-box !important; }
      #thebody .ern-fl-status { background: #24262b !important; border-radius: 8px !important; padding: 10px 14px !important; }
      #thebody .ern-fl-status div { display: flex !important; align-items: center !important; gap: 8px !important; padding: 3px 0 !important; }
      #thebody .ern-fl-status b { margin-left: auto !important; }
      #thebody .ern-fl-zeile { display: grid !important; grid-template-columns: 52px minmax(0, 1fr) 120px 90px !important; gap: 10px !important; align-items: center !important;
        background: #24262b !important; border-radius: 8px !important; padding: 8px 10px !important; margin: 6px 0 !important; }
      #thebody .ern-fl-zeile img { width: 52px !important; height: 52px !important; border-radius: 6px !important; object-fit: cover !important; background: #2a2d33 !important; }
      #thebody .ern-fl-zeile .ern-s-grau { display: block !important; }
      #thebody .ern-fl-zeile .ern-fl-datum { text-align: right !important; font-weight: 700 !important; }
      #thebody .ern-pop-hg { position: fixed !important; inset: 0 !important; z-index: 99998 !important; background: rgba(0,0,0,.6) !important; display: flex !important; align-items: center !important; justify-content: center !important; }
      #thebody .ern-pop { background: #24262b !important; color: #e4e4e7 !important; border: 1px solid #3a3d44 !important; border-radius: 10px !important; width: min(560px, 92vw) !important; max-height: 85vh !important;
        overflow: auto !important; box-shadow: 0 12px 40px rgba(0,0,0,.6) !important; font: 15px/1.45 Roboto, Arial, sans-serif !important; }
      #thebody .ern-pop > header { display: flex !important; align-items: center !important; justify-content: space-between !important; padding: 12px 16px !important; border-bottom: 1px solid #3a3d44 !important; font: 700 18px Roboto, Arial, sans-serif !important; }
      #thebody .ern-pop > section { padding: 12px 16px !important; }
      #thebody .ern-pop > footer { display: flex !important; gap: 8px !important; justify-content: flex-end !important; padding: 10px 16px !important; border-top: 1px solid #3a3d44 !important; }
      #thebody .ern-fl-wahl { position: relative !important; }
      #thebody .ern-fl-wahl .ern-fl-menue { display: none !important; position: absolute !important; top: calc(100% + 4px) !important; left: 0 !important; z-index: 30 !important; min-width: 200px !important;
        background: #24262b !important; border: 1px solid #3a3d44 !important; border-radius: 8px !important; padding: 6px 0 !important; box-shadow: 0 8px 24px rgba(0,0,0,.5) !important; }
      #thebody .ern-fl-wahl.ern-offen .ern-fl-menue { display: block !important; }
      #thebody .ern-fl-menue a { display: flex !important; align-items: center !important; gap: 8px !important; padding: 7px 14px !important; color: #e4e4e7 !important; text-decoration: none !important; }
      #thebody .ern-fl-menue a:hover { background: #2f3238 !important; }
      #thebody .ern-toast { position: fixed !important; left: 50% !important; bottom: 24px !important; transform: translateX(-50%) !important; z-index: 99999 !important; background: #24262b !important;
        color: #e4e4e7 !important; border: 1px solid #faa900 !important; border-radius: 8px !important; padding: 10px 16px !important; font: 14px Roboto, Arial, sans-serif !important; }
        /* Fortschritt des Scans: kleiner Kasten oben rechts (nicht die Meldung unten, die streckt sich sonst über die ganze Höhe) */
      #thebody #ern-scan-panel { position: fixed !important; top: 12px !important; right: 12px !important; left: auto !important; bottom: auto !important; z-index: 99999 !important;
        display: flex !important; gap: 12px !important; align-items: center !important; max-width: 460px !important; height: auto !important; background: #24262b !important; color: #e4e4e7 !important;
        border: 1px solid #faa900 !important; border-radius: 8px !important; padding: 10px 14px !important; font: 14px Roboto, Arial, sans-serif !important; box-shadow: 0 6px 20px rgba(0,0,0,.5) !important; }
    #thebody .ern-pop.ern-scan { width: min(620px, 94vw) !important; background: #1f2023 !important; border-radius: 18px !important; }
      #thebody .ern-scan > header { border: 0 !important; padding: 20px 22px 4px !important; font: 700 26px Roboto, Arial, sans-serif !important; }
      #thebody .ern-scan > section { padding: 4px 22px 8px !important; }
      #thebody .ern-scan > footer { flex-direction: column !important; border: 0 !important; padding: 6px 22px 22px !important; gap: 10px !important; }
      #thebody .ern-scan-stand { color: #a6a6a6 !important; margin: 0 0 12px !important; }
      #thebody .ern-scan-stand b { color: #fff !important; }
      #thebody .ern-scan-q { display: flex !important; align-items: flex-start !important; gap: 14px !important; background: #2a2b2e !important; border-radius: 12px !important; padding: 13px 16px !important; margin: 0 0 9px !important; cursor: pointer !important; }
      #thebody .ern-scan-q input { width: 22px !important; height: 22px !important; accent-color: #e53935 !important; margin: 2px 0 0 !important; flex: none !important; }
      #thebody .ern-scan-q b { display: block !important; font: 700 18px Roboto, Arial, sans-serif !important; color: #fff !important; }
      #thebody .ern-scan-q span { display: block !important; color: #a6a6a6 !important; font-size: 14px !important; }
      #thebody .ern-scan-q.ern-gesperrt { opacity: .5 !important; cursor: not-allowed !important; }
      #thebody .ern-scan-modus { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 9px !important; margin: 4px 0 6px !important; }
      #thebody .ern-scan-modus .ern-scan-q { margin: 0 !important; }
      #thebody .ern-scan-start { width: 100% !important; justify-content: center !important; background: #fbc02d !important; color: #111 !important; border: 2px solid #fff !important; border-radius: 12px !important; padding: 13px !important; font: 700 18px Roboto, Arial, sans-serif !important; }
      #thebody .ern-scan-ab { width: 100% !important; justify-content: center !important; background: #3a3b3e !important; border-radius: 12px !important; padding: 13px !important; font: 700 18px Roboto, Arial, sans-serif !important; }
      #thebody .ern-scan-hinweis { background: #3a2a10 !important; border: 1px solid #8a6a1f !important; color: #ffd27a !important; border-radius: 10px !important; padding: 10px 14px !important; margin: 0 0 10px !important; font-size: 14px !important; }
      #thebody .ern-scan-hinweis.ern-ok { background: #183a1e !important; border-color: #2e7d32 !important; color: #a5e3ad !important; }
      #thebody .ern-scan-felder { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 8px 12px !important; background: #2a2b2e !important; border-radius: 12px !important; padding: 12px 16px !important; margin: 0 0 9px !important; }
      #thebody .ern-scan-felder label { display: flex !important; flex-direction: column !important; gap: 4px !important; color: #c9cbd1 !important; font-size: 13px !important; }
      #thebody .ern-scan-felder label.ern-reihe { flex-direction: row !important; align-items: center !important; gap: 8px !important; font-size: 14px !important; }
      #thebody .ern-fans { margin: 0 0 18px !important; background: #1b1c20 !important; border-radius: 14px !important; padding: 14px 16px 16px !important; }
      #thebody .ern-fans > a.ern-fans-titel { display: inline-flex !important; align-items: center !important; gap: 6px !important; font: 700 22px Roboto, Arial, sans-serif !important; color: #f1f1f3 !important; text-decoration: none !important; margin-bottom: 12px !important; }
      #thebody .ern-fans-reihe { display: flex !important; gap: 14px !important; overflow-x: auto !important; padding-bottom: 6px !important; scroll-snap-type: x mandatory !important; }
      #thebody .ern-fan { flex: 0 0 190px !important; background: #24262b !important; border-radius: 12px !important; overflow: hidden !important; color: #e4e4e7 !important; text-decoration: none !important; scroll-snap-align: start !important; }
      #thebody .ern-fan img { display: block !important; width: 190px !important; height: 190px !important; object-fit: cover !important; background: #2a2d33 !important; }
      #thebody .ern-fan img.ern-ersatz { object-fit: contain !important; }
      #thebody .ern-fan div { padding: 8px 12px 10px !important; }
      #thebody .ern-fan b { display: block !important; font: 700 17px Roboto, Arial, sans-serif !important; color: #fff !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
      #thebody .ern-fan span { display: block !important; color: #b8bac0 !important; font-size: 14px !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
      #thebody .content_box .jq_toggle_favorites { display: none !important; }
      /* 0.4.1: restliche weisse Flaechen (Kasten "Seiten" mit Blaettern, Filterkaesten, Ueberschrift der Startseite) */
      #thebody fieldset, #thebody legend, #thebody h2 { background-color: #24262b !important; color: #e4e4e7 !important; border-color: #3a3d44 !important; }
      #thebody legend { border-radius: 4px !important; padding: 0 6px !important; }
      /* Fusszeile aufs Noetigste: Melden + Hilfe/Impressum/Datenschutz */
      #thebody .footer_box .footercities, #thebody .footer_box .redblackline { display: none !important; }
      #thebody .footer_box .footer_text.ern-kurz { text-align: center !important; padding: 4px 0 8px !important; }
      #thebody .content_box h1, #thebody .content_box h4, #thebody .content_box h5, #thebody .content_box h6 { background-color: #2a2c31 !important; color: #f1f1f3 !important; border-radius: 6px !important; padding-left: 8px !important; } /* Fans stehen oben unter "Wollen mich ficken" */
    `;
    // kleiner Baukasten
    function el(tag, props, ...kids) {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(props || {})) {
        if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'html') e.innerHTML = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
      }
      for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
      return e;
    }
    const tg = (an, text) => { const t = el('span', { class: 'ern-tg' + (an ? ' ern-an' : '') }, el('i'), text ? el('span', { text }) : null); t.addEventListener('click', () => t.classList.toggle('ern-an')); return t; };
    const knopf = (text, opt = {}) => el('button', { type: 'button', class: 'ern-s-btn' + (opt.rot ? ' ern-rot' : '') + (opt.rund ? ' ern-rund' : ''), disabled: !!opt.aus, title: opt.title || (opt.aus ? 'noch ohne Funktion' : null),
      onclick: opt.aus ? null : (opt.tun || ((e) => { e.preventDefault(); muster(); })) }, text);
    const zahl = (v) => el('input', { type: 'number', value: v, min: 0, max: 100 });
    const txt = (v, ph) => el('input', { type: 'text', value: v || '', placeholder: ph || null });
    const grau = (text) => el('span', { class: 'ern-s-grau', text });
    function sektion(titel, rechts) {
      const s = el('div', { class: 'ern-s-sec' }, el('div', { class: 'ern-s-kopf' }, el('span', { text: titel }), rechts ? el('small', { text: rechts }) : null));
      s.zeile = (label, desc, inhalt, sub) => { s.append(s.letzte = el('div', { class: 'ern-s-row' + (sub ? ' ern-s-sub' : '') }, el('div', { class: 'ern-s-th' }, label || '', desc ? el('span', { class: 'ern-s-desc', text: desc }) : null), el('div', { class: 'ern-s-td' }, inhalt))); return s; };
      return s;
    }
    // Regler wie bei JOYclub: Stufen (gruen bis a, orange bis b, rot danach) bzw. "Ignorieren ab" (grau bis v, rot danach; 100 = aus)
    const pos = (v) => ((Math.min(Math.max(v, 18), 100) - 18) / 82 * 100).toFixed(1) + '%';
    function regler2(a, b) {
      const s = el('div', { class: 'ern-sl', title: `Stufe 1 bis ${a}, Stufe 2 bis ${b}` });
      s.append(el('div', { class: 'ern-sl-bahn', style: `background:linear-gradient(90deg,#43a047 0 ${pos(a)},#ffb74d ${pos(a)} ${pos(b)},#e53935 ${pos(b)} 100%)` }));
      for (const v of [a, b]) s.append(el('span', { class: 'ern-sl-z', style: `left:${pos(v)}`, text: String(v) }), el('span', { class: 'ern-sl-k', style: `left:${pos(v)}` }));
      return s;
    }
    function regler1(v) {
      const aus = v >= 100;
      const s = el('div', { class: 'ern-sl', title: aus ? 'Ignorieren: aus' : `Ignorieren ab ${v}` });
      s.append(el('div', { class: 'ern-sl-bahn', style: aus ? 'background:#6b6e76' : `background:linear-gradient(90deg,#6b6e76 0 ${pos(v)},#e53935 ${pos(v)} 100%)` }),
        el('span', { class: 'ern-sl-z', style: `left:${pos(v)}`, text: aus ? 'aus' : String(v) }), el('span', { class: 'ern-sl-k', style: `left:${pos(v)}` }));
      return s;
    }
    function popup(titel, inhalt, fuss) {
      const hg = el('div', { class: 'ern-pop-hg' });
      const zu = () => hg.remove();
      hg.append(el('div', { class: 'ern-pop', role: 'dialog' }, el('header', {}, el('span', { text: titel }), el('a', { href: '#', text: '✕', onclick: (e) => { e.preventDefault(); zu(); } })),
        el('section', {}, inhalt), el('footer', {}, fuss || knopf('Schließen', { tun: zu }))));
      hg.addEventListener('click', (e) => { if (e.target === hg) zu(); });
      document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { zu(); document.removeEventListener('keydown', esc); } });
      document.body.append(hg);
      return zu;
    }
    function whitelistPopup() {
      popup('Whitelist', [
        el('p', { class: 'ern-s-intro', text: 'Mitglieder auf der Whitelist werden nie eingestuft oder blockiert (Veranstalter, DJs, Freunde, persönlich Bekannte). Gruppen helfen beim Sortieren.' }),
        el('div', { style: 'display:flex;gap:8px;margin-bottom:10px' }, txt('', 'Nickname …'), el('select', {}, el('option', { text: 'Gruppe: Freunde' }), el('option', { text: 'Gruppe: Veranstalter' }), el('option', { text: 'Neue Gruppe …' })), knopf('Hinzufügen')),
        grau('Noch keine Mitglieder auf der Whitelist.'),
      ], [knopf('Abbrechen', { tun: () => document.querySelector('.ern-pop-hg')?.remove() }), knopf('Speichern', { aus: true })]);
    }

    // ---- Seite: Opa-Schutz-Einstellungen
    const QUELLEN = [['interaktionen', 'Interaktionen', 'Posteingang, Fans'], ['party', 'Events', ''], ['gruppen', 'Gruppen', ''], ['suche', 'Mitgliedersuche', '']];
    const GRUPPEN = {
      m: { titel: 'Männer', an: [true, false], stufen: [29, 48], ab: 50, labels: ['Jungspund', 'Jungspunde', 'Mann', 'Männer', 'Opa', 'Opas'],
        typen: [['Mann', 1, 1], ['Transvestit', 0], ['Transsexuell', 0], ['Paar (schwul)', 0]] },
      w: { titel: 'Frauen', an: [true, false], stufen: [29, 48], ab: 50, labels: ['junge Frau', 'junge Frauen', 'Frau', 'Frauen', 'Oma', 'Omas'],
        typen: [['Frau', 1, 1], ['Transsexuell', 0], ['Paar (lesbisch)', 0]] },
      p: { titel: 'Paare', an: [true, false], stufen: [29, 48], ab: 50, labels: ['junges Paar', 'junge Paare', 'Paar', 'Paare', 'Geronto-Paar', 'Geronto-Paare'],
        typen: [['Paar', 1, 1], ['Paar (schwul)', 1], ['Paar (lesbisch)', 0]] },
    };
    function seiteOpa() {
      const s = el('div', { class: 'ern-seite' });
      s.append(el('h1', {}, el('span', { html: OPA_SVG(30, ' style="fill:currentColor;align-self:center"') }), 'Opa-Schutz', el('small', { text: 'eroNity Redesign ' + (typeof GM_info !== 'undefined' ? GM_info.script.version : '') }),
        el('a', { href: '#', text: 'Anleitung', onclick: (e) => { e.preventDefault(); muster(); } }), el('a', { href: '#', text: 'Fehler melden', onclick: (e) => { e.preventDefault(); muster(); } })));
      s.append(el('p', { class: 'ern-s-intro', text: 'Eine Einstellung für alle Plattformen (JOYclub, poppen, xHamster, eroNity). Diese Seite ist ein Entwurf: sie lässt sich bedienen, gespeichert wird noch nichts.' }));
      s.append(el('div', { class: 'ern-s-info' }, el('span', { text: 'Derzeit ignoriert:' }), el('b', { text: '–' }), el('span', { text: 'Nach Anwenden der neuen Einstellungen:' }), el('b', { text: '–' })));

      const g = sektion('Grenzen und Blockieren');
      g.zeile('Warnalter', 'kurz vor der Grenze vormerken und später automatisch sperren', [zahl(1), el('span', { text: 'Jahr(e) vor „Ignorieren ab“' }), tg(true, 'vormerken')]);
      g.zeile('Opa-Schutz aktiv', 'global: aus = nichts wird automatisch gesperrt', tg(true, 'an'));
      g.zeile('Automatik', 'global: beim Öffnen der Liste prüfen und Treffer auf die Warteliste setzen',
        [tg(true, 'Posteingang und Fans'), tg(true, 'Ereignisse'), tg(true, 'Online-Liste'), tg(true, 'Mitgliedersuche'), tg(true, 'Events')]);
      g.zeile('Beim Gruppen-Scan prüfen', 'Haken weg = Gruppe auslassen (sofort wirksam)', grau('Noch keine Gruppen bekannt – einmal den Opa-Scan der Gruppen starten oder „Gruppen“ öffnen.'));
      // wie bei den Bezeichnungen: je Stufe eine Spalte, untereinander ab BMI / Einzahl / Mehrzahl
      const mop = [[35, 'Mollig', 'Mollige'], [45, 'Mastschwein', 'Mastschweine'], [50, 'Qualle', 'Quallen']];
      g.zeile('Moppel-Liebhaber', 'global (alle Plattformen): Stufen f\u00fcr Figur-Suche und Einstufung \u2013 je Stufe ab BMI, Einzahl, Mehrzahl',
        [tg(true, 'an'), el('div', { class: 'ern-s-labs' }, ...mop.map(([b]) => el('div', { style: 'display:flex;align-items:center;gap:6px;min-width:0' }, el('span', { class: 'ern-s-grau', style: 'white-space:nowrap', text: 'ab BMI' }), zahl(b))),
          ...mop.map(([, e1]) => txt(e1)), ...mop.map(([, , m1]) => txt(m1)))]);
      g.zeile('eroNity-Körperbau', 'Stufen laut Profil, wenn nicht vermessen werden kann', [el('span', { text: 'Mollig = Stufe 1 \u00b7 \u00dcbergewichtig = Stufe 2 \u00b7 Stufe 3 (XXL) nur durch Vermessen' }), tg(true, 'selbst vermessen (BMI aus Gr\u00f6\u00dfe/Gewicht)')]);
      g.zeile('Warteliste', 'wird im Hintergrund abgearbeitet (Notiz + Blockieren)', [el('span', { text: '0 Mitglieder' }), knopf('Anzeigen'), knopf('Jetzt abarbeiten'), knopf('Leeren')]);
      s.append(g);

      for (const [k, d] of Object.entries(GRUPPEN)) {
        const sec = sektion(d.titel, 'Quelltext-Werte');
        sec.zeile('', '', [tg(d.an[0], 'Visuelle Einstufung'), tg(d.an[1], 'Ignorieren aktiv'), tg(false, 'Grenzen altern mit mir'), tg(false, 'Grenze altert mit mir')]);
        sec.zeile('', '', [el('span', { class: 'ern-s-grau', style: 'width:220px', text: 'Stufe 1 bis · Stufe 2 bis' }), grau('Ignorieren ab')]);
        for (const [, label, desc] of QUELLEN) {
          if (k === 'p') {
            sec.zeile(el('span', {}, label, ' ', grau('Frau')), desc, [regler2(...d.stufen), regler1(100)]);
            sec.zeile('Mann', '', [regler2(...d.stufen), regler1(d.ab + 10)], true);
          } else sec.zeile(label, desc, [regler2(...d.stufen), regler1(k === 'm' ? d.ab : 100)]);
        }
        sec.zeile('', '', knopf('Werte der ersten Zeile für alle Quellen übernehmen', { rund: true }));
        if (k === 'p') {
          sec.zeile('Paar-Regel', '', el('select', {}, ...['beide über der Grenze', 'einer über der Grenze', 'Durchschnitt über der Grenze'].map((t) => el('option', { text: t }))));
          sec.zeile('Getrenntes Alter', '', el('label', {}, el('input', { type: 'checkbox', checked: true }), ' Frau und Mann getrennt einstellen'));
          sec.zeile('Sugar Daddy', '', [tg(true), el('span', { text: 'ab' }), zahl(18), el('span', { text: 'Jahren Altersunterschied (Mann älter)' })]);
          sec.zeile('Sugar Mom', '', [tg(false), el('span', { text: 'ab' }), zahl(18), el('span', { text: 'Jahren Altersunterschied (Frau älter)' })]);
        }
        sec.zeile('Bezeichnungen', 'Einzahl/Mehrzahl', el('div', { class: 'ern-s-labs' }, ...[0, 2, 4].map((i) => txt(d.labels[i])), ...[1, 3, 5].map((i) => txt(d.labels[i]))));
        sec.zeile('Profiltypen', 'wie eroNity sie nennt', d.typen.map(([t, an, fest]) => el('label', {}, el('input', { type: 'checkbox', checked: !!an, disabled: !!fest }), ' ' + t)));
        s.append(sec);
      }

      const a = sektion('Allgemein');
      a.zeile('Whitelist', '', [el('span', { text: '0 Mitglieder in 0 Gruppen' }), knopf('Whitelist bearbeiten', { tun: whitelistPopup })]);
      a.zeile('Automatische Whitelist', 'Veranstalter, DJs, Freunde, persönlich Bekannte', [el('span', { text: '0 Mitglieder' }), knopf('Anzeigen')]);
      a.zeile('Home Assistant', 'Adresse aus der Integration „Swinger Companion“ – gilt für alle Plattformen; Fickliste und eigene Partys',
        [el('input', { type: 'text', placeholder: 'https://…', style: 'flex:1 1 100%' }), knopf('Speichern und senden', { aus: true }), grau('Zuletzt gesendet: –')]);
      s.append(a);

      const w = sektion('AWO-Faktor');
      const quote = el('div', { style: 'display:grid;grid-template-columns:auto repeat(3,auto);gap:6px 12px;align-items:center' },
        el('span'), ...['Stufe 1', 'Stufe 2', 'Stufe 3'].map((t) => grau(t)),
        ...[['Männer', 33, 66, 95], ['Frauen', 95, 95, 95], ['Paare', 90, 90, 90]].flatMap(([t, ...v]) => [el('span', { text: t }), ...v.map((x) => el('span', {}, zahl(x), ' %'))]));
      w.zeile('Anwesenheitsquote', 'Anteil der Angemeldeten, die erfahrungsgemäß kommen', quote);
      w.zeile('Gewichtung', 'Männer / Frauen / Paare', el('div', { class: 'ern-sl', style: 'width:300px' },
        el('div', { class: 'ern-sl-bahn', style: 'background:linear-gradient(90deg,#6fa8dc 0 67%,#f2a7c3 67% 67%,#ffb74d 67% 100%)' }),
        el('span', { class: 'ern-sl-z', style: 'left:30%', text: 'Männer 67 %' }), el('span', { class: 'ern-sl-z', style: 'left:85%', text: 'Paare 33 %' }),
        el('span', { class: 'ern-sl-k', style: 'left:67%' })));
      s.append(w);

      const b = sektion('Sicherung');
      b.zeile('Alle Daten sichern', 'Einstellungen, Listen, Notizen', [el('span', { text: 'Sicherung herunterladen' }), knopf('Sichern')]);
      b.zeile('Gedächtnis sichern', 'Mitglieder-Wissen, Fickliste', [el('span', { text: 'Zum Mischen auf einem anderen Konto oder Rechner' }), knopf('Exportieren')]);
      b.zeile('Wiederherstellen', 'aus einer Sicherung', [knopf('Datei wählen …')]);
      s.append(b);

      s.append(el('div', { class: 'ern-s-fuss' }, grau('Entwurf – Speichern kommt mit dem Swinger Companion'), knopf('Speichern', { aus: true, rot: true })));
      return s;
    }

    // ---- Seite: Fickliste
    function seiteFickliste() {
      const s = el('div', { class: 'ern-seite' });
      s.append(el('h1', {}, el('span', { html: FL_SVG(30, true, '#e01b1b') }), 'Meine Fickliste'));
      s.append(el('p', { class: 'ern-s-intro', text: 'Nur für dich sichtbar. Jede Zeile ist ein Treffen – ein Klick öffnet die Eintragung, der Nick das Profil, „Profil-Archiv“ die gespeicherten Stände. Gemeinsam mit JOYclub, poppen, xHamster und Home Assistant.' }));
      s.append(el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px' }, knopf('+ Externen Fick zufügen', { rot: true, rund: false }), knopf('Exportieren', { rund: true }), knopf('Importieren', { rund: true })));
      const sel = (opts) => el('select', {}, ...opts.map((t) => el('option', { text: t })));
      const filter = el('div', { class: 'ern-fl-filter' },
        el('label', {}, 'Mitglied', txt('', 'Name …')), el('label', {}, 'Was/Wo (enthält)', txt('', 'z. B. Halloween')),
        el('label', {}, 'Wo', sel(['alle'])), el('label', {}, 'Plattform', sel(['alle', 'eroNity', 'JOYclub', 'poppen', 'xHamster', 'extern'])),
        el('label', {}, 'Datum von', el('input', { type: 'date' })), el('label', {}, 'Datum bis', el('input', { type: 'date' })),
        el('a', { href: '#', style: 'color:#faa900;font-weight:700', text: 'Filter zurücksetzen', onclick: (e) => e.preventDefault() }));
      const gefickt = document.querySelectorAll('.ern-fl-muster').length;
      const status = el('div', { class: 'ern-fl-status' }, el('b', { text: 'Status', style: 'margin:0 0 6px' }),
        ...[['will', 'Will ich', false, '#c9cbd1'], ['gef', 'Gefickt', true, '#e01b1b'], ['nie', 'Nie wieder!', true, '#c9cbd1'], ['nein', 'Nein, danke!', false, '#8a8f94']].map(([, t, voll, f], i) =>
          el('div', {}, el('input', { type: 'checkbox', checked: i < 3 }), el('span', { html: FL_SVG(18, voll, f) }), el('span', { text: t }), el('b', { text: '–' }))));
      s.append(el('div', { class: 'ern-fl-oben' }, filter, status));
      s.append(el('div', { style: 'display:flex;gap:10px;align-items:center;margin:14px 0 4px' }, el('span', { class: 'ern-fl-zahl', text: '\u2026' })));
      s.append(el('div', { class: 'ern-fl-liste' }, grau('Lade die Fickliste \u2026')));
      void gefickt;
      setTimeout(() => fickListeFuellen(s), 0);
      return s;
    }

    // ---- Popups: Opa-Scan (wie poppen) und Quallen-Scan
    const QUALLE_SVG = (h) => `<svg viewBox="0 0 64 64" width="${h}" height="${h}" style="flex:none" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round">` +
      '<path d="M10 32c0-13 10-22 22-22s22 9 22 22c-4 3-8-2-11 1s-7-2-11 1-7-2-11-1-7 2-11-1z" fill="currentColor" fill-opacity=".25"/>' +
      '<path d="M18 36c-2 8 3 10 0 18M28 37c-1 8 3 11 0 19M38 37c1 8-3 11 0 19M48 36c2 8-3 10 0 18"/></g></svg>';
    async function zahlenHolen() {
      const z = { ign: '–', grp: null };
      try {
        const d = new DOMParser().parseFromString(await fetch('ignore.php', { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
        z.ign = String(d.querySelectorAll('.content_box a[href*="job=igdel"]').length);
      } catch (e) { /* egal */ }
      try {
        const d = new DOMParser().parseFromString(await fetch('mygroups.php', { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
        z.grp = d.querySelectorAll('.content_box .UniversialBox_type_group').length;
      } catch (e) { /* egal */ }
      return z;
    }
    function frage(titel, text, an, gesperrt) {
      const cb = el('input', { type: 'checkbox', checked: !!an && !gesperrt, disabled: !!gesperrt });
      return el('label', { class: 'ern-scan-q' + (gesperrt ? ' ern-gesperrt' : '') }, cb, el('div', {}, el('b', { text: titel }), el('span', { text })));
    }
    function modus() {
      const n = 'ern-modus-' + Math.random().toString(36).slice(2, 6);
      return el('div', { class: 'ern-scan-modus' },
        el('label', { class: 'ern-scan-q' }, el('input', { type: 'radio', name: n, checked: true }), el('div', {}, el('b', { text: 'Probelauf' }), el('span', { text: 'nur ansehen und Treffer melden' }))),
        el('label', { class: 'ern-scan-q' }, el('input', { type: 'radio', name: n }), el('div', {}, el('b', { text: 'Blockieren' }), el('span', { text: 'Treffer gleich auf die Ignore-Liste' }))));
    }
    function scanFenster(titelHtml, inhalt, startText) {
      const hg = el('div', { class: 'ern-pop-hg' });
      const zu = () => hg.remove();
      const start = el('button', { type: 'button', class: 'ern-s-btn ern-scan-start', disabled: true, title: 'noch ohne Funktion' }, startText);
      hg.append(el('div', { class: 'ern-pop ern-scan', role: 'dialog' },
        el('header', { html: titelHtml }), el('section', {}, inhalt),
        el('footer', {}, start, el('button', { type: 'button', class: 'ern-s-btn ern-scan-ab', onclick: zu }, 'Abbrechen'))));
      hg.addEventListener('click', (e) => { if (e.target === hg) zu(); });
      document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { zu(); document.removeEventListener('keydown', esc); } });
      document.body.append(hg);
      return hg;
    }
    async function scanPopup() {
      const stand = el('p', { class: 'ern-scan-stand' }, 'Blockiert: ', el('b', { text: '…' }), ' · Warteliste: ', el('b', { text: '0' }), ' · Vorgemerkt: ', el('b', { text: '–' }));
      const gw = frage('Gruppen (Whitelist)', '… Gruppen, – verwaltet', true);
      const gb = frage('Gruppen (Blacklist)', '… Gruppen, in denen du Mitglied bist', false);
      const md = modus();
      const frei = SC.gm(K_BLOCK_FREI, true) !== false;
      if (!frei) { const r2 = md.querySelectorAll('input')[1]; r2.disabled = true; r2.closest('label').classList.add('ern-gesperrt'); r2.closest('label').title = 'erst nach Deiner Freigabe der Probelauf-Treffer'; }
      const letzt = scanStand();
      const fAlle = frage('Alle Mitglieder', 'eroNity \u201eAlle Mitglieder\u201c: Alter steht in der Liste, keine Profilaufrufe', true);
      // wie die XXL-Suche auf poppen.de: nur für Moppel-Liebhaber; braucht den Körperbau-Filter (Konto mit RealityCheck)
      const fQu = moppelAn() ? frage(`${quallenName()}-Suche`, `Frauen und Paare mit Körperbau Mollig/Übergewichtig über die Mitgliedersuche${SC.gm('ern_vermessen', true) === false ? '' : ', danach selbst vermessen (BMI aus Grösse/Gewicht, ruft jedes Profil einmal auf)'}; Treffer in die ${quallenName()}-Liste`, true) : null;
      if (fQu) suchFilter().then((f) => { if (!f.koerper) { const i = fQu.querySelector('input'); i.checked = false; i.disabled = true; fQu.classList.add('ern-gesperrt'); fQu.querySelector('span').textContent = 'Mit diesem Konto ist der Körperbau-Filter gesperrt (eroNity gibt ihn nach einem RealityCheck frei).'; } }).catch(() => {});
      const hg = scanFenster(`<span style="display:flex;align-items:center;gap:10px">${OPA_SVG(28)}Opa-Scan</span>`, [
        stand,
        fAlle,
        frage('Interaktionen', 'Posteingang, Fans und Ereignisse (kommt noch)', false, true),
        frage('Online-Liste', 'Wer gerade online ist (kommt noch)', false, true),
        frage('Events', 'Teilnehmer aller Events einlesen und einfärben, AWO-Faktor berechnen (kommt noch)', false, true),
        // wie die XXL-Suche auf poppen.de: nur für Moppel-Liebhaber, als letzte Quelle des Scans
        fQu,
        gw, gb,
        letzt && letzt.ende ? el('p', { class: 'ern-scan-stand', text: `Letzter Lauf: ${new Date(letzt.ende).toLocaleString('de-DE')} \u00b7 ${letzt.why} \u00b7 ${letzt.gesehen} gesehen \u00b7 ${letzt.treffer} Treffer` }) : null,
        md,
      ], 'Opa-Scan starten');
      gw.classList.add('ern-gesperrt'); gw.querySelector('input').disabled = true; gw.querySelector('input').checked = false;
      gb.classList.add('ern-gesperrt'); gb.querySelector('input').disabled = true;
      const startKn = hg.querySelector('.ern-scan-start');
      startKn.disabled = false; startKn.title = '';
      startKn.addEventListener('click', () => {
        const block = md.querySelectorAll('input')[1].checked && frei;
        const alle = fAlle.querySelector('input').checked;
        const qu = !!fQu && fQu.querySelector('input').checked && !fQu.querySelector('input').disabled;
        if (!alle && !qu) { toastErn('Bitte mindestens eine Quelle wählen'); return; }
        hg.remove();
        opaScanStarten(block ? 'block' : 'dry', { alle, quallen: qu });
      });
      if (letzt && letzt.treffer) { const tk = el('button', { type: 'button', class: 'ern-s-btn ern-scan-ab', onclick: () => { hg.remove(); trefferPopup(); } }, `Treffer des letzten Laufs ansehen (${letzt.treffer})`); startKn.after(tk); }
      const z = await zahlenHolen();
      stand.querySelectorAll('b')[0].textContent = z.ign;
      if (z.grp !== null) {
        gw.querySelector('span').textContent = `${z.grp} Gruppen, – verwaltet`;
        gb.querySelector('span').textContent = `${z.grp} Gruppen, in denen du Mitglied bist`;
      }
    }
    // Suchfilter, die das Konto nicht setzen darf, sind auf eroNity "disabled" und tragen Tarnnamen (Klick oeffnet ein Hinweis-Popup).
    // Freigeschaltet wird mit einem RealityCheck (kein Premium noetig). Echte Namen mit RealityCheck (01.12.2026):
    //   xxx -> geodistance (0/10/25/50 … km), x -> search_fetish, y -> search_validation (ID-Check), xx -> search_onlypics,
    //   ygwae -> coo_svsrch_search (in Cookie speichern); search_bodytype und search_lookingfor heissen gleich, sind ohne nur gesperrt.
    async function suchFilter() {
      const d = new DOMParser().parseFromString(await fetch('search.php', { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
      const f = d.querySelector('.content_box form');
      const body = f && f.querySelector('select[name="search_bodytype"]');
      return {
        koerper: !!body && !body.disabled,
        optionen: body ? [...body.options].filter((o) => o.value).map((o) => [o.value, o.textContent.trim()]) : [],
        gesperrt: f ? f.querySelectorAll('input:disabled, select:disabled').length : 0,
        umkreis: f && f.querySelector('select[name="geodistance"]') ? [...f.querySelector('select[name="geodistance"]').options].map((o) => o.textContent.trim()) : [],
      };
    }
    // eroNity-Koerperbau -> Stufe: Mollig = 1, Uebergewichtig = 2; Stufe 3 (XXL) gibt es nur durch Vermessen (BMI aus Groesse/Gewicht im Profil).
    // Gesucht wird nach Mollig und Uebergewichtig; wer sich vermessen laesst, kommt in die Stufe nach BMI, sonst gilt die Stufe laut Profil.
    const QUALLEN_KOERPER = { 10: 'Stufe 1 (Mollig)', 11: 'Stufe 2 (\u00dcbergewichtig)' };
    async function quallenPopup() {
      const hinweis = el('div', { class: 'ern-scan-hinweis', text: 'Prüfe die Suchfilter dieses Kontos …' });
      const koerper = el('div', { class: 'ern-scan-felder' }, el('span', { class: 'ern-s-grau', text: 'Körperbau wird geladen …' }));
      const umkreisWahl = el('select', {}, ...['ganz Deutschland', '50 km', '100 km', '200 km'].map((x) => el('option', { text: x })));
      scanFenster(`<span style="display:flex;align-items:center;gap:10px;color:#f2a7c3">${QUALLE_SVG(30)}<span style="color:#fff">${quallenName()}-Scan</span></span>`, [
        el('p', { class: 'ern-scan-stand', text: 'Sucht üppige Frauen und Paare über den Körperbau-Filter der Mitgliedersuche und sammelt sie in der Quallen-Liste.' }),
        hinweis,
        frage('Frauen', 'Geschlecht „Frau“', true), frage('Paare', 'Geschlecht „Paar“', false),
        koerper,
        el('div', { class: 'ern-scan-felder' }, el('label', {}, 'Alter von', el('input', { type: 'number', value: 18 })), el('label', {}, 'Alter bis', el('input', { type: 'number', value: 60 })),
          el('label', {}, 'PLZ', el('input', { type: 'text', placeholder: 'leer = ganz Deutschland' })), el('label', {}, 'Umkreis', umkreisWahl)),
        frage('Selbst vermessen', 'Gr\u00f6\u00dfe und Gewicht aus dem Profil lesen, BMI berechnen und die Stufe danach setzen (ruft jedes Profil einmal auf; ohne Angaben gilt die Stufe laut Profil)', true),
        frage('Nur aktive User', 'Länger nicht eingeloggte auslassen', true),
      ], quallenName() + '-Scan starten');
      try {
        const f = await suchFilter();
        koerper.textContent = '';
        for (const [v, name] of f.optionen.filter(([x]) => QUALLEN_KOERPER[x])) {
          koerper.append(el('label', { class: 'ern-reihe' }, el('input', { type: 'checkbox', checked: true, disabled: !f.koerper }), `${name} \u2192 ${QUALLEN_KOERPER[v]}`));
        }
        koerper.append(el('span', { class: 'ern-s-grau', style: 'grid-column:1/-1', text: 'Stufe 3 (XXL) nur durch Vermessen' }));
        if (f.koerper) {
          hinweis.textContent = 'Der Körperbau-Filter ist mit diesem Konto verfügbar.';
          hinweis.classList.add('ern-ok');
          if (f.umkreis.length) umkreisWahl.replaceChildren(el('option', { text: 'ganz Deutschland' }), ...f.umkreis.filter((x) => !/^0 /.test(x)).map((x) => el('option', { text: x })));
        } else hinweis.textContent = `Mit diesem Konto ist der Körperbau-Filter gesperrt (${f.gesperrt} Suchfilter gesperrt; eroNity gibt sie erst nach einem RealityCheck frei). Für den Quallen-Scan mit einem Konto anmelden, das einen RealityCheck hat.`;
      } catch (e) { hinweis.textContent = 'Suchfilter nicht lesbar.'; }
    }
    // ---- Seite: Quallen-Liste
    function seiteQuallen() {
      const s = el('div', { class: 'ern-seite' });
      const name = quallenName();
      const regeln = R.load();
      const lab = (st) => ((regeln.moppel && regeln.moppel.labels) || [])[(st - 1) * 2] || ('Stufe ' + st);
      s.append(el('h1', {}, el('span', { html: QUALLE_SVG(32), style: 'color:#f2a7c3;display:inline-flex' }), name + '-Liste'));
      s.append(el('p', { class: 'ern-s-intro', text: `Treffer der ${name}-Suche im ${omaT('Opa-Scan')}: Frauen und Paare mit Körperbau Mollig oder Übergewichtig, eingestuft nach BMI (aus Grösse/Gewicht im Profil), sonst nach Körperbau (Mollig = ${lab(1)}, Übergewichtig = ${lab(2)}).` }));
      s.append(el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px' }, knopf(omaT('Opa-Scan starten'), { rot: true, tun: (e) => { e.preventDefault(); scanPopup(); } })));
      const fName = txt('', 'Name …'), fOrt = txt('', 'Stadt oder Region');
      const fStufe = el('select', {}, el('option', { value: '', text: 'alle' }), ...[1, 2, 3].map((i) => el('option', { value: String(i), text: `Stufe ${i}: ${lab(i)}` })), el('option', { value: 'nv', text: 'nicht vermessen' }));
      const fG = el('select', {}, el('option', { value: '', text: 'alle' }), el('option', { value: 'w', text: 'Frauen' }), el('option', { value: 'p', text: 'Paare' }));
      const ign = ignoriert();
      const alle = Object.values(quallen()).map((x) => Object.assign({}, x, { st: quStufe(x, regeln), alter: String(x.a || '').split('/').map(Number).filter(Boolean) })).filter((x) => x.st > 0);
      // Alter von/bis (bei Paaren reicht eine Person im Bereich) und Bundesland (eroNity „Region“)
      const fVon = el('input', { type: 'number', min: 18, max: 99, placeholder: '18' }), fBis = el('input', { type: 'number', min: 18, max: 99, placeholder: '99' });
      const laender = [...new Set(alle.map((x) => x.rg).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
      const ohneRg = alle.filter((x) => !x.rg).length;
      const fRg = el('select', {}, el('option', { value: '', text: 'alle' }), ...laender.map((l) => el('option', { value: l, text: l.replace('Wuerttemberg', 'Württemberg').replace('Thueringen', 'Thüringen') })), ohneRg ? el('option', { value: '?', text: `unbekannt (${ohneRg})` }) : null);
      s.append(el('div', { class: 'ern-fl-filter' }, el('label', {}, 'Mitglied', fName), el('label', {}, 'Stufe', fStufe), el('label', {}, 'Geschlecht', fG),
        el('label', {}, 'Alter', el('span', { style: 'display:flex;gap:6px;align-items:center' }, fVon, '–', fBis)), el('label', {}, 'Bundesland', fRg), el('label', {}, 'Ort', fOrt)));
      if (ohneRg) s.append(el('p', { class: 'ern-s-grau', text: `Bei ${ohneRg} Einträgen ist das Bundesland noch unbekannt (gefunden vor dieser Version) – die nächste ${name}-Suche im ${omaT('Opa-Scan')} trägt es nach; schon vermessene Profile werden dabei nicht erneut aufgerufen.` }));
      const zahl = grau('');
      const box = el('div');
      s.append(zahl, box);
      let zeigen = 200;
      const zeichnen = () => {
        const n = nk(fName.value), o = fOrt.value.trim().toLowerCase();
        const von = +fVon.value || 0, bis = +fBis.value || 999;
        const rows = alle.filter((x) => (!n || nk(x.n).includes(n)) && (!o || `${x.ort || ''} ${x.rg || ''}`.toLowerCase().includes(o)) && (!fG.value || x.t === fG.value)
          && (!fRg.value || (fRg.value === '?' ? !x.rg : x.rg === fRg.value))
          && ((!fVon.value && !fBis.value) || x.alter.some((a) => a >= von && a <= bis))
          && (!fStufe.value || (fStufe.value === 'nv' ? !x.bmi : String(x.st) === fStufe.value)))
          .sort((a, b) => b.st - a.st || (b.bmi || 0) - (a.bmi || 0) || nk(a.n).localeCompare(nk(b.n)));
        zahl.textContent = `${rows.length} von ${alle.length}`;
        box.replaceChildren(...rows.slice(0, zeigen).map((x) => {
          const info = [QU_SEX[x.t], x.a, x.bmi ? `BMI ${String(x.bmi).replace('.', ',')}${x.paar ? ' (einer von beiden)' : ''} \u2192 ${lab(x.st)}` : `${lab(x.st)} (laut Körperbau)`, `Profil: ${QU_KB[x.kb] || '?'}`, [x.ort && !/^(Deutschland|Österreich|Oesterreich|Schweiz)$/i.test(x.ort) ? x.ort : '', (x.rg || '').replace('Wuerttemberg', 'Württemberg').replace('Thueringen', 'Thüringen')].filter(Boolean).join(', ')].filter(Boolean).join(' \u00b7 ');
          const fl = knopf('Auf die Fickliste', { rund: true, tun: async (e) => { e.preventDefault(); try { await flStatus(x.n, 'want', `${name}-Liste`); toastErn(`Fickliste: ${x.n} \u2192 Will ich`); e.target.disabled = true; } catch (err) { toastErn(err.message); } } });
          return el('div', { class: 'ern-fl-zeile' }, el('img', { src: x.img || ersatz(x.t === 'p' ? 'paar' : 'frau'), alt: '', style: x.img ? '' : 'object-fit:contain' }),
            el('div', {}, el('a', { href: 'profil.php?n=' + encodeURIComponent(x.n), text: x.n, style: 'font-weight:700' }), ign[nk(x.n)] ? el('span', { class: 'ern-s-grau', text: ' (blockiert)' }) : null, el('br'), el('span', { class: 'ern-s-grau', text: info })),
            fl, el('span', { class: 'ern-fl-datum' }, grau('gefunden'), el('br'), new Date(x.first || x.at).toLocaleDateString('de-DE')));
        }));
        if (rows.length > zeigen) box.append(knopf(`Weitere ${Math.min(200, rows.length - zeigen)} anzeigen`, { rund: true, tun: (e) => { e.preventDefault(); zeigen += 200; zeichnen(); } }));
        if (!alle.length) box.append(grau(`Noch leer: im ${omaT('Opa-Scan')} die ${name}-Suche anhaken.`));
      };
      for (const f of [fName, fOrt, fVon, fBis]) f.addEventListener('input', () => { zeigen = 200; zeichnen(); });
      for (const f of [fStufe, fG, fRg]) f.addEventListener('change', () => { zeigen = 200; zeichnen(); });
      zeichnen();
      return s;
    }

    // eroNity-Text im Profil (Verbindungen): "X und Y hatten schon Sex" -> "X und Y haben schon miteinander gefickt"
    function texte() {
      if (!gm(K_ON, true) || location.pathname !== '/profil.php') return;
      for (const box of document.querySelectorAll('.content_box .h5box')) {
        const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (/hatten schon Sex/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/hatten schon Sex/g, 'haben schon miteinander gefickt');
      }
    }

    // Fusszeile: nur Hilfe, Impressum & AGB, Datenschutz (Melden-Zeile bleibt darueber)
    function fusszeile() {
      if (!gm(K_ON, true)) return;
      const ft = document.querySelector('.footer_box .footer_text');
      if (!ft || ft.classList.contains('ern-kurz')) return;
      const behalten = [...ft.querySelectorAll('a')].filter((a) => /faq|impressum|agb|datenschutz/i.test(a.getAttribute('href') + ' ' + a.textContent));
      if (!behalten.length) return;
      ft.replaceChildren(...behalten.flatMap((a, i) => (i ? [document.createTextNode(' \u00b7 '), a] : [a])));
      ft.classList.add('ern-kurz');
    }
    // Reiter „Quallen-Liste“ unter „Mitglieder“ (Amateur suchen, Hall of Fame, Alle Mitglieder …), nur für Moppel-Liebhaber
    function quallenReiter() {
      const ni = document.querySelector('.content_box > .navi_intern');
      if (!ni || ni.querySelector('.ern-qu-reiter') || !moppelAn()) return null;
      if (![...ni.querySelectorAll('a[href], .navi_intern_active')].some((a) => /^(search|amateure|halloffame|checked|doing)\.php/.test(a.getAttribute('href') || '') || a.classList.contains('navi_intern_active') && /^\/(search|amateure|halloffame|checked|doing)\.php$/.test(location.pathname))) return null;
      const r = Object.assign(document.createElement('a'), { className: 'navi_intern_link ern-qu-reiter', href: SEITE_QU, textContent: quallenName() + '-Liste' });
      const tabs = [...ni.querySelectorAll(':scope > .navi_intern_link, :scope > .navi_intern_active')];
      if (tabs.length) tabs[tabs.length - 1].after(r); else ni.prepend(r);
      return r;
    }
    function eigeneSeite() {
      if (!gm(K_ON, true)) return;
      const box = document.querySelector('.content_box');
      if (!box) return;
      quallenReiter();
      if (location.pathname === '/search.php') {
        const ni = box.querySelector(':scope > .navi_intern');
        const reiter = ni && ni.querySelector('.ern-qu-reiter');
        if (location.hash !== '#quallen' || !reiter || box.querySelector(':scope > .ern-seite')) return;
        // Reiter umschalten: „Amateur suchen“ wird Link, „Quallen-Liste“ aktiv
        const akt = ni.querySelector(':scope > .navi_intern_active');
        if (akt) akt.replaceWith(Object.assign(document.createElement('a'), { className: 'navi_intern_link', href: 'search.php', textContent: akt.textContent }));
        reiter.replaceWith(Object.assign(document.createElement('div'), { className: 'navi_intern_active ern-qu-reiter', textContent: quallenName() + '-Liste' }));
        [...box.children].filter((c) => c !== ni).forEach((c) => c.style.setProperty('display', 'none', 'important'));
        const seite = seiteQuallen();
        seite.dataset.welche = 'qu';
        ni.after(seite);
        document.title = quallenName() + '-Liste \u2013 eroNity';
        return;
      }
      if (location.pathname !== '/settings.php') return;
      const welche = { '#opa-schutz': 'opa', '#fickliste': 'fl', '#quallen': 'qu' }[location.hash] || '';
      const alt = box.querySelector(':scope > .ern-seite');
      if (alt && alt.dataset.welche === welche) return;
      alt?.remove();
      const orig = [...box.children].filter((c) => !c.classList.contains('ern-seite'));
      if (!welche) { orig.forEach((c) => c.style.removeProperty('display')); return; }
      orig.forEach((c) => c.style.setProperty('display', 'none', 'important'));
      const seite = welche === 'opa' ? seiteOpaEcht() : welche === 'qu' ? seiteQuallen() : seiteFickliste();
      seite.dataset.welche = welche;
      box.prepend(seite);
      document.title = ({ opa: 'Opa-Schutz', fl: 'Meine Fickliste', qu: quallenName() + '-Liste' })[welche] + ' – eroNity';
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', () => { try { eigeneSeite(); } catch (e) { console.warn('[eroNity-SC]', e); } });

    // ---- Ereignisse: Fans als "Wollen mich ficken" (wie "Moegen mich" bei JOYclub); Gruppen und Events standardmaessig aus
    const K_FANS = 'ern_fans';
    async function fansInfo() {
      let c = null;
      try { c = GM_getValue(K_FANS, null); } catch (e) { /* ohne Speicher */ }
      if (c && Date.now() - c.at < 36e5) return c.liste;
      const liste = {};
      try {
        const d = new DOMParser().parseFromString(await fetch('myfans.php', { credentials: 'same-origin' }).then((r) => r.text()), 'text/html');
        for (const b of d.querySelectorAll('.content_box .UniversialBox_type_user')) {
          const a = b.querySelector('.UniversialBox_title a[href^="profil.php"]');
          if (!a) continue;
          const nick = a.textContent.trim();
          const wert = (l) => { const x = [...b.querySelectorAll('.mod_userbox_label')].find((y) => y.textContent.trim() === l); return x && x.nextElementSibling ? x.nextElementSibling.textContent.trim() : ''; };
          const img = b.querySelector('img.thumbnail');
          const src = img ? img.getAttribute('src') : '';
          liste[nick] = { src: /\/content\//.test(src) ? src : '', g: geschlecht(wert('Geschlecht') + ' ' + (b.querySelector('.glyphicons-gender-male') ? 'mann' : b.querySelector('.glyphicons-gender-female') ? 'frau' : '')), stadt: wert('Stadt') || wert('Region') };
        }
        try { GM_setValue(K_FANS, { at: Date.now(), liste }); } catch (e) { /* egal */ }
      } catch (e) { /* ohne Zusatzinfos */ }
      return liste;
    }
    const SYMBOL = { mann: '♂', frau: '♀', paar: '⚤', andere: '⚧' };
    async function ereignisse() {
      if (!gm(K_ON, true) || location.pathname !== '/activity.php' || document.querySelector('.ern-fans')) return;
      // Gruppen und Events: Haken weg (die Seite blendet die Zeilen dann selbst aus)
      for (const id of ['cb_group_posting', 'cb_event_comment']) { const cb = document.getElementById(id); if (cb && cb.checked) cb.click(); }
      const zeilen = [...document.querySelectorAll('.content_box .jq_toggle_favorites')];
      const feed = document.querySelector('.content_box .jq_all')?.parentElement;
      if (!feed) return;
      const fans = [];
      for (const z of zeilen) {
        const a = [...z.querySelectorAll('a[href^="profil.php"]')].pop();
        if (!a || fans.some((f) => f.nick === a.textContent.trim())) continue;
        fans.push({ nick: a.textContent.trim(), href: a.getAttribute('href'), g: geschlecht(a.className), wann: (z.querySelector('.showdate')?.textContent || '').trim() });
      }
      const box = el('div', { class: 'ern-fans' }, el('a', { class: 'ern-fans-titel', href: 'myfans.php' }, 'Wollen mich ficken', el('span', { text: '›' })));
      const reihe = el('div', { class: 'ern-fans-reihe' });
      box.append(reihe);
      if (!fans.length) reihe.append(grau('Im Moment keine neuen Fans.'));
      const karten = fans.map((f) => {
        const img = el('img', { src: ersatz(f.g), class: 'ern-ersatz', alt: '', loading: 'lazy' });
        const ort = el('span', { text: '' });
        const k = el('a', { class: 'ern-fan', href: f.href }, img, el('div', {}, el('b', { text: f.nick }), el('span', { text: `${f.wann} ${SYMBOL[f.g] || ''}`.trim() }), ort));
        reihe.append(k);
        return { f, img, ort };
      });
      const erst = feed.firstElementChild;
      feed.insertBefore(box, erst && erst.tagName === 'H6' ? erst : feed.querySelector('.jq_all'));
      const info = await fansInfo();
      for (const { f, img, ort } of karten) {
        const i = info[f.nick];
        if (!i) continue;
        if (i.src) { img.src = i.src; img.classList.remove('ern-ersatz'); }
        if (i.stadt) ort.textContent = i.stadt;
      }
    }

    // eigene Ausblendungen
    function hideCss() {
      const p = page();
      const list = (gm(K_HIDE, []) || []).filter((h) => !h.page || h.page === p);
      return list.map((h) => `${h.sel} { display: none !important; }`).join('\n');
    }
    let styleEl = null;
    // Nicht eingeloggt: kein eigener Nick – statt Brief/Avatar die Knöpfe „Registrieren“ und „Login“ (eroNitys login.php/join.php)
    const ausgeloggt = () => !document.querySelector('#idlogin .logincheck a[href^="profil.php"]');
    function applyStyles() {
      // Sanfter Seitenwechsel: bis der Umbau fertig ist, bleibt die Seite unsichtbar (dunkler Hintergrund), dann kurz einblenden
      const sanft = 'html:not(.ern-bereit) body { opacity: 0 !important; } html { background: #141518 !important; } html.ern-bereit body { transition: opacity .12s ease-out; }\n';
      const css = (gm(K_ON, true) ? sanft + DESIGN + LEISTE_CSS + OPA_CSS + SEITEN_CSS : '') + '\n' + hideCss();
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
    const bereit = () => { try { document.documentElement.classList.add('ern-bereit'); } catch (e) { /* egal */ } };
    setTimeout(bereit, 2500);   // Sicherheitsnetz, falls der Umbau hängt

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
      try { runInnen(); } finally { bereit(); }
    }
    function runInnen() {
      applyStyles();
      try { spalteLinks(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { leiste(); } catch (e) { console.warn('[eroNity-SC]', e); }
      // nicht eingeloggt: nur Design, Leiste mit „Registrieren“/„Login“, Fußzeile – kein Opa-Schutz, keine Fickliste, keine Abrufe
      if (ausgeloggt()) { try { fusszeile(); } catch (e) { /* egal */ } return; }
      try { profilStatus(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { if (document.querySelector('.single_pn_box')) inbox(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { opaPlatzhalter(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { eigeneSeite(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { ereignisse(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { texte(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { fusszeile(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { omaTexte(); } catch (e) { /* egal */ }
      try { listeMerken(); schilderSetzen(); } catch (e) { console.warn('[eroNity-SC]', e); }
      try { ignoreBeiBedarf(); } catch (e) { /* egal */ }
      try { medienStart(); } catch (e) { /* egal */ }
      schutzlistenAktuell().catch(() => {});
      try { const st = scanStand(); if (st && st.running) setTimeout(opaScanLauf, 1500); } catch (e) { /* egal */ }
      try { const bs = SC.gm(K_BST, null); if (bs && bs.running) setTimeout(blockLauf, 2500); } catch (e) { /* egal */ }
    }
    let schildTimer = 0;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
    // nachgeladene Nachrichten (Seitenwechsel per Ajax)
    const beobachten = () => {
      if (!document.documentElement) { setTimeout(beobachten, 10); return; }
      new MutationObserver(() => {
        if (styleEl && !styleEl.isConnected) applyStyles(); // die Seite baut <head> neu auf
        if (document.querySelector('.single_pn_box:not([data-ern])')) inbox();
        clearTimeout(schildTimer); schildTimer = setTimeout(() => { try { schilderSetzen(); omaTexte(); } catch (e) { /* egal */ } }, 400);
      }).observe(document.documentElement, { childList: true, subtree: true });
    };
    beobachten();
  });
