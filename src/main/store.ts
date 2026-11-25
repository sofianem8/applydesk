import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { app } from 'electron';
import type { AppState, ExpressState, Job, MailState, Settings, WatchFinding, WatchState } from '@shared/types';

const HOME = os.homedir();
const VAULT = path.join(HOME, 'Documents/Obsidian');

export const DEFAULT_SETTINGS: Settings = {
  vault_path: VAULT,
  profile_path: path.join(VAULT, 'Profil.md'),
  strategy_note_path: path.join(VAULT, 'Où postuler.md'),
  vault_candidatures_path: path.join(VAULT, 'Candidatures'),
  session_candidatures_path: path.join(HOME, 'Documents/Candidatures'),
  skill_path: path.join(HOME, '.claude/skills/candidature-ats'),
  claude_path: '',
  model_eval: 'opus',
  model_gen: 'opus',
  model_chat: 'sonnet',
  model_apply: 'sonnet',
  web_search: true,
  current_job_label: '',
  current_salary_keur: 38,
  current_job_notes: '',
  truth_rules: '',
  write_vault_notes: true,
  auth_mode: 'subscription',
  signature_image: path.join(HOME, '.claude/skills/candidature-ats/assets/signature.png'),
  use_library: true,
  use_projects: true,
  project_folders: 'Projets',
  profile_sources: [],
  alert_enabled: false,
  alert_min_score: 65,
  alert_conditional: false,
  alert_channel: 'mail',
  alert_mail_to: '',
  alert_ntfy_server: '',
  alert_ntfy_topic: '',
  alert_mail_replies: false,
  alert_score_only: true,
  trash_folders_on_close: true,
};

export const DEFAULT_WATCH: WatchState = {
  sites: [],
  criteria: {
    description:
      '',
    keywords_include: [],
    keywords_exclude: [],
    locations: [],
    min_score: 65,
    auto_evaluate: true,
    precheck_min: 60,
    auto_generate: true,
    generate_lang: 'auto',
    with_email: false,
    schedule_mode: 'times',
    schedule_hours: [8, 10, 12, 14, 16, 18, 20],
    interval_hours: 6,
    max_auto_per_day: 6,
    reminder_days: [7, 2],
  },
  findings: [],
  last_run_at: null,
  running: false,
  auto_today: { date: '', count: 0 },
  log: [],
};

export const DEFAULT_MAIL: MailState = {
  client_id: '',
  tenant: 'consumers',
  enabled: true,
  interval_minutes: 30,
  lookback_days: 60,
  auto_apply: true,
  min_confidence: 80,
  read_pdf: true,
  accounts: [],
  matches: [],
  last_run_at: null,
  running: false,
  log: [],
};

export const DEFAULT_EXPRESS: ExpressState = {
  enabled: false,
  enabled_at: null,
  interval_minutes: 2,
  trigger_senders: [],
  send_from: '',
  auto_send: true,
  attach_letter: false,
  confirm_to_self: true,
  icloud_dir: path.join(HOME, 'Library/Mobile Documents/com~apple~CloudDocs/ApplyDesk/CV express'),
  lang: 'en',
  model: '',
  max_per_day: 15,
  today: { date: '', count: 0 },
  seen_ids: [],
  last_check_at: null,
  requests: [],
  running: false,
  log: [],
};

let state: AppState | null = null;

function storePath(): string {
  return path.join(app.getPath('userData'), 'store.json');
}

export function runsDir(): string {
  const p = path.join(app.getPath('userData'), 'runs');
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function loadState(): AppState {
  if (state) return state;
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppState>;
    const w = (parsed as Partial<AppState>).watch;
    state = {
      watch: {
        ...DEFAULT_WATCH,
        ...(w ?? {}),
        criteria: { ...DEFAULT_WATCH.criteria, ...(w?.criteria ?? {}) },
        sites: Array.isArray(w?.sites) ? w!.sites : DEFAULT_WATCH.sites,
        // findings recorded before the deadline / details features: already announced, and only the recent ones get their page read
        findings: Array.isArray(w?.findings) ? w!.findings.map((f) => (f.key === undefined && f.notified_at === undefined ? { ...f, notified_at: f.first_seen_at, details_at: Date.now() - new Date(f.first_seen_at).getTime() > 30 * 86_400_000 ? f.first_seen_at : null } : f)) : [],
        log: Array.isArray(w?.log) ? w!.log : [],
        running: false, // a check never survives a restart
      },
      mail: {
        ...DEFAULT_MAIL,
        ...(parsed.mail ?? {}),
        accounts: Array.isArray(parsed.mail?.accounts) ? parsed.mail!.accounts : [],
        matches: Array.isArray(parsed.mail?.matches) ? parsed.mail!.matches : [],
        log: Array.isArray(parsed.mail?.log) ? parsed.mail!.log : [],
        running: false,
      },
      express: {
        ...DEFAULT_EXPRESS,
        ...(parsed.express ?? {}),
        trigger_senders: Array.isArray(parsed.express?.trigger_senders) ? parsed.express!.trigger_senders : [],
        seen_ids: Array.isArray(parsed.express?.seen_ids) ? parsed.express!.seen_ids : [],
        // a request interrupted by a restart is shown as such (it can be retried)
        requests: Array.isArray(parsed.express?.requests) ? parsed.express!.requests.map((r) => (r.state === 'en_cours' ? { ...r, state: 'erreur' as const, error: 'Interrompu (ApplyDesk a été fermé pendant le traitement).' } : r)) : [],
        log: Array.isArray(parsed.express?.log) ? parsed.express!.log : [],
        running: false,
      },
      settings: normaliseSettings(parsed.settings),
      jobs: Array.isArray(parsed.jobs) ? (parsed.jobs as Job[]).map((j) => ({ ...j, reading_selected: Array.isArray(j.reading_selected) ? j.reading_selected : [], projects_selected: Array.isArray(j.projects_selected) ? j.projects_selected : [], interviews: Array.isArray(j.interviews) ? j.interviews : [], answers: Array.isArray(j.answers) ? j.answers : [], chat: Array.isArray(j.chat) ? j.chat : [], status_history: Array.isArray(j.status_history) ? j.status_history : inferHistory(j) })) : [],
    };
  } catch (e) {
    // Fichier présent mais illisible (JSON tronqué, forme inattendue) : il est mis de côté avant de repartir à vide,
    // sinon le premier enregistrement écraserait toutes les annonces sans retour possible.
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      try {
        const p = storePath();
        if (fs.existsSync(p)) fs.copyFileSync(p, path.join(path.dirname(p), `store.illisible-${Date.now()}.json`));
      } catch {
        /* la copie de secours est un filet, jamais un blocage */
      }
      console.error('store.json illisible, copie de secours créée :', e);
    }
    state = { settings: { ...DEFAULT_SETTINGS }, jobs: [], watch: JSON.parse(JSON.stringify(DEFAULT_WATCH)) as WatchState, mail: JSON.parse(JSON.stringify(DEFAULT_MAIL)) as MailState, express: JSON.parse(JSON.stringify(DEFAULT_EXPRESS)) as ExpressState };
  }
  // findings linked by hand before this sync existed may still read « Nouvelle » although their job was evaluated
  for (const job of state.jobs) syncFindingsWithJob(state.watch, job);
  return state;
}

