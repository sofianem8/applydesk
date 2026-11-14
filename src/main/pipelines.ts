import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import type { ChatMessage, Evaluation, EvaluationRun, GenerateOptions, GenerationResult, GenerationRun, InterviewPrep, InterviewRun, Job, ProgressEvent } from '@shared/types';
import { CHAT_SCHEMA, EVALUATION_SCHEMA, GENERATION_SCHEMA, INTERVIEW_SCHEMA } from '@shared/schema';
import { ClaudeError, runClaude } from './claude';
import { resolveClaude } from './env';
import { getJob, getSettings, loadState, newId, runsDir, upsertJob } from './store';
import { maybeAlert } from './alert';
import { applicationFolderName, computeDerived, writeEvaluationNote, writeInterviewNote, writeTrackingNote } from './vault';
import { libraryForPrompt, readLibrary } from './library';
import { composeProfile } from './profile';
import { projectsForPrompt, readProjects } from './knowledge';

const running = new Map<string, ChildProcess>();

/** What the generation run may do without asking: the skill's scripts, file reads/writes, copies and checks. */
export const GENERATION_ALLOWED_TOOLS = [
  'Skill',
  'Read',
  'Glob',
  'Grep',
  'Write',
  'Edit',
  'TodoWrite',
  'Bash(python3 *)',
  'Bash(python3.* *)',
  'Bash(cp *)',
  'Bash(cmp *)',
  'Bash(mkdir *)',
  'Bash(ls *)',
  'Bash(cat *)',
  'Bash(head *)',
  'Bash(tail *)',
  'Bash(wc *)',
  'Bash(test *)',
  'Bash(soffice *)',
];

export function cancelJob(id: string): void {
  const child = running.get(id);
  if (!child || child.killed) return;
  child.kill('SIGTERM');
  // Si le CLI ignore SIGTERM, l'arrêt est forcé après quelques secondes.
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 5000).unref();
}

/** The « Questions » tab runs apart from evaluation / generation / interview, so a question can be asked while they run. */
const chatKey = (id: string) => `chat:${id}`;

export function cancelAsk(id: string): void {
  cancelJob(chatKey(id));
}

export function isRunning(id: string): boolean {
  return running.has(id);
}

function emit(win: BrowserWindow | null, e: ProgressEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send('progress', e);
}

export function template(name: 'evaluate' | 'generate' | 'interview' | 'apply' | 'chat'): string {
  // dist/main/index.js -> prompts are copied next to it at build time (see package.json build:prompts)
  const candidates = [path.join(__dirname, 'prompts', `${name}.md`), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', `${name}.md`)];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error(`Modèle de prompt introuvable : ${name}.md`);
}

export function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => (k in vars ? vars[k] : `{{${k}}}`));
}

/** The user's notes plus the precisions he gave on points raised earlier, as one block for the prompts. */
export function userNotesBlock(job: Job): string {
  const parts: string[] = [];
  if (job.notes?.trim()) parts.push(job.notes.trim());
  const answered = (job.answers ?? []).filter((a) => a.answer.trim());
  if (answered.length) {
    parts.push('Précisions données par le candidat (faits à prendre en compte, ils priment sur « absent de la fiche » et ne sont plus à redemander) :');
    const label = (a: Job['answers'][number]) => (a.source === 'exigence' ? `Exigence « ${a.question.trim()} »` : a.source === 'mot_cle' ? `Mot-clé ATS « ${a.question.trim()} »` : a.question.trim() || 'Précision');
    for (const a of answered) parts.push(`- ${label(a)} → ${a.answer.trim()}`);
  }
  return parts.join('\n') || '(aucune)';
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function readOr(p: string, fallback: string): string {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return fallback;
  }
}

