// Developer harness: runs the generation prompt outside Electron, exactly like the app does.
// Usage: node scripts/gen-cli.mjs posting.txt --eval result.json --lang fr|en [--folder "YYYY-MM Company — Role"] [--model opus] [--out gen.json]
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
const postingPath = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const evalPath = opt('--eval', null);
const lang = opt('--lang', 'en');
const model = opt('--model', 'opus');
const out = opt('--out', null);
if (!postingPath) {
  console.error('usage: node scripts/gen-cli.mjs posting.txt --eval result.json --lang fr|en');
  process.exit(2);
}

const built = esbuild.buildSync({ entryPoints: [path.join(root, 'src/shared/schema.ts')], bundle: true, write: false, format: 'cjs', platform: 'node' });
const mod = { exports: {} };
new Function('module', 'exports', built.outputFiles[0].text)(mod, mod.exports);
const schema = mod.exports.GENERATION_SCHEMA;

const HOME = os.homedir();
const VAULT = path.join(HOME, 'Documents/Obsidian');
const paths = {
  vault_candidatures: path.join(VAULT, 'Candidatures'),
  session_candidatures: path.join(HOME, 'Documents/Candidatures'),
  skill: path.join(HOME, '.claude/skills/candidature-ats'),
  profile: path.join(VAULT, 'Profil.md'),
};
const evaluation = evalPath ? JSON.parse(fs.readFileSync(evalPath, 'utf8')) : null;
const posting = fs.readFileSync(postingPath, 'utf8').trim();
const now = new Date();
const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const clean = (s) => s.replace(/[\/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
const folder = opt('--folder', evaluation ? `${ym} ${clean(evaluation.meta.company)} — ${clean(evaluation.meta.title)}` : `${ym} Test — Poste`);
const today = now.toISOString().slice(0, 10);

const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'applydesk-gen-'));
const jobFile = path.join(runDir, 'job.json');
fs.writeFileSync(
  jobFile,
  JSON.stringify(
    {
      posting,
      source_url: '',
      lang,
      folder,
      theme: 'default',
      paths,
      evaluation: evaluation
        ? {
            meta: evaluation.meta,
            score: { overall: 0, interview_chance: evaluation.score.interview_chance },
            requirements: evaluation.requirements,
            keywords: evaluation.keywords,
            pitch: evaluation.pitch,
          }
        : null,
      instructions: opt('--instructions', ''),
      user_notes: '',
      cover_email: { wanted: args.includes('--email'), lang: opt('--email-lang', lang) },
      signature_image: fs.existsSync(path.join(HOME, '.claude/skills/candidature-ats/assets/signature.png')) ? path.join(HOME, '.claude/skills/candidature-ats/assets/signature.png') : null,
      reading_selected: [],
      today,
    },
    null,
    2,
  ),
);

function summary(ev) {
  if (!ev) return '(pas d’évaluation : analyse l’annonce toi-même avec les mêmes règles)';
  return [
    `Chance d’entretien ~${Math.round(ev.score.interview_chance)} %. Niveau visé : ${ev.pitch.target_level}.`,
    `Différenciateurs : ${ev.pitch.differentiators.join(' | ')}`,
    `Manques à dire franchement : ${ev.pitch.gaps_to_state.join(' | ')}`,
    `Exigences : ${ev.requirements.map((r) => `${r.kind === 'must' ? '[must]' : '[nice]'} ${r.text} → ${r.status} (${r.evidence})`).join(' ; ')}`,
    `Mots-clés ATS vrais pour le profil : ${ev.keywords.filter((k) => k.in_profile).map((k) => k.keyword).join(', ')}`,
    `Mots-clés absents du profil (ne pas revendiquer) : ${ev.keywords.filter((k) => !k.in_profile).map((k) => k.keyword).join(', ')}`,
  ].join('\n');
}

const tpl = fs.readFileSync(path.join(root, 'src/main/prompts/generate.md'), 'utf8');
const vars = {
  JOB_FILE: jobFile,
  LANG: lang,
  FOLDER: folder,
  VAULT_CANDIDATURES: paths.vault_candidatures,
  SESSION_CANDIDATURES: paths.session_candidatures,
  SKILL_PATH: paths.skill,
  PROFILE_PATH: paths.profile,
  EVALUATION_SUMMARY: summary(evaluation),
  INSTRUCTIONS: opt('--instructions', '(aucune consigne particulière)'),
  TODAY: today,
  READING_SELECTED: '(aucune lecture retenue : ne pas ajouter de section lectures)',
  SIGNATURE_IMAGE: fs.existsSync(path.join(HOME, '.claude/skills/candidature-ats/assets/signature.png')) ? path.join(HOME, '.claude/skills/candidature-ats/assets/signature.png') : '(aucune image : pas de clé signature_image dans la spec)',
  THEME: JSON.stringify(opt('--theme', 'default')),
  COVER_EMAIL: args.includes('--email') ? `OUI, en ${opt('--email-lang', lang) === 'fr' ? 'français' : 'anglais'} : rédiger le mail d’accompagnement (voir section 3.6) et le renvoyer dans \`cover_email\`.` : 'NON : ne pas rédiger de mail, renvoyer `cover_email: null`.',
};
const prompt = tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => (k in vars ? vars[k] : `{{${k}}}`));
console.error(`run dir: ${runDir}\nfolder: ${folder}`);

const claudeArgs = ['-p', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema), '--model', model, '--no-session-persistence', '--allowedTools', 'Skill', 'Read', 'Glob', 'Grep', 'Write', 'Edit', 'TodoWrite', 'Bash(python3 *)', 'Bash(python3.* *)', 'Bash(cp *)', 'Bash(cmp *)', 'Bash(mkdir *)', 'Bash(ls *)', 'Bash(cat *)', 'Bash(head *)', 'Bash(tail *)', 'Bash(wc *)', 'Bash(test *)', 'Bash(soffice *)', '--add-dir', paths.vault_candidatures, '--add-dir', paths.session_candidatures, '--add-dir', paths.skill, '--add-dir', path.dirname(paths.profile), '--max-budget-usd', '15'];
const started = Date.now();
const child = spawn('claude', claudeArgs, { cwd: runDir, stdio: ['pipe', 'pipe', 'inherit'] });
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
      if (ev.type === 'assistant')
        for (const b of ev.message?.content ?? []) {
          if (b.type === 'tool_use') console.error(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${b.name} ${JSON.stringify(b.input).slice(0, 140)}`);
          else if (b.type === 'text') console.error(`[text] ${b.text.slice(0, 200).replace(/\n/g, ' ')}`);
        }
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
    console.error(String(result.result).slice(0, 3000));
    process.exit(1);
  }
  const o = result.structured_output;
  if (out) fs.writeFileSync(out, JSON.stringify(o, null, 2));
  console.log(JSON.stringify(o, null, 2));
});
child.stdin.end(prompt);
