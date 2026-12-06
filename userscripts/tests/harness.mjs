// Testgerüst: lädt das gebaute Userscript in Chromium auf nachgebauten Seiten (alle Anfragen abgefangen).
// GM_*-Speicher liegt im Testprozess, damit Tests ihn vorbelegen und auslesen können.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');   // vorinstalliert, nicht im Repo
import fs from 'node:fs';

const SCRIPTS = {
  normal: fs.readFileSync(new URL('../swinger-companion.user.js', import.meta.url), 'utf8'),
  debug: fs.readFileSync(new URL('../swinger-companion_debug.user.js', import.meta.url), 'utf8'),
};

const GM_SHIM = `
(() => {
  const store = window.__gmSeed || {};
  const listeners = {};
  const w = window;
  w.GM_getValue = (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d);
  w.GM_setValue = (k, v) => { const old = store[k]; store[k] = JSON.parse(JSON.stringify(v ?? null)); try { w.__gmWrite(k, store[k]); } catch {}
    for (const l of Object.values(listeners)) if (l.k === k) try { l.fn(k, old, store[k], false); } catch {} };
  w.GM_deleteValue = (k) => { delete store[k]; try { w.__gmWrite(k, undefined); } catch {} };
  w.GM_listValues = () => Object.keys(store);
  let n = 0;
  w.GM_addValueChangeListener = (k, fn) => { listeners[++n] = { k, fn }; return n; };
  w.GM_removeValueChangeListener = (id) => { delete listeners[id]; };
  w.GM_registerMenuCommand = (name, fn) => { (w.__menu = w.__menu || []).push(name); (w.__menuFn = w.__menuFn || {})[name] = fn; return name; };
  w.GM_unregisterMenuCommand = () => {};
  w.GM_setClipboard = () => {};
  w.GM_xmlhttpRequest = (o) => { (w.__xhr = w.__xhr || []).push(o.url);
    if (typeof w.__gmXhrNode === 'function') {
      w.__gmXhrNode(o.url, o.data || null).then((r) => { if (r) o.onload && o.onload({ status: r.status, responseText: r.text }); else o.onerror && o.onerror({ status: 0 }); });
      return { abort() {} };
    }
    setTimeout(() => o.onerror && o.onerror({ status: 0, error: 'blocked in test' }), 0); return { abort() {} }; };
  w.GM_info = { script: { version: 'test' } };
  w.unsafeWindow = w;
})();`;

export async function launch() { return chromium.launch(); }

// opts.url: Seite; opts.html: Rumpf; opts.api(path, req) → { status, json } | null; opts.gm: Startspeicher; opts.init: Skript vor dem Userscript
export async function openPage(browser, { url, html = '<html><head></head><body><main></main></body></html>', api = () => null, gm = {}, init = '', script = 'normal', ha = null }) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], calls = [], store = { ...gm };
  page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (ha) await page.exposeFunction('__gmXhrNode', (u, data) => ha(u, data));   // GM_xmlhttpRequest an ein nachgebautes Home Assistant
  await page.exposeFunction('__gmWrite', (k, v) => { if (v === undefined) delete store[k]; else store[k] = v; });
  await page.addInitScript(`window.__gmSeed = ${JSON.stringify(gm)};`);
  await page.addInitScript(GM_SHIM);
  if (init) await page.addInitScript(init);     // z. B. Test-Haken (__scPopTest) vor dem Skript
  await page.addInitScript(SCRIPTS[script]);
  await page.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (req.isNavigationRequest() && req.url().split('#')[0] === url.split('#')[0]) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: html });
    }
    let body = null; try { body = req.postDataJSON(); } catch { body = req.postData(); }
    calls.push({ method: req.method(), url: req.url(), path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    const r = await api(u.pathname, { method: req.method(), query: Object.fromEntries(u.searchParams), body, url: req.url() });
    if (r) return route.fulfill({ status: r.status || 200, contentType: r.contentType || 'application/json', body: r.body ?? JSON.stringify(r.json) });
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not mocked' });
  });
  await page.goto(url);
  return { page, ctx, errors, calls, store };
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
