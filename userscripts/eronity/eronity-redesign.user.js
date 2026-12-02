// ==UserScript==
// @name         Swinger Companion – eroNity Redesign
// @namespace    https://github.com/Schimmelreiter/swinger-companion
// @version      0.5.1
// @description  Umgezogen: eroNity ist jetzt ein Teil des Swinger Companion. Dieses Skript übergibt nur noch seine Einstellungen und kann danach gelöscht werden.
// @match        https://www.eronity.com/*
// @match        https://eronity.com/*
// @icon         https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/custom_components/swinger_companion/brand/icon.png
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @run-at       document-end
// @updateURL    https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/eronity/eronity-redesign.user.js
// @downloadURL  https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/eronity/eronity-redesign.user.js
// ==/UserScript==

/*
 * Bis 0.4.1 das eigene Skript „eroNity Redesign“. Ab Swinger Companion 0.8.15 macht das Modul „eroNity“ alles.
 * Dieses Skript tut nichts mehr auf der Seite. Es legt einmal seine Werte (ausgeblendete Elemente, Design an/aus,
 * eigenes Bild, Fans) in den localStorage von eroNity; der Swinger Companion übernimmt sie beim nächsten Seitenaufruf.
 * Ohne Swinger Companion zeigt es einen Hinweis zum Installieren.
 */
(function () {
  'use strict';
  const SC_URL = 'https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/swinger-companion.user.js';
  const gm = (k, d) => { try { const v = GM_getValue(k); return v === undefined ? d : v; } catch (e) { return d; } };
  const nachher = () => {
    if (document.documentElement.getAttribute('data-swinger-companion')) {
      if (gm('ern_umgezogen', 0)) return;
      const werte = {};
      try { for (const k of GM_listValues()) if (/^ern_/.test(k)) werte[k] = gm(k, null); } catch (e) { /* egal */ }
      try { localStorage.setItem('sc_umzug_eronity', JSON.stringify(werte)); } catch (e) { return; }
      try { GM_setValue('ern_umgezogen', Date.now()); } catch (e) { /* egal */ }
      return;
    }
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:380px;padding:12px 14px;border-radius:10px;background:#1f2933;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.4)';
    d.textContent = 'eroNity Redesign ist umgezogen: Es ist jetzt ein Teil des Swinger Companion. ';
    const a = document.createElement('a');
    a.href = SC_URL; a.textContent = 'Swinger Companion installieren'; a.style.color = '#faa900';
    d.appendChild(a);
    document.body.appendChild(d);
  };
  setTimeout(nachher, 1500);
})();