function profileMtime(p: string): string {
  try {
    return fs.statSync(p).mtime.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

export async function evaluateJob(win: BrowserWindow | null, id: string): Promise<Job> {
  const settings = getSettings();
  const job = getJob(id);
  if (!job.posting.trim()) throw new Error('Colle d’abord le texte de l’annonce.');
  if (running.has(id)) throw new Error('Un traitement est déjà en cours pour cette annonce.');
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const composite = composeProfile(settings);
  if (!composite.text.trim()) throw new Error('Aucune source de profil : lie la fiche Obsidian, importe un CV ou réponds au questionnaire (menu Profil).');

  const profile = composite.text;
  const strategy = readOr(settings.strategy_note_path, '(note de stratégie absente)');
  const webRule = settings.web_search
    ? 'Tu peux utiliser WebSearch au plus 4 fois, uniquement pour vérifier des fourchettes de salaire (guides Hays, Michael Page, Robert Walters, Glassdoor, grilles EPSO, fonction-publique.public.lu). Aucun autre outil.'
    : 'Tu n’as accès à aucun outil : réponds uniquement à partir des informations fournies et de tes connaissances, en qualifiant la fiabilité des chiffres.';
  const prompt = fill(template('evaluate'), {
    TODAY: todayIso(),
    POSTING: job.posting.trim(),
    SOURCE_URL: job.source_url || '(non fournie)',
    PROFILE: profile,
    STRATEGY_NOTE: strategy,
    CURRENT_JOB: settings.current_job_label,
    CURRENT_SALARY_KEUR: String(settings.current_salary_keur),
    CURRENT_JOB_NOTES: settings.current_job_notes || '(aucune)',
    TRUTH_RULES: settings.truth_rules?.trim() || '(aucune règle particulière : s’en tenir strictement à la fiche)',
    WEB_SEARCH_RULE: webRule,
    USER_NOTES: userNotesBlock(job),
    LIBRARY: settings.use_library ? libraryForPrompt(readLibrary(settings.vault_path)) : '(fonction désactivée : renvoyer une liste vide)',
    PROJECTS: settings.use_projects
      ? projectsForPrompt(readProjects(settings.vault_path, settings.project_folders.split(',').map((s) => s.trim()).filter(Boolean)))
      : '(fonction désactivée : renvoyer une liste vide)',
  });

  const runDir = path.join(runsDir(), `eval-${id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');

  emit(win, { type: 'status', jobId: id, task: 'evaluate', message: 'Lecture de la fiche profil et de l’annonce…' });
  const started = Date.now();
  try {
    const res = await runClaude<Evaluation>({
      claudePath,
      prompt,
      schema: EVALUATION_SCHEMA,
      model: settings.model_eval,
      cwd: runDir,
      tools: settings.web_search ? ['WebSearch'] : [],
      allowedTools: settings.web_search ? ['WebSearch'] : [],
      authMode: settings.auth_mode,
      maxBudgetUsd: 6,
      register: (child) => running.set(id, child),
      onStatus: (m) => emit(win, { type: 'status', jobId: id, task: 'evaluate', message: m }),
      onLog: (l) => emit(win, { type: 'log', jobId: id, task: 'evaluate', line: l }),
    });
    emit(win, { type: 'status', jobId: id, task: 'evaluate', message: 'Calcul du score et enregistrement…' });
    const evaluation = res.output;
    const run: EvaluationRun = {
      id: newId(),
      created_at: new Date().toISOString(),
      model: settings.model_eval,
      web_search: settings.web_search,
      duration_ms: res.duration_ms || Date.now() - started,
      cost_usd: res.cost_usd,
      profile_mtime: composite.has_obsidian ? profileMtime(settings.profile_path) : new Date().toISOString(),
      evaluation,
      derived: computeDerived(evaluation),
      vault_note_path: null,
    };
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(evaluation, null, 2), 'utf8');
    const fresh = getJob(id);
    fresh.title = evaluation.meta.title || fresh.title;
    fresh.company = evaluation.meta.company || fresh.company;
    try {
      run.vault_note_path = writeEvaluationNote(settings, fresh, run);
    } catch (e) {
      emit(win, { type: 'log', jobId: id, task: 'evaluate', line: `Note Obsidian non écrite : ${(e as Error).message}` });
    }
    fresh.evaluations.unshift(run);
    if (fresh.status === 'nouveau') fresh.status = 'evalue';
    upsertJob(fresh);
    try {
      writeTrackingNote(settings, loadState().jobs);
    } catch {
      /* non-blocking */
    }
    void maybeAlert(settings, fresh, (line) => emit(win, { type: 'log', jobId: id, task: 'evaluate', line }));
    emit(win, { type: 'done', jobId: id, task: 'evaluate' });
    return fresh;
  } catch (e) {
    const err = e as ClaudeError;
    emit(win, { type: 'error', jobId: id, task: 'evaluate', message: err.message + (err.details ? `\n${err.details}` : '') });
    throw err;
  } finally {
    running.delete(id);
  }
}

function evaluationSummary(job: Job): string {
  const run = job.evaluations[0];
  if (!run) return '(pas d’évaluation : analyse l’annonce toi-même avec les mêmes règles)';
  const ev = run.evaluation;
  const lines = [
    `Score ${run.derived.overall}/100, chance d’entretien ~${Math.round(ev.score.interview_chance)} %. Niveau visé : ${ev.pitch.target_level}.`,
    `Différenciateurs : ${ev.pitch.differentiators.join(' | ')}`,
    `Manques à dire franchement : ${ev.pitch.gaps_to_state.join(' | ')}`,
    `Exigences : ${ev.requirements.map((r) => `${r.kind === 'must' ? '[must]' : '[nice]'} ${r.text} → ${r.status} (${r.evidence})`).join(' ; ')}`,
    `Mots-clés ATS vrais pour le profil : ${ev.keywords.filter((k) => k.in_profile).map((k) => k.keyword).join(', ')}`,
    `Mots-clés absents du profil (ne pas revendiquer) : ${ev.keywords.filter((k) => !k.in_profile).map((k) => k.keyword).join(', ')}`,
  ];
  return lines.join('\n');
}

export async function generateDocuments(
  win: BrowserWindow | null,
  id: string,
  lang: 'fr' | 'en',
  optionsIn: GenerateOptions = {},
): Promise<Job> {
  const options: GenerateOptions = optionsIn ?? {};
  const settings = getSettings();
  const job = getJob(id);
  if (!job.posting.trim()) throw new Error('Colle d’abord le texte de l’annonce.');
  if (running.has(id)) throw new Error('Un traitement est déjà en cours pour cette annonce.');
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  if (!fs.existsSync(path.join(settings.skill_path, 'SKILL.md'))) throw new Error(`Skill candidature-ats introuvable : ${settings.skill_path}`);
  const compositeGen = composeProfile(settings);
  if (!compositeGen.text.trim()) throw new Error('Aucune source de profil : lie la fiche Obsidian, importe un CV ou réponds au questionnaire (menu Profil).');
  const profilePathForRun = compositeGen.has_obsidian && compositeGen.sources.length === 1 ? settings.profile_path : compositeGen.composite_path;

  const run0 = job.evaluations[0];
  const company = run0?.evaluation.meta.company || job.company || 'Entreprise';
  const title = run0?.evaluation.meta.title || job.title || 'Poste';
  const folder = applicationFolderName(company, title, new Date(job.created_at));
  const runDir = path.join(runsDir(), `gen-${id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(settings.session_candidatures_path, { recursive: true });

  const jobFile = path.join(runDir, 'job.json');
  const statusForCv = (s: string) => (s === 'lu' ? 'lu' : 'en cours');
  const readingSelected = (run0?.evaluation.reading ?? [])
    .filter((r) => job.reading_selected.includes(r.title))
    .map((r) => ({ title: r.title, author: r.author, status: statusForCv(r.status), cv_line: r.cv_line, why: r.why }));
  const signature = settings.signature_image && fs.existsSync(settings.signature_image) ? settings.signature_image : null;
  const projectsSelected = (run0?.evaluation.projects ?? [])
    .filter((p) => job.projects_selected.includes(p.path))
    .map((p) => ({ ...p, absolute_path: path.join(settings.vault_path, p.path) }));
  const jobPayload = {
    posting: job.posting.trim(),
    source_url: job.source_url || '',
    lang,
    folder,
    theme: options.theme || 'default',
    reading_selected: readingSelected,
    projects_selected: projectsSelected,
    signature_image: signature,
    cover_email: options.cover_email?.wanted ? { wanted: true, lang: options.cover_email.lang } : { wanted: false, lang },
    paths: {
      vault_candidatures: settings.vault_candidatures_path,
      session_candidatures: settings.session_candidatures_path,
      skill: settings.skill_path,
      profile: profilePathForRun,
    },
    evaluation: run0
      ? {
          meta: run0.evaluation.meta,
          score: { overall: run0.derived.overall, interview_chance: run0.evaluation.score.interview_chance },
          requirements: run0.evaluation.requirements,
          keywords: run0.evaluation.keywords,
          pitch: run0.evaluation.pitch,
        }
      : null,
    instructions: options.instructions?.trim() || '',
    user_notes: userNotesBlock(job) === '(aucune)' ? '' : userNotesBlock(job),
    today: todayIso(),
  };
  fs.writeFileSync(jobFile, JSON.stringify(jobPayload, null, 2), 'utf8');

  const prompt = fill(template('generate'), {
    JOB_FILE: jobFile,
    LANG: lang,
    FOLDER: folder,
    VAULT_CANDIDATURES: settings.vault_candidatures_path,
    SESSION_CANDIDATURES: settings.session_candidatures_path,
    SKILL_PATH: settings.skill_path,
    PROFILE_PATH: profilePathForRun,
    EVALUATION_SUMMARY: evaluationSummary(job),
    INSTRUCTIONS: [options.instructions?.trim(), (job.answers ?? []).some((a) => a.answer.trim()) ? `Précisions et corrections du candidat (clé user_notes du fichier de poste) : les intégrer dans le CV, la lettre et le mail, et retirer tout élément que ces précisions contredisent.\n${userNotesBlock(job)}` : ''].filter(Boolean).join('\n\n') || '(aucune consigne particulière)',
    TODAY: todayIso(),
    READING_SELECTED: readingSelected.length
      ? readingSelected.map((r) => `- « ${r.title} » — ${r.author} (${r.status}) : ${r.cv_line}`).join('\n')
      : '(aucune lecture retenue : ne pas ajouter de section lectures)',
    SIGNATURE_IMAGE: signature ?? '(aucune image : pas de clé signature_image dans la spec)',
    THEME: JSON.stringify(options.theme || 'default'),
    PROJECTS_SELECTED: projectsSelected.length
      ? projectsSelected.map((p) => `- ${p.name} (${p.kind}, ${p.confidentiality}) — note : ${p.absolute_path}\n  Preuve proposée : ${p.proof_line}${p.to_verify ? `\n  À vérifier : ${p.to_verify}` : ''}`).join('\n')
      : '(aucun projet retenu)',
    COVER_EMAIL: options.cover_email?.wanted
      ? `OUI, en ${options.cover_email.lang === 'fr' ? 'français' : 'anglais'} : rédiger le mail d’accompagnement (voir section 3.6) et le renvoyer dans \`cover_email\`.`
      : 'NON : ne pas rédiger de mail, renvoyer `cover_email: null`.',
  });
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');

  const genRun: GenerationRun = {
    id: newId(),
    created_at: new Date().toISOString(),
    lang,
    model: options.model || settings.model_gen,
    duration_ms: 0,
    cost_usd: null,
    result: null,
    error: null,
    log: [],
  };
  const started = Date.now();
  emit(win, { type: 'status', jobId: id, task: 'generate', message: 'Démarrage de Claude Code avec le skill candidature-ats…' });
  try {
    const res = await runClaude<GenerationResult>({
      claudePath,
      prompt,
      schema: GENERATION_SCHEMA,
      model: options.model || settings.model_gen,
      cwd: runDir,
      tools: null,
      allowedTools: GENERATION_ALLOWED_TOOLS,
      authMode: settings.auth_mode,
      addDirs: [settings.vault_candidatures_path, settings.session_candidatures_path, settings.skill_path, path.dirname(profilePathForRun), settings.vault_path].filter((p) => fs.existsSync(p)),
      maxBudgetUsd: 15,
      register: (child) => running.set(id, child),
      onStatus: (m) => {
        genRun.log.push(m);
        emit(win, { type: 'status', jobId: id, task: 'generate', message: m });
      },
      onLog: (l) => {
        genRun.log.push(l);
        emit(win, { type: 'log', jobId: id, task: 'generate', line: l });
      },
    });
    genRun.result = res.output;
    genRun.cost_usd = res.cost_usd;
    genRun.duration_ms = res.duration_ms || Date.now() - started;
    // Fill missing paths from what is on disk, so the UI can open files even if the model omitted one.
    for (const f of genRun.result.files) {
      if (!f.path_vault && f.path_session) {
        const cand = path.join(settings.vault_candidatures_path, folder, path.basename(f.path_session));
        if (fs.existsSync(cand)) f.path_vault = cand;
      }
      if (!f.path_session && f.path_vault) {
        const cand = path.join(settings.session_candidatures_path, folder, path.basename(f.path_vault));
        if (fs.existsSync(cand)) f.path_session = cand;
      }
    }
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(genRun.result, null, 2), 'utf8');
    const fresh = getJob(id);
    fresh.generations.unshift(genRun);
    if (fresh.status === 'nouveau' || fresh.status === 'evalue') fresh.status = 'genere';
    upsertJob(fresh);
    try {
      writeTrackingNote(settings, loadState().jobs);
    } catch {
      /* non-blocking */
    }
    emit(win, { type: 'done', jobId: id, task: 'generate' });
    return fresh;
  } catch (e) {
    const err = e as ClaudeError;
    genRun.error = err.message + (err.details ? `\n${err.details}` : '');
    genRun.duration_ms = Date.now() - started;
    try {
      const fresh = getJob(id);
      fresh.generations.unshift(genRun);
      upsertJob(fresh);
    } catch {
      /* annonce supprimée pendant la génération : rien à enregistrer, l'erreur d'origine est conservée */
    }
    emit(win, { type: 'error', jobId: id, task: 'generate', message: genRun.error });
    throw err;
  } finally {
    running.delete(id);
  }
}


/** Prepares an interview: pitch, probable questions with suggested answers, gap handling, questions to ask. One call, no tools. */
export async function prepareInterview(win: BrowserWindow | null, id: string, lang: 'fr' | 'en', notes: string): Promise<Job> {
  const notesText = typeof notes === 'string' ? notes.trim() : '';
  const settings = getSettings();
  const job = getJob(id);
  if (!job.posting.trim()) throw new Error('Colle d’abord le texte de l’annonce.');
  if (running.has(id)) throw new Error('Un traitement est déjà en cours pour cette annonce.');
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const compositeInt = composeProfile(settings);
  if (!compositeInt.text.trim()) throw new Error('Aucune source de profil : lie la fiche Obsidian, importe un CV ou réponds au questionnaire (menu Profil).');

  const run0 = job.evaluations[0];
  const projects = (run0?.evaluation.projects ?? []).filter((p) => job.projects_selected.includes(p.path));
  const reading = (run0?.evaluation.reading ?? []).filter((r) => job.reading_selected.includes(r.title));
  const evalSummary = run0
    ? [
        evaluationSummary(job),
        `Packages estimés : ${run0.evaluation.packages.rows.map((r) => `${r.step} ${r.gross_annual_min_keur}–${r.gross_annual_max_keur} k€`).join(' ; ')} (${run0.evaluation.packages.note})`,
        `Avis : ${run0.evaluation.comparison.verdict}`,
        `Questions que la fiche ne tranche pas : ${run0.evaluation.pitch.questions_for_user.join(' / ')}`,
      ].join('\n')
    : '(pas d’évaluation : déduire les exigences et les écarts de l’annonce et de la fiche)';
  const prompt = fill(template('interview'), {
    TODAY: todayIso(),
    LANG: lang,
    POSTING: job.posting.trim(),
    PROFILE: compositeInt.text,
    CURRENT_JOB: `${settings.current_job_label} — ${settings.current_salary_keur} k€ brut annuel. ${settings.current_job_notes || ''}`,
    EVALUATION_SUMMARY: evalSummary,
    PROJECTS_SELECTED: projects.length ? projects.map((p) => `- ${p.name} (${p.kind}, ${p.confidentiality}) : ${p.proof_line}${p.to_verify ? ` [à vérifier : ${p.to_verify}]` : ''}`).join('\n') : '(aucun projet retenu)',
    READING_SELECTED: reading.length ? reading.map((r) => `- « ${r.title} » — ${r.author} (${r.status}) : ${r.cv_line}`).join('\n') : '(aucune lecture retenue)',
    USER_NOTES: userNotesBlock(job),
    INTERVIEW_NOTES: notesText || '(rien de précisé : format inconnu)',
  });
  const runDir = path.join(runsDir(), `interview-${id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');
  emit(win, { type: 'status', jobId: id, task: 'interview', message: 'Préparation de la trame d’entretien…' });
  const started = Date.now();
  try {
    const res = await runClaude<InterviewPrep>({
      claudePath,
      prompt,
      schema: INTERVIEW_SCHEMA,
      model: settings.model_eval,
      cwd: runDir,
      tools: [],
      allowedTools: [],
      authMode: settings.auth_mode,
      maxBudgetUsd: 6,
      register: (child) => running.set(id, child),
      onStatus: (m) => emit(win, { type: 'status', jobId: id, task: 'interview', message: m }),
      onLog: (l) => emit(win, { type: 'log', jobId: id, task: 'interview', line: l }),
    });
    const run: InterviewRun = {
      id: newId(),
      created_at: new Date().toISOString(),
      lang,
      model: settings.model_eval,
      duration_ms: res.duration_ms || Date.now() - started,
      cost_usd: res.cost_usd,
      notes: notesText,
      prep: res.output,
      vault_note_path: null,
    };
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(res.output, null, 2), 'utf8');
    const fresh = getJob(id);
    try {
      run.vault_note_path = writeInterviewNote(settings, fresh, run);
    } catch (e) {
      emit(win, { type: 'log', jobId: id, task: 'interview', line: `Note Obsidian non écrite : ${(e as Error).message}` });
    }
    fresh.interviews.unshift(run);
    upsertJob(fresh);
    emit(win, { type: 'done', jobId: id, task: 'interview' });
    return fresh;
  } catch (e) {
    const err = e as ClaudeError;
    emit(win, { type: 'error', jobId: id, task: 'interview', message: err.message + (err.details ? `\n${err.details}` : '') });
    throw err;
  } finally {
    running.delete(id);
  }
}

const CHAT_HISTORY_MESSAGES = 16;
const CHAT_HISTORY_CHARS = 2500;

/** One question about a job, answered with the posting, the profile, the evaluation and the conversation so far. */
export async function askJob(win: BrowserWindow | null, id: string, question: string, opts: { web: boolean }): Promise<Job> {
  const options = { web: !!opts?.web };
  const settings = getSettings();
  const job = getJob(id);
  const q = typeof question === 'string' ? question.trim() : '';
  if (!q) throw new Error('Écris d’abord ta question.');
  const key = chatKey(id);
  if (running.has(key)) throw new Error('Une question est déjà en cours pour cette annonce.');
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const composite = composeProfile(settings);

  const run0 = job.evaluations[0];
  const ev = run0?.evaluation;
  const projects = (ev?.projects ?? []).filter((p) => job.projects_selected.includes(p.path));
  const evalSummary = run0
    ? [
        evaluationSummary(job),
        `Packages estimés : ${ev!.packages.rows.map((r) => `${r.step} ${r.gross_annual_min_keur}–${r.gross_annual_max_keur} k€`).join(' ; ')} (${ev!.packages.note})`,
        `Avis : ${ev!.comparison.verdict}`,
        `Questions que la fiche ne tranche pas : ${ev!.pitch.questions_for_user.join(' / ')}`,
      ].join('\n')
    : '(offre pas encore évaluée : raisonne à partir de l’annonce et du profil)';
  const history = (job.chat ?? []).slice(-CHAT_HISTORY_MESSAGES);
  const conversation = history.length
    ? history
        .map((m) => {
          const t = m.text.length > CHAT_HISTORY_CHARS ? `${m.text.slice(0, CHAT_HISTORY_CHARS)}…` : m.text;
          return `${m.role === 'user' ? 'Candidat' : 'Conseiller'} : ${t}`;
        })
        .join('\n\n')
    : '(début de la conversation)';
  const webRule = options.web
    ? 'tu peux utiliser WebSearch et WebFetch (au plus 5 appels au total) quand la question porte sur l’employeur, le secteur, les salaires, l’actualité ou un fait absent du contexte ; cite les URL dans `sources`.'
    : 'aucun outil n’est disponible : réponds avec le contexte fourni et tes connaissances, et dis quand une recherche serait nécessaire pour être sûr.';
  const prompt = fill(template('chat'), {
    TODAY: todayIso(),
    WEB_RULE: webRule,
    POSTING: job.posting.trim() || '(annonce non collée)',
    SOURCE_URL: job.source_url || '(non fournie)',
    EVALUATION_SUMMARY: evalSummary,
    CURRENT_JOB: settings.current_job_label ? `${settings.current_job_label} — ${settings.current_salary_keur} k€ brut annuel. ${settings.current_job_notes || ''}` : '(non renseigné)',
    PROJECTS_SELECTED: projects.length ? projects.map((p) => `- ${p.name} (${p.kind}, ${p.confidentiality}) : ${p.proof_line}`).join('\n') : '(aucun projet retenu)',
    USER_NOTES: userNotesBlock(job),
    PROFILE: composite.text.trim() || '(aucune source de profil configurée)',
    CONVERSATION: conversation,
    QUESTION: q,
  });
  const runDir = path.join(runsDir(), `chat-${id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');
  const model = settings.model_chat || 'sonnet';
  const tools = options.web ? ['WebSearch', 'WebFetch'] : [];
  emit(win, { type: 'status', jobId: id, task: 'chat', message: 'Réflexion…' });
  const started = Date.now();
  const asked_at = new Date().toISOString();
  try {
    const res = await runClaude<{ answer: string; sources: string[]; followups: string[] }>({
      claudePath,
      prompt,
      schema: CHAT_SCHEMA,
      model,
      cwd: runDir,
      tools,
      allowedTools: tools,
      authMode: settings.auth_mode,
      maxBudgetUsd: 2,
      register: (child) => running.set(key, child),
      onStatus: (m) => emit(win, { type: 'status', jobId: id, task: 'chat', message: m }),
      onLog: (l) => emit(win, { type: 'log', jobId: id, task: 'chat', line: l }),
    });
    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(res.output, null, 2), 'utf8');
    const userMsg: ChatMessage = { id: newId(), role: 'user', text: q, created_at: asked_at, web: options.web };
    const answer: ChatMessage = {
      id: newId(),
      role: 'assistant',
      text: res.output.answer.trim(),
      created_at: new Date().toISOString(),
      model,
      cost_usd: res.cost_usd,
      duration_ms: res.duration_ms || Date.now() - started,
      web: options.web,
      sources: (res.output.sources ?? []).filter((x) => x.trim()),
      followups: (res.output.followups ?? []).filter((x) => x.trim()).slice(0, 3),
    };
    const fresh = getJob(id);
    fresh.chat = [...(fresh.chat ?? []), userMsg, answer];
    const saved = upsertJob(fresh);
    emit(win, { type: 'done', jobId: id, task: 'chat' });
    return saved;
  } catch (e) {
    const err = e as ClaudeError;
    emit(win, { type: 'error', jobId: id, task: 'chat', message: err.message });
    throw err;
  } finally {
    running.delete(key);
  }
}