const FINDING_RANK: Record<WatchFinding['status'], number> = { new: 0, queued: 0, error: 0, ignored: 0, evaluated: 1, generated: 2 };

/**
 * Reflects a job's progress on the watch findings linked to it, whatever path created the job
 * (automatic queue or « Créer l’annonce »): evaluated → « Évaluée » + score, generated → « Dossier généré ».
 * Never downgrades a finding. Returns true when something changed.
 */
function syncFindingsWithJob(w: WatchState, job: Job): boolean {
  const target: WatchFinding['status'] | null = job.generations?.length ? 'generated' : job.evaluations?.length ? 'evaluated' : null;
  if (!target) return false;
  const score = job.evaluations?.[0]?.derived?.overall ?? null;
  let changed = false;
  w.findings = w.findings.map((f) => {
    if (f.job_id !== job.id) return f;
    const status = FINDING_RANK[f.status] >= FINDING_RANK[target] ? f.status : target;
    const nextScore = score ?? f.score;
    if (status === f.status && nextScore === f.score) return f;
    changed = true;
    return { ...f, status, score: nextScore };
  });
  return changed;
}

/** Réglages complets : valeurs par défaut pour les clés absentes, liste des sources de profil toujours présente. */
function normaliseSettings(s: Partial<Settings> | null | undefined): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) };
  if (!Array.isArray(merged.profile_sources)) merged.profile_sources = [];
  return merged;
}

export function saveState(): void {
  if (!state) return;
  const p = storePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

export function getSettings(): Settings {
  return loadState().settings;
}

export function setSettings(s: Settings): Settings {
  const st = loadState();
  st.settings = normaliseSettings(s);
  saveState();
  return st.settings;
}

export function getWatch(): WatchState {
  return loadState().watch;
}

export function setWatch(w: WatchState): WatchState {
  const st = loadState();
  st.watch = w;
  saveState();
  return st.watch;
}

export function getMail(): MailState {
  return loadState().mail;
}

export function setMail(m: MailState): MailState {
  const st = loadState();
  st.mail = m;
  saveState();
  return st.mail;
}

export function getExpress(): ExpressState {
  return loadState().express;
}

export function setExpress(x: ExpressState): ExpressState {
  const st = loadState();
  st.express = x;
  saveState();
  return st.express;
}

export function getJob(id: string): Job {
  const job = loadState().jobs.find((j) => j.id === id);
  if (!job) throw new Error(`Annonce introuvable (${id})`);
  return job;
}

/** Jobs created before the status history existed: the creation date, then the current status at the last update. */
function inferHistory(j: Job): NonNullable<Job['status_history']> {
  const h: NonNullable<Job['status_history']> = [{ status: 'nouveau', at: j.created_at, inferred: true }];
  if (j.status !== 'nouveau') h.push({ status: j.status, at: j.updated_at || j.created_at, inferred: true });
  return h;
}

export function upsertJob(job: Job): Job {
  const st = loadState();
  const i = st.jobs.findIndex((j) => j.id === job.id);
  const now = new Date().toISOString();
  job.updated_at = now;
  const history = Array.isArray(job.status_history) ? [...job.status_history] : [];
  const previous = history.length ? history[history.length - 1].status : i >= 0 ? st.jobs[i].status : 'nouveau';
  if (!history.length || history[history.length - 1].status !== job.status) history.push({ status: job.status, at: now });
  job.status_history = history;
  if (i >= 0) st.jobs[i] = job;
  else st.jobs.unshift(job);
  syncFindingsWithJob(st.watch, job);
  saveState();
  if (job.status !== previous && (job.status === 'refus' || job.status === 'abandonne') && previous !== 'refus' && previous !== 'abandonne' && jobClosedHook) {
    try {
      jobClosedHook(job);
    } catch {
      /* never blocks the save */
    }
  }
  return job;
}

let jobClosedHook: ((job: Job) => void) | null = null;
/** Called once when a job becomes refused or dropped (manual change, mailbox watch…). */
export function onJobClosed(fn: (job: Job) => void): void {
  jobClosedHook = fn;
}

export function removeJob(id: string): void {
  const st = loadState();
  st.jobs = st.jobs.filter((j) => j.id !== id);
  saveState();
}

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
