// Developer harness: runs the evaluation prompt outside Electron, exactly like the app does.
// Usage: node scripts/eval-cli.mjs posting.txt [--model opus] [--no-web] [--out result.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const esbuild = require(path.join(root, 'node_modules/esbuild'));

const args = process.argv.slice(2);
const postingPath = args.find((a) => !a.startsWith('--'));
if (!postingPath) {
  console.error('usage: node scripts/eval-cli.mjs posting.txt [--model opus] [--no-web] [--out result.json]');
  process.exit(2);
}
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const model = opt('--model', 'opus');
const web = !args.includes('--no-web');
const out = opt('--out', null);

const built = esbuild.buildSync({ entryPoints: [path.join(root, 'src/shared/schema.ts')], bundle: true, write: false, format: 'cjs', platform: 'node' });
const mod = { exports: {} };
new Function('module', 'exports', built.outputFiles[0].text)(mod, mod.exports);
const schema = mod.exports.EVALUATION_SCHEMA;
function loadTs(entry) {
  const b = esbuild.buildSync({ entryPoints: [path.join(root, entry)], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['electron'] });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', b.outputFiles[0].text)(m, m.exports, require);
  return m.exports;
}
const lib = loadTs('src/main/library.ts');
const know = loadTs('src/main/knowledge.ts');

const VAULT = path.join(os.homedir(), 'Documents/Obsidian');
const profile = fs.readFileSync(path.join(VAULT, 'Profil.md'), 'utf8');
const strategy = fs.readFileSync(path.join(VAULT, 'Où postuler.md'), 'utf8');
const tpl = fs.readFileSync(path.join(root, 'src/main/prompts/evaluate.md'), 'utf8');
const vars = {
  TODAY: new Date().toISOString().slice(0, 10),
  POSTING: fs.readFileSync(postingPath, 'utf8').trim(),
  SOURCE_URL: '(non fournie)',
  PROFILE: profile,
  STRATEGY_NOTE: strategy,
  CURRENT_JOB: '',
  CURRENT_SALARY_KEUR: '38',
  CURRENT_JOB_NOTES: '',
  TRUTH_RULES: '(aucune règle particulière : s’en tenir strictement à la fiche)',
  WEB_SEARCH_RULE: web
    ? 'Tu peux utiliser WebSearch au plus 4 fois, uniquement pour vérifier des fourchettes de salaire (guides Hays, Michael Page, Robert Walters, Glassdoor, grilles EPSO, fonction-publique.public.lu). Aucun autre outil.'
    : 'Tu n’as accès à aucun outil : réponds uniquement à partir des informations fournies et de tes connaissances, en qualifiant la fiabilité des chiffres.',
  USER_NOTES: opt('--notes', '(aucune)'),
  LIBRARY: lib.libraryForPrompt(lib.readLibrary(VAULT)),
  PROJECTS: know.projectsForPrompt(know.readProjects(VAULT)),
};
const prompt = tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => (k in vars ? vars[k] : `{{${k}}}`));
const leftover = prompt.match(/\{\{[A-Z_]+\}\}/g);
if (leftover) console.error('Placeholders non remplacés :', leftover);

const claudeArgs = ['-p', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema), '--model', model, '--no-session-persistence', '--tools', web ? 'WebSearch' : '', ...(web ? ['--allowedTools', 'WebSearch'] : [])];
const started = Date.now();
const env = { ...process.env };
if (args.includes('--subscription')) { delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_BASE_URL; delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT; delete env.CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH; }
const child = spawn('claude', claudeArgs, { stdio: ['pipe', 'pipe', 'inherit'], env });
let buf = '';
let result = null;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    try {
      const ev = JSON.parse(line);
      if (ev.type === 'assistant') for (const b of ev.message?.content ?? []) if (b.type === 'tool_use') console.error(`[tool] ${b.name} ${JSON.stringify(b.input).slice(0, 120)}`);
      if (ev.type === 'result') result = ev;
    } catch {
      /* ignore */
    }
  }
});
child.on('close', () => {
  const dur = ((Date.now() - started) / 1000).toFixed(0);
  if (!result) {
    console.error('no result');
    process.exit(1);
  }
  console.error(`done in ${dur}s, cost ${result.total_cost_usd?.toFixed(2)} $, is_error=${result.is_error}, turns=${result.num_turns}`);
  if (result.is_error || !result.structured_output) {
    console.error(String(result.result).slice(0, 2000));
    process.exit(1);
  }
  const o = result.structured_output;
  if (out) fs.writeFileSync(out, JSON.stringify(o, null, 2));
  const dims = o.score.dimensions;
  const w = dims.reduce((a, d) => a + d.weight, 0);
  const overall = Math.round(dims.reduce((a, d) => a + d.score * d.weight, 0) / w);
  console.log(`\n${o.meta.company} — ${o.meta.title} (${o.meta.location}, ${o.meta.contract}, ${o.meta.seniority})`);
  console.log(`overall=${overall} interview=${o.score.interview_chance} reco=${o.pitch.recommendation}`);
  console.log(`verdict: ${o.score.verdict_line}`);
  console.log(`dims: ${dims.map((d) => `${d.key}=${d.score}×${d.weight}`).join(', ')}`);
  console.log(`requirements: ${o.requirements.length} (${o.requirements.filter((r) => r.status === 'covered').length} covered, ${o.requirements.filter((r) => r.status === 'partial').length} partial, ${o.requirements.filter((r) => r.status === 'missing').length} missing)`);
  console.log(`keywords: ${o.keywords.length} (${o.keywords.filter((k) => k.in_profile).length} in profile)`);
  console.log(`packages: ${o.packages.rows.map((r) => `${r.step}: ${r.gross_annual_min_keur}-${r.gross_annual_max_keur} k€ (${r.reliability})`).join(' | ')}`);
  console.log(`trajectory: ${o.comparison.trajectory.map((t) => `${t.horizon}: ${t.if_join_pay_keur} vs ${t.if_stay_pay_keur}`).join(' | ')}`);
  console.log(`décision: ${(o.comparison.decision ?? []).map((d) => `${d.label} → ${d.advantage}`).join(' · ')}; IA ${o.comparison.ai_exposure.status}`);
  console.log(`verdict: ${o.comparison.verdict}`);
  console.log(`questions: ${o.pitch.questions_for_user.join(' / ')}`);
});
child.stdin.end(prompt);
