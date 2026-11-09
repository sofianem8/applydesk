// Developer harness: takes an evaluation JSON produced by hand (or by any model), validates it against
// EVALUATION_SCHEMA, computes the derived scores like the app, and writes the Obsidian-style note.
// Usage: node scripts/offline-eval.mjs evaluation.json posting.txt --out DIR [--source URL] [--selected "Title 1" "Title 2"]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const esbuild = require(path.join(root, 'node_modules/esbuild'));

function load(entry) {
  const built = esbuild.buildSync({ entryPoints: [path.join(root, entry)], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['electron'] });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
}
const { EVALUATION_SCHEMA } = load('src/shared/schema.ts');
const vault = load('src/main/vault.ts');

// Minimal JSON-schema checker for the subset used in schema.ts (type, required, properties, enum, min/max, items, additionalProperties).
function validate(schema, value, where = '$', errors = []) {
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (types.length && !types.includes(actual) && !(actual === 'number' && types.includes('integer'))) {
    errors.push(`${where}: expected ${types.join('|')}, got ${actual}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${where}: ${JSON.stringify(value)} not in ${JSON.stringify(schema.enum)}`);
  if (actual === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${where}: ${value} < ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${where}: ${value} > ${schema.maximum}`);
  }
  if (actual === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) errors.push(`${where}: missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) validate(schema.properties[k], v, `${where}.${k}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${where}: unexpected key ${k}`);
    }
  }
  if (actual === 'array') {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${where}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${where}: more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => validate(schema.items, v, `${where}[${i}]`, errors));
  }
  return errors;
}

const args = process.argv.slice(2);
const [evalPath, postingPath] = args.filter((a) => !a.startsWith('--') && !['--out', '--source'].includes(args[args.indexOf(a) - 1]) && !(args.indexOf('--selected') >= 0 && args.indexOf(a) > args.indexOf('--selected')));
const opt = (n, d) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : d);
const outDir = opt('--out', null);
const selected = args.indexOf('--selected') >= 0 ? args.slice(args.indexOf('--selected') + 1).filter((a) => !a.startsWith('--')) : [];
if (!evalPath || !postingPath || !outDir) {
  console.error('usage: node scripts/offline-eval.mjs evaluation.json posting.txt --out DIR [--source URL] [--selected titles…]');
  process.exit(2);
}
const evaluation = JSON.parse(fs.readFileSync(evalPath, 'utf8'));
const errors = validate(EVALUATION_SCHEMA, evaluation);
if (errors.length) {
  console.error('SCHEMA ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
const derived = vault.computeDerived(evaluation);
const now = new Date().toISOString();
const job = {
  id: 'offline',
  created_at: now,
  updated_at: now,
  status: 'evalue',
  title: evaluation.meta.title,
  company: evaluation.meta.company,
  source_url: opt('--source', ''),
  posting: fs.readFileSync(postingPath, 'utf8').trim(),
  notes: '',
  evaluations: [],
  generations: [],
  reading_selected: selected,
  projects_selected: [],
  interviews: [],
  answers: [],
};
const run = { id: 'offline', created_at: now, model: 'session (hors CLI)', web_search: false, duration_ms: 0, cost_usd: null, profile_mtime: fs.statSync(path.join(process.env.HOME, 'Documents/Obsidian/Profil.md')).mtime.toISOString(), evaluation, derived, vault_note_path: null };
job.evaluations.push(run);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'Évaluation du poste.md'), vault.evaluationMarkdown(job, run), 'utf8');
fs.writeFileSync(path.join(outDir, 'evaluation.json'), JSON.stringify({ job, run }, null, 2), 'utf8');
console.log(JSON.stringify({ derived, folder: vault.applicationFolderName(evaluation.meta.company, evaluation.meta.title) }, null, 2));
