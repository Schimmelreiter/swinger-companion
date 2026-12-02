// Baut userscripts/swinger-companion.user.js aus src/: Kopf, Kern, Seitenmodule, Start.
// Aufruf: node build.mjs <Version>   (ohne Version: die aus VERSION)
import fs from 'node:fs';
import path from 'node:path';
const dir = path.dirname(new URL(import.meta.url).pathname);
const ver = process.argv[2] || fs.readFileSync(path.join(dir, 'VERSION'), 'utf8').trim();
const read = (p) => fs.readFileSync(path.join(dir, 'src', p), 'utf8').replace(/\s+$/, '') + '\n';
const kern = fs.readdirSync(path.join(dir, 'src/kern')).sort();
const seiten = fs.readdirSync(path.join(dir, 'src/seiten')).sort();
const SEITEN = { xhamster: ['xHamster', ['https://xhamster.com/*', 'https://*.xhamster.com/*']],
  poppen: ['poppen.de', ['https://www.poppen.de/*', 'https://poppen.de/*']],
  joyclub: ['JOYclub', ['https://www.joyclub.de/*', 'https://identity.joyclub.com/*']],
  eronity: ['eroNity', ['https://www.eronity.com/*', 'https://eronity.com/*']] };
const match = [...Object.values(SEITEN).flatMap(([, m]) => m), 'https://schimmelreiter.github.io/briefkasten.html*']
  .map((m) => `// @match        ${m}`).join('\n');
const namen = seiten.map((f) => (SEITEN[f.replace(/^\d+-|\.js$/g, '')] || [f])[0]);
let out = read('kopf.txt').replace('{{VERSION}}', ver).replace('{{MATCH}}', match).replace('{{SEITEN}}', namen.join(', '));
out += '\n(function () {\n  \'use strict\';\n';
for (const f of kern.filter((f) => !f.startsWith('99'))) out += read('kern/' + f) + '\n';
for (const f of seiten) out += read('seiten/' + f) + '\n';
for (const f of kern.filter((f) => f.startsWith('99'))) out += read('kern/' + f);
out += '})();\n';
fs.writeFileSync(path.join(dir, '..', 'swinger-companion.user.js'), out);
console.log(`swinger-companion.user.js ${ver}: ${out.split('\n').length} Zeilen, Module: ${namen.join(', ')}`);
