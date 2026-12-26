// Gives every script, stylesheet and data link the same version tag, taken from
// the file contents. A browser then never pairs a new page with old cached files.
//   node tools/stamp.mjs          update the tags (run before each commit)
//   node tools/stamp.mjs --check  exit 1 if they are out of date
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8');
const files = ['index.html', 'css/style.css', ...readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js')).sort().map(f => 'js/' + f)];
const plain = f => read(f).replace(/\?v=[0-9a-f]{8}/g, '');
const hash = createHash('sha256'); for (const f of [...files, 'data/ideal.json']) hash.update(f + '\0' + plain(f) + '\0');
const v = hash.digest('hex').slice(0, 8), old = [];
for (const f of files) {
  const next = plain(f).replace(/(['"])((?:\.\.?|css|js)\/[\w./-]+\.(?:js|json|css))\1/g, `$1$2?v=${v}$1`);
  if (next !== read(f)) { old.push(f); if (!process.argv.includes('--check')) writeFileSync(new URL(f, root), next); }
}
if (process.argv.includes('--check') && old.length) { console.error('Out of date, run npm run stamp: ' + old.join(', ')); process.exit(1); }
console.log(`Version ${v}`);
