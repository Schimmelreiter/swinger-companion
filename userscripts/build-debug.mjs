// Erzeugt userscripts/swinger-companion_debug.user.js aus swinger-companion.user.js.
// Unterschiede nur: Schalter SC_DEBUG, Beschreibung und Update-Adressen. @name und @namespace bleiben gleich,
// damit Tampermonkey die Debug-Version als dasselbe Skript führt (gleicher Speicher).
// Aufruf: node userscripts/build-debug.mjs   (vor jedem Commit; der Test prüft, dass beide zusammenpassen)
import fs from 'node:fs';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const SRC = path.join(dir, 'swinger-companion.user.js');
const DST = path.join(dir, 'swinger-companion_debug.user.js');

export function debugAus(src) {
  const ersetzen = [
    ['  const SC_DEBUG = false;', '  const SC_DEBUG = true;'],
    ['/main/userscripts/swinger-companion.user.js\n// @downloadURL', '/main/userscripts/swinger-companion_debug.user.js\n// @downloadURL'],
    ['// @downloadURL  https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/swinger-companion.user.js',
      '// @downloadURL  https://raw.githubusercontent.com/Schimmelreiter/swinger-companion/main/userscripts/swinger-companion_debug.user.js'],
  ];
  let out = src;
  for (const [a, b] of ersetzen) {
    if (out.split(a).length !== 2) throw new Error('Stelle nicht genau einmal gefunden: ' + a.slice(0, 60));
    out = out.replace(a, b);
  }
  return out.replace(/^(\/\/ @description\s+)(.*)$/m, '$1DEBUG-VERSION (schickt alles an den Rekorder in Home Assistant, Prüfläufe im Menü) – $2');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  fs.writeFileSync(DST, debugAus(fs.readFileSync(SRC, 'utf8')));
  console.log('geschrieben:', path.relative(process.cwd(), DST));
}
