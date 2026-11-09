// Developer harness: validates a hand-written InterviewPrep JSON against INTERVIEW_SCHEMA and writes the Obsidian note.
// Usage: node scripts/offline-interview.mjs prep.json --job-title "…" --company "…" --lang fr|en --notes "…" --out DIR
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
const { INTERVIEW_SCHEMA } = load('src/shared/schema.ts');
const vault = load('src/main/vault.ts');

function validate(schema, value, where = '$', errors = []) {
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (types.length && !types.includes(actual)) {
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
const opt = (n, d) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : d);
const prepPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const outDir = opt('--out', null);
if (!prepPath || !outDir) {
  console.error('usage: node scripts/offline-interview.mjs prep.json --job-title T --company C --lang fr|en --notes N --out DIR');
  process.exit(2);
}
const prep = JSON.parse(fs.readFileSync(prepPath, 'utf8'));
const errors = validate(INTERVIEW_SCHEMA, prep);
if (errors.length) {
  console.error('SCHEMA ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
const now = new Date().toISOString();
const job = { id: 'offline', created_at: now, updated_at: now, status: 'entretien', title: opt('--job-title', ''), company: opt('--company', ''), source_url: '', posting: '', notes: '', evaluations: [], generations: [], reading_selected: [], projects_selected: [], interviews: [], answers: [] };
const run = { id: 'offline', created_at: now, lang: opt('--lang', 'fr'), model: 'session (hors CLI)', duration_ms: 0, cost_usd: null, notes: opt('--notes', ''), prep, vault_note_path: null };
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'Préparation entretien.md'), vault.interviewMarkdown(job, run), 'utf8');
fs.writeFileSync(path.join(outDir, 'interview.json'), JSON.stringify(run, null, 2), 'utf8');
console.log(JSON.stringify({ questions: prep.questions.length, use_cases: prep.use_cases.length, topics: prep.topics_to_prepare.length }));
