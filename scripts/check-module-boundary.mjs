import { readFile } from 'node:fs/promises';

const compare = await readFile(new URL('../src/compare.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

const declared = new Set([...compare.matchAll(/^(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]));
const importMatch = app.match(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/compare\.js['"]/s);
if (!importMatch) throw new Error('app.js does not import compare.js');
const imported = new Set(importMatch[1].split(',').map(x => x.trim().split(/\s+as\s+/).at(-1)).filter(Boolean));
const missing = [...declared].filter(name => new RegExp(`\\b${name}\\b`).test(app) && !imported.has(name)).sort();
if (missing.length) {
  console.error('compare.js symbols used by app.js but not imported:', missing.join(', '));
  process.exit(1);
}
console.log('Module boundary check passed');
