import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { app, type BrowserWindow } from 'electron';
import type { ProfileComposite, ProfileQuestion, ProfileSource, ProgressEvent, Settings } from '@shared/types';
import { QUESTIONS_SCHEMA } from '@shared/schema';
import { ClaudeError, runClaude } from './claude';
import { getShellEnv, resolveClaude, which } from './env';
import { getJob, getSettings, newId, runsDir, setSettings } from './store';

/**
 * Profile sources: the app must work without the Obsidian vault. The candidate's facts can come from the Obsidian
 * sheet (settings.profile_path), from imported documents (CV, letters… converted to text) and from a questionnaire
 * answered in the app. composeProfile() concatenates the enabled sources into one Markdown file handed to the prompts.
 */

const KIND_LABEL: Record<ProfileSource['kind'], string> = {
  obsidian: 'fiche Obsidian',
  document: 'document importé',
  questionnaire: 'questionnaire',
};

const TOPIC_ORDER: ProfileQuestion['topic'][] = ['identite', 'experience', 'competences', 'formation', 'langues', 'mobilite', 'motivation', 'logistique', 'autre'];
const TOPIC_LABEL: Record<ProfileQuestion['topic'], string> = {
  identite: 'Identité et contact',
  experience: 'Expériences',
  competences: 'Compétences',
  formation: 'Formation et certifications',
  langues: 'Langues',
  mobilite: 'Mobilité et disponibilité',
  motivation: 'Motivation et positionnement',
  logistique: 'Logistique (préavis, salaire, contrat)',
  autre: 'Autres',
};

const SUPPORTED = ['.docx', '.pdf', '.rtf', '.txt', '.md'];
const EXTRACT_TIMEOUT_MS = 90_000;

/** <userData>/profile, created on demand: converted documents, the questionnaire and the composite live there. */
export function profileDir(): string {
  const p = path.join(app.getPath('userData'), 'profile');
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function questionnairePath(): string {
  return path.join(profileDir(), 'Questionnaire.md');
}

function readOr(p: string, fallback: string | null): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return fallback;
  }
}

function frDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function frDateTime(d: Date): string {
  return `${frDate(d.toISOString())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** File-system friendly slug for a converted document ("CV Prénom Nom (final).docx" → "cv-sofiane-2026-final"). */
export function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'document';
}

/** Normalises text coming from any source (line endings, trailing spaces, runs of blank lines). */
export function normaliseText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t ]+$/g, ''))
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

function sourceHeading(src: ProfileSource): string {
  const verb = src.kind === 'obsidian' ? 'modifiée le' : src.kind === 'questionnaire' ? 'mis à jour le' : 'importé le';
  return `# Source : ${src.label} (${KIND_LABEL[src.kind]}, ${verb} ${frDate(src.imported_at)})`;
}

/**
 * Builds the composite profile text from every available source, in order: the Obsidian sheet when it exists, then
 * the enabled imported documents and questionnaire. Writes <userData>/profile/Profil composite.md on every call.
 * Synchronous on purpose (called at the start of every pipeline).
 */
export function composeProfile(settings: Settings): ProfileComposite {
  const dir = profileDir();
  const sources: ProfileSource[] = [];
  const blocks: string[] = [];
  let hasObsidian = false;

  if (settings.profile_path && fs.existsSync(settings.profile_path)) {
    try {
      const text = normaliseText(fs.readFileSync(settings.profile_path, 'utf8'));
      const st = fs.statSync(settings.profile_path);
      const src: ProfileSource = {
        id: 'obsidian',
        kind: 'obsidian',
        label: 'Fiche profil Obsidian',
        path: settings.profile_path,
        text_path: settings.profile_path,
        chars: text.length,
        imported_at: st.mtime.toISOString(),
        enabled: true,
      };
      if (text) {
        sources.push(src);
        blocks.push(`${sourceHeading(src)}\n\n${text}`);
        hasObsidian = true;
      }
    } catch {
      /* unreadable sheet: treated as absent */
    }
  }

  for (const src of settings.profile_sources ?? []) {
    if (!src.enabled) continue;
    const raw = readOr(src.text_path, null);
    if (raw === null) continue; // converted file deleted: skipped silently, the UI shows the row anyway
    const text = normaliseText(raw);
    if (!text) continue;
    sources.push(src);
    blocks.push(`${sourceHeading(src)}\n\n${text}`);
  }

  let text = '';
  if (blocks.length) {
    const preamble =
      blocks.length > 1
        ? `> Profil composite assemblé par ApplyDesk le ${frDateTime(new Date())} à partir de ${blocks.length} sources (${sources.map((s) => s.label).join(' ; ')}). Les faits de chaque source comptent ; en cas de contradiction, la réponse datée la plus récente prime.\n\n`
        : '';
    text = preamble + blocks.join('\n\n---\n\n') + '\n';
  }
  const compositePath = path.join(dir, 'Profil composite.md');
  try {
    fs.writeFileSync(compositePath, text, 'utf8');
  } catch {
    /* the composite file is a convenience for the generation run; the text is still returned */
  }
  return { text, sources, composite_path: compositePath, has_obsidian: hasObsidian };
}

function extractScriptPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'scripts', 'extract_text.py') : path.join(app.getAppPath(), 'resources', 'scripts', 'extract_text.py');
}

/** Runs resources/scripts/extract_text.py with the user's python3 and returns the text printed on stdout. */
export function extractWithPython(filePath: string): Promise<string> {
  const env = getShellEnv();
  const python = which('python3', env);
  if (!python) {
    return Promise.reject(new Error('python3 introuvable : installe Python 3 (python.org ou Homebrew) pour importer des .docx, .pdf ou .rtf. Les fichiers .txt et .md s’importent sans Python.'));
  }
  const script = extractScriptPath();
  if (!fs.existsSync(script)) return Promise.reject(new Error(`Script de conversion introuvable : ${script}`));
  return new Promise((resolve, reject) => {
    // Same interpreter and flags as checkEnv() in env.ts, so "python-docx présent" in the settings means the import works too.
    const child = spawn(python, [script, filePath], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`La conversion de ${path.basename(filePath)} a dépassé ${EXTRACT_TIMEOUT_MS / 1000} s.`));
    }, EXTRACT_TIMEOUT_MS);
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => {
      err += c;
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Impossible de lancer python3 : ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(err.trim() || `La conversion de ${path.basename(filePath)} a échoué (code ${code}).`));
    });
  });
}

/** Picks a converted-text path that no other source already uses. */
function uniqueTextPath(dir: string, base: string, sources: ProfileSource[], originalPath: string): string {
  let candidate = path.join(dir, `${base}.md`);
  let n = 2;
  while (sources.some((s) => s.path !== originalPath && s.text_path === candidate)) {
    candidate = path.join(dir, `${base}-${n}.md`);
    n += 1;
  }
  return candidate;
}

/**
 * Imports a CV or any document as a profile source: converts it to Markdown/text under <userData>/profile and
 * registers it in settings.profile_sources (replacing a previous import of the same file).
 */
export async function importProfileDocument(filePath: string): Promise<ProfileSource> {
  if (!filePath || !fs.existsSync(filePath)) throw new Error(`Fichier introuvable : ${filePath}`);
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath);
  if (!SUPPORTED.includes(ext)) throw new Error(`Format non pris en charge (${ext || 'sans extension'}). Formats acceptés : .docx, .pdf, .rtf, .txt, .md.`);

  let text: string;
  if (ext === '.md' || ext === '.txt') text = fs.readFileSync(filePath, 'utf8');
  else text = await extractWithPython(filePath);
  text = normaliseText(text);
  if (!text) throw new Error(`Aucun texte lisible dans ${base} (document scanné ou vide ?). Exporte-le en texte ou passe par le questionnaire.`);

  const settings = getSettings();
  const sources = settings.profile_sources ?? [];
  const dir = profileDir();
  const existing = sources.find((s) => s.kind === 'document' && s.path === filePath);
  const textPath = existing?.text_path ?? uniqueTextPath(dir, slugify(path.basename(filePath, ext)), sources, filePath);
  fs.writeFileSync(textPath, text + '\n', 'utf8');

  const src: ProfileSource = {
    id: existing?.id ?? newId(),
    kind: 'document',
    label: base,
    path: filePath,
    text_path: textPath,
    chars: text.length,
    imported_at: new Date().toISOString(),
    enabled: true,
  };
  const next = existing ? sources.map((s) => (s.id === existing.id ? src : s)) : [...sources, src];
  setSettings({ ...settings, profile_sources: next });
  return src;
}

// ---------------------------------------------------------------------------------------------- questions

function template(name: 'questions'): string {
  const candidates = [path.join(__dirname, 'prompts', `${name}.md`), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', `${name}.md`)];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error(`Modèle de prompt introuvable : ${name}.md`);
}

function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => (k in vars ? vars[k] : `{{${k}}}`));
}

function emit(win: BrowserWindow | null, e: ProgressEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send('progress', e);
}

/**
 * Asks Claude for the questions whose answers would let an honest, differentiated application be written for the
 * selected posting (or a complete profile when no posting is given). One call, no tools.
 */
