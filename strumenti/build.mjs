// Build della guida: unisce src/ e dati/dati.json in una sola pagina, la cifra con
// StatiCrypt e scrive il risultato in docs/ (la cartella pubblicata da GitHub Pages).
// Password: variabile STATICRYPT_PASSWORD o file .env (escluso da git).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = (...a) => join(ROOT, ...a);

// .env minimale (KEY=valore)
if (existsSync(p('.env'))) {
  for (const riga of readFileSync(p('.env'), 'utf8').split('\n')) {
    const m = riga.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
if (!process.env.STATICRYPT_PASSWORD) { console.error('Manca STATICRYPT_PASSWORD (in .env).'); process.exit(1); }

const config = existsSync(p('config.local.json')) ? JSON.parse(readFileSync(p('config.local.json'), 'utf8')) : {};
config.buildTime = new Date().toISOString();
const dati = JSON.parse(readFileSync(p('dati', 'dati.json'), 'utf8'));

// controllo: nessun dato riservato nella copia integrata
const testo = JSON.stringify(dati);
const vietati = [/\bPIN\b/i, /payment reference/i, /reference number/i, /numero di conferma/i, /reservation code/i, /#[0-9a-f]{16,}/i];
for (const re of vietati) if (re.test(testo)) { console.error('Dato riservato trovato nei dati:', re); process.exit(1); }

const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
let html = readFileSync(p('src', 'index.html'), 'utf8');
const css = readFileSync(p('src', 'apple-system.css'), 'utf8') + '\n' + readFileSync(p('src', 'app.css'), 'utf8');
html = html
  .replace('<!--CSS-->', () => `<style>\n${css}\n</style>`)
  .replace('<!--DATI-->', () => `<script>window.DATI=${json(dati)};window.CONFIG=${json(config)};</script>`)
  .replace('<!--APP-->', () => `<script>\n${readFileSync(p('src', 'app.js'), 'utf8')}\n</script>`);

mkdirSync(p('build'), { recursive: true });
writeFileSync(p('build', 'index.html'), html);

if (existsSync(p('docs'))) rmSync(p('docs'), { recursive: true });
mkdirSync(p('docs'));
execFileSync(p('node_modules', '.bin', 'staticrypt'), [
  'build/index.html', '-d', 'docs', '-c', '.staticrypt.json',
  '-t', 'src/login.html', '--short', '--remember', '90',
  '--template-title', 'Vietnam',
  '--template-instructions', 'Guida di viaggio. Inserisci la password del gruppo.',
  '--template-button', 'Apri la guida',
  '--template-placeholder', 'Password',
  '--template-remember', 'Ricorda su questo dispositivo',
  '--template-error', 'Password errata. Riprova.',
  '--template-toggle-show', 'Mostra password', '--template-toggle-hide', 'Nascondi password',
], { stdio: 'inherit', env: process.env, cwd: ROOT });

for (const f of readdirSync(p('public'))) copyFileSync(p('public', f), p('docs', f));
writeFileSync(p('docs', '.nojekyll'), '');
writeFileSync(p('docs', 'robots.txt'), 'User-agent: *\nDisallow: /\n');

// controllo finale: in docs/ non devono comparire testi in chiaro del programma
const out = readdirSync(p('docs')).filter((f) => /\.(html|js|json|webmanifest|txt)$/.test(f)).map((f) => readFileSync(p('docs', f), 'utf8')).join('\n');
const spie = [...dati.tappe.map((t) => t.hotel), ...dati.giorni.slice(0, 5).map((g) => g.testo.slice(0, 30)), config.sheetId];
for (const spia of spie.filter(Boolean)) {
  if (out.includes(spia)) { console.error('ATTENZIONE: testo in chiaro in docs/:', spia); process.exit(1); }
}
console.log('Build completata: docs/ (' + Math.round(html.length / 1024) + ' KB prima della cifratura)');