export async function askProfileQuestions(win: BrowserWindow | null, jobId: string | null): Promise<ProfileQuestion[]> {
  const settings = getSettings();
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const job = jobId ? getJob(jobId) : null;
  const composite = composeProfile(settings);
  const hasQuestionnaire = composite.sources.some((s) => s.kind === 'questionnaire');
  const previous = hasQuestionnaire ? null : readOr(questionnairePath(), null);
  const prompt = fill(template('questions'), {
    TODAY: new Date().toISOString().slice(0, 10),
    PROFILE: composite.text.trim() || '(aucune source de profil)',
    POSTING: job?.posting.trim() || '(pas d’annonce : questions générales de profil)',
    EXISTING_QA: hasQuestionnaire
      ? '(les réponses précédentes figurent déjà dans <profile>, section « Questionnaire » : ne pas les redemander)'
      : previous?.trim() || '(aucune réponse précédente)',
    CURRENT_JOB: `${settings.current_job_label} — ${settings.current_salary_keur} k€ brut annuel. ${settings.current_job_notes || ''}`.trim(),
  });
  const progressJobId = jobId ?? '';
  const runDir = path.join(runsDir(), `questions-${jobId ?? 'profil'}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');

  emit(win, { type: 'status', jobId: progressJobId, task: 'questions', message: job ? 'Lecture du profil et de l’annonce, recherche des faits manquants…' : 'Lecture du profil, recherche des faits manquants…' });
  try {
    const res = await runClaude<{ questions: ProfileQuestion[]; note: string }>({
      claudePath,
      prompt,
      schema: QUESTIONS_SCHEMA,
      model: 'sonnet', // structured output only, no tool: Sonnet is enough and far cheaper than model_eval
      cwd: runDir,
      tools: [],
      allowedTools: [],
      authMode: settings.auth_mode,
      maxBudgetUsd: 2,
      onStatus: (m) => emit(win, { type: 'status', jobId: progressJobId, task: 'questions', message: m }),
      onLog: (l) => emit(win, { type: 'log', jobId: progressJobId, task: 'questions', line: l }),
    });
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(res.output, null, 2), 'utf8');
    const seen = new Set<string>();
    const questions = (res.output.questions ?? [])
      .filter((q) => q && typeof q.question === 'string' && q.question.trim())
      .map((q, i) => {
        let id = (q.id || '').trim() || `q${i + 1}`;
        while (seen.has(id)) id = `${id}-${i + 1}`;
        seen.add(id);
        return { ...q, id, topic: TOPIC_ORDER.includes(q.topic) ? q.topic : 'autre', why: q.why ?? '', placeholder: q.placeholder ?? '' };
      });
    if (res.output.note?.trim()) emit(win, { type: 'log', jobId: progressJobId, task: 'questions', line: res.output.note.trim().slice(0, 400) });
    emit(win, { type: 'done', jobId: progressJobId, task: 'questions' });
    return questions;
  } catch (e) {
    const err = e as ClaudeError;
    emit(win, { type: 'error', jobId: progressJobId, task: 'questions', message: err.message + (err.details ? `\n${err.details}` : '') });
    throw err;
  }
}

/** Renders one dated section of the questionnaire: answers grouped by topic, "**Q** — R" bullets. */
export function questionnaireSection(answers: Array<{ question: string; answer: string; topic: string }>, date: Date): string {
  const kept = answers.filter((a) => a.answer.trim() && a.question.trim());
  const lines: string[] = [`## Réponses du ${frDateTime(date)}`, ''];
  const inline = (s: string) => s.trim().replace(/\s*\n\s*/g, ' ');
  for (const topic of TOPIC_ORDER) {
    const rows = kept.filter((a) => ((TOPIC_ORDER as string[]).includes(a.topic) ? a.topic : 'autre') === topic);
    if (!rows.length) continue;
    lines.push(`### ${TOPIC_LABEL[topic]}`, '');
    for (const a of rows) lines.push(`- **${inline(a.question)}** — ${inline(a.answer)}`);
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Appends the answers to <userData>/profile/Questionnaire.md (dated section) and keeps exactly one source of kind
 * 'questionnaire' in settings (id 'questionnaire'), re-enabled since the user just answered.
 */
export async function saveQuestionnaire(answers: Array<{ question: string; answer: string; topic: string }>): Promise<ProfileSource> {
  const kept = answers.filter((a) => a.answer.trim() && a.question.trim());
  if (!kept.length) throw new Error('Aucune réponse à enregistrer : remplis au moins une case.');
  const qPath = questionnairePath();
  const now = new Date();
  let text = readOr(qPath, '') ?? '';
  if (!text.trim()) {
    text = '# Questionnaire ApplyDesk\n\n> Réponses données par le candidat dans l’application, datées. Chaque réponse est un fait sur le candidat ; en cas de contradiction entre deux réponses, la plus récente prime.\n';
  }
  text = text.replace(/\s*$/, '') + '\n\n' + questionnaireSection(kept, now);
  fs.writeFileSync(qPath, text, 'utf8');
  const total = (text.match(/^- \*\*/gm) ?? []).length;

  const settings = getSettings();
  const sources = settings.profile_sources ?? [];
  const prev = sources.find((s) => s.id === 'questionnaire' || s.kind === 'questionnaire');
  const src: ProfileSource = {
    id: 'questionnaire',
    kind: 'questionnaire',
    label: `Questionnaire (${total} réponse${total > 1 ? 's' : ''} au total)`,
    path: qPath,
    text_path: qPath,
    chars: text.length,
    imported_at: now.toISOString(),
    enabled: true,
  };
  const next = prev ? sources.map((s) => (s === prev ? src : s)).filter((s, i, arr) => s.kind !== 'questionnaire' || arr.indexOf(s) === i) : [...sources, src];
  setSettings({ ...settings, profile_sources: next });
  return src;
}
