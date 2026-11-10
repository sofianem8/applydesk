// Job-board watch: checks the monitored sites, triages the new postings, and (within the daily cap)
// evaluates the matches and generates the dossier when the score reaches the threshold.
import path from 'node:path';
import { BrowserWindow, ipcMain, Notification } from 'electron';
import type { Job, WatchFinding, WatchRunSummary, WatchSite, WatchState } from '@shared/types';
import { lastScheduledSlot } from '@shared/schedule';
import { evaluateJob, generateDocuments } from '../pipelines';
import { composeProfile } from '../profile';
import { getJob, getSettings, getWatch, newId, runsDir, setWatch, upsertJob } from '../store';
import { fetchDetailPlain, fetchListingPlain, normalizeUrl, type ListingItem } from './adapters';
import { CHALLENGE_MESSAGE, fetchGenericDetail, fetchGenericListing, openSiteWindow } from './generic';
import { excludedBy, isUnavailableError, triageItems, type TriageInput, type TriageResult } from './triage';

const LOG_MAX = 100;
const SCHEDULER_TICK_MS = 60 * 1000;
const FIRST_RUN_DELAY_MS = 3 * 60 * 1000;
const MIN_POSTING_CHARS = 120;
const AUTO_MAX_AGE_DAYS = 30;
const OLD_POSTING_SUFFIX = ' (ancienne offre : évaluer à la main)';
const FIRST_PASS_REASON = 'première indexation';

let running = false;
let currentWin: BrowserWindow | null = null;

// ---------------------------------------------------------------------------------------------- state helpers

function send(state: WatchState): void {
  const w = currentWin;
  if (w && !w.isDestroyed()) w.webContents.send('watch', state);
}

/** Re-reads the live state, applies the change, persists it and pushes it to the renderer. */
function mutate(fn: (w: WatchState) => void): WatchState {
  const w = getWatch();
  fn(w);
  const saved = setWatch(w);
  send(saved);
  return saved;
}

function stamp(): string {
  return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function addLog(line: string): void {
  mutate((w) => {
    w.log = [`${stamp()} · ${line}`, ...w.log].slice(0, LOG_MAX);
  });
}

function patchSite(id: string, patch: Partial<WatchSite>): void {
  mutate((w) => {
    w.sites = w.sites.map((s) => (s.id === id ? { ...s, ...patch } : s));
  });
}

function patchFinding(id: string, patch: Partial<WatchFinding>): WatchFinding | undefined {
  let out: WatchFinding | undefined;
  mutate((w) => {
    w.findings = w.findings.map((f) => {
      if (f.id !== id) return f;
      out = { ...f, ...patch };
      return out;
    });
  });
  return out;
}

/** Local calendar date (the cap resets at local midnight, like the UI and the log). */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Automatic evaluation only for postings dated within AUTO_MAX_AGE_DAYS (or undated); older matches wait for the user. */
function recentEnough(postedAt: string | null): boolean {
  if (!postedAt) return true;
  const t = new Date(postedAt).getTime();
  if (Number.isNaN(t)) return true;
  return Date.now() - t <= AUTO_MAX_AGE_DAYS * 24 * 3600 * 1000;
}

function notify(body: string): void {
  try {
    if (Notification.isSupported()) new Notification({ title: 'Boussole', body }).show();
  } catch {
    /* notifications are a convenience */
  }
}

function errMsg(e: unknown): string {
  return ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300);
}

// ---------------------------------------------------------------------------------------------- fetching

async function fetchListing(site: WatchSite): Promise<{ items: ListingItem[]; challenge: boolean }> {
  if (site.kind === 'generic') return fetchGenericListing(site.url);
  return { items: await fetchListingPlain(site.kind, site.url), challenge: false };
}

async function fetchPostingText(site: WatchSite | undefined, finding: WatchFinding): Promise<string> {
  const kind = site?.kind ?? 'generic';
  const text = kind === 'generic' ? await fetchGenericDetail(finding.url) : await fetchDetailPlain(kind, finding.url);
  if (text.trim().length < MIN_POSTING_CHARS) throw new Error('Texte de l’annonce introuvable ou trop court sur la page');
  return text.trim();
}

function buildJob(site: WatchSite | undefined, finding: WatchFinding, posting: string): Job {
  const now = new Date().toISOString();
  const date = new Date().toLocaleDateString('fr-FR');
  return {
    id: newId(),
    created_at: now,
    updated_at: now,
    status: 'nouveau',
    title: finding.title.trim(),
    company: (finding.company || site?.name || '').trim(),
    source_url: finding.url,
    posting,
    notes: `Trouvée par la veille : ${site?.name ?? 'site inconnu'}, ${date}`,
    evaluations: [],
    generations: [],
    reading_selected: [],
    projects_selected: [],
    interviews: [],
    answers: [],
  };
}

// ---------------------------------------------------------------------------------------------- run

async function checkSite(site: WatchSite, summary: WatchRunSummary, toTriage: Array<{ finding: WatchFinding; site: WatchSite }>): Promise<void> {
  const criteria = getWatch().criteria;
  try {
    const { items, challenge } = await fetchListing(site);
    if (challenge) {
      patchSite(site.id, { last_checked_at: new Date().toISOString(), last_error: CHALLENGE_MESSAGE, last_count: 0 });
      addLog(`${site.name} : vérification anti-robot, à ouvrir manuellement (« Ouvrir dans l’app »)`);
      summary.errors.push(`${site.name} : ${CHALLENGE_MESSAGE}`);
      return;
    }
    const known = new Set(getWatch().findings.map((f) => normalizeUrl(f.url)));
    // First pass on a site: the postings already online are triaged too (so the ones that fit the profile are
    // highlighted), but flagged `backlog`: never evaluated automatically, the user decides.
    const firstPass = site.last_checked_at === null;
    const fresh: WatchFinding[] = [];
    for (const it of items) {
      const url = normalizeUrl(it.url);
      if (!url || known.has(url)) continue;
      known.add(url);
      const excluded = excludedBy(criteria, it.title);
      const f: WatchFinding = {
        ...(firstPass ? { backlog: true } : {}),
        id: newId(),
        site_id: site.id,
        url,
        title: it.title,
        company: it.company || site.name,
        location: it.location,
        posted_at: it.posted_at,
        first_seen_at: new Date().toISOString(),
        snippet: it.snippet,
        decision: excluded ? 'no_match' : 'unknown',
        decision_reason: excluded ? `exclu par mot-clé : ${excluded}` : '',
        status: excluded ? 'ignored' : 'new',
        job_id: null,
        score: null,
        error: null,
      };
      fresh.push(f);
      if (!excluded) toTriage.push({ finding: f, site });
    }
    mutate((w) => {
      w.findings = [...fresh, ...w.findings];
      w.sites = w.sites.map((s) => (s.id === site.id ? { ...s, last_checked_at: new Date().toISOString(), last_error: null, last_count: items.length } : s));
    });
    summary.checked++;
    const excludedCount = fresh.filter((f) => f.status === 'ignored').length;
    if (firstPass) {
      addLog(`${site.name} : première indexation, ${fresh.length} offre(s) déjà en ligne, triées sans évaluation automatique${excludedCount ? ` (${excludedCount} exclue(s) par mot-clé)` : ''}`);
      return;
    }
    summary.new_items += fresh.length;
    addLog(`${site.name} : ${items.length} offre(s), ${fresh.length} nouvelle(s)${excludedCount ? `, ${excludedCount} exclue(s) par mot-clé` : ''}`);
  } catch (e) {
    const msg = errMsg(e);
    patchSite(site.id, { last_checked_at: new Date().toISOString(), last_error: msg });
    addLog(`${site.name} : erreur — ${msg}`);
    summary.errors.push(`${site.name} : ${msg}`);
  }
}

async function triageNew(toTriage: Array<{ finding: WatchFinding; site: WatchSite }>, summary: WatchRunSummary, runDir: string): Promise<TriageResult | null> {
  if (!toTriage.length) return null;
  const w = getWatch();
  const inputs: TriageInput[] = toTriage.map(({ finding, site }) => ({ id: finding.id, site: site.name, title: finding.title, location: finding.location, posted: finding.posted_at ?? '', snippet: finding.snippet }));
  addLog(`Tri de ${inputs.length} offre(s) (recherche + compatibilité avec le profil)…`);
  let profile = '';
  try {
    profile = composeProfile(getSettings()).text;
  } catch {
    /* no profile: the triage falls back on the search criteria */
  }
  if (!profile.trim()) addLog('Aucun profil disponible : le tri ne juge que la recherche (renseigne le profil pour repérer les offres compatibles hors mots-clés).');
  const res = await triageItems(getSettings(), w.criteria, w.sites, inputs, runDir, addLog, profile);
  let matches = 0;
  let profileOnly = 0;
  let deferred = 0;
  mutate((st) => {
    st.findings = st.findings.map((f) => {
      const d = res.decisions.get(f.id);
      if (!d) return f;
      if (d.deferred) {
        // keyword rule without a hit: not ruled out, Claude will judge it against the profile on the next run
        deferred++;
        return { ...f, decision: 'unknown', decision_reason: d.reason, status: 'new' };
      }
      if (d.match) matches++;
      if (d.match && d.match_basis === 'profil') profileOnly++;
      const old = d.match && !recentEnough(f.posted_at);
      return {
        ...f,
        title: d.title_clean || f.title,
        company: d.company || f.company,
        location: d.location || f.location,
        decision: d.match ? 'match' : 'no_match',
        decision_reason: old ? d.reason + OLD_POSTING_SUFFIX : d.reason,
        fit: d.fit,
        match_basis: d.match_basis,
        status: d.match ? (st.criteria.auto_evaluate && !old && !f.backlog ? 'queued' : 'new') : 'ignored',
      };
    });
  });
  summary.matches += matches;
  addLog(
    `Tri terminé : ${matches} correspondance(s) sur ${inputs.length}${profileOnly ? `, dont ${profileOnly} repérée(s) grâce au profil (hors mots-clés)` : ''}${deferred ? `, ${deferred} en attente du tri par Claude` : ''}${res.fallback ? ' (règle des mots-clés)' : res.cost_usd ? ` (${res.cost_usd.toFixed(2)} $)` : ''}`,
  );
  return res;
}

function autoAllowed(): boolean {
  let ok = false;
  mutate((w) => {
    if (w.auto_today.date !== today()) w.auto_today = { date: today(), count: 0 };
    ok = w.auto_today.count < w.criteria.max_auto_per_day;
  });
  return ok;
}

async function processQueued(summary: WatchRunSummary): Promise<void> {
  const queued = getWatch()
    .findings.filter((f) => f.status === 'queued' && f.decision === 'match' && !f.job_id)
    // the daily cap goes to the best fits with the profile first, then the oldest
    .sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1) || a.first_seen_at.localeCompare(b.first_seen_at));
  if (!queued.length) return;
  if (!getWatch().criteria.auto_evaluate) {
    addLog('Évaluation automatique désactivée : les correspondances attendent une action manuelle.');
    return;
  }
  for (const snapshotItem of queued) {
    // re-read: the user may have ignored the finding or switched the automation off during the run
    if (!getWatch().criteria.auto_evaluate) {
      addLog('Évaluation automatique désactivée en cours de route : les correspondances restantes attendent une action manuelle.');
      break;
    }
    const q = getWatch().findings.find((f) => f.id === snapshotItem.id);
    if (!q || q.status !== 'queued' || q.job_id) continue;
    if (!recentEnough(q.posted_at)) {
      // the cap is for fresh postings: an old one (> 30 days) is left to the user
      patchFinding(q.id, { status: 'new', decision_reason: q.decision_reason.endsWith(OLD_POSTING_SUFFIX) ? q.decision_reason : q.decision_reason + OLD_POSTING_SUFFIX });
      addLog(`Offre ancienne (plus de ${AUTO_MAX_AGE_DAYS} jours), non évaluée automatiquement : ${q.title}`);
      continue;
    }
    if (!autoAllowed()) {
      addLog(`Plafond quotidien atteint (${getWatch().criteria.max_auto_per_day} évaluation(s) automatique(s)) : les correspondances restantes attendent demain ou une action manuelle.`);
      break;
    }
    const state = getWatch();
    const site = state.sites.find((s) => s.id === q.site_id);
    const criteria = state.criteria;
    let jobId: string | null = null;
    let counted = false;
    try {
      addLog(`Lecture de l’annonce : ${q.title}`);
      const posting = await fetchPostingText(site, q);
      const job = upsertJob(buildJob(site, q, posting));
      jobId = job.id;
      patchFinding(q.id, { job_id: job.id, error: null });
      addLog(`Évaluation automatique : ${q.title} — ${job.company}`);
      const evaluated = await evaluateJob(currentWin, job.id);
      // the daily slot is consumed only by a successful evaluation
      mutate((w) => {
        w.auto_today = w.auto_today.date === today() ? { date: today(), count: w.auto_today.count + 1 } : { date: today(), count: 1 };
      });
      counted = true;
      const run = evaluated.evaluations[0];
      const score = run?.derived.overall ?? null;
      patchFinding(q.id, { status: 'evaluated', score, title: run?.evaluation.meta.title || q.title, company: run?.evaluation.meta.company || evaluated.company || q.company });
      summary.evaluated++;
      const label = `${run?.evaluation.meta.title || q.title} — ${run?.evaluation.meta.company || evaluated.company}`;
      addLog(`Évaluée : ${label} (score ${score ?? '?'})`);
      if (score == null || score < criteria.min_score) continue;
      if (!getWatch().criteria.auto_generate) {
        notify(`Offre au-dessus du seuil : ${label} (score ${score})`);
        continue;
      }
      const lang: 'fr' | 'en' = criteria.generate_lang === 'auto' ? (run?.evaluation.meta.posting_language === 'fr' ? 'fr' : 'en') : criteria.generate_lang;
      addLog(`Génération du dossier (${lang}) : ${label}`);
      await generateDocuments(currentWin, job.id, lang, { cover_email: { wanted: criteria.with_email, lang } });
      patchFinding(q.id, { status: 'generated' });
      summary.generated++;
      addLog(`Dossier généré : ${label}`);
      notify(`Dossier généré : ${label} (score ${score})`);
    } catch (e) {
      const msg = errMsg(e);
      if (msg === CHALLENGE_MESSAGE && site) patchSite(site.id, { last_error: CHALLENGE_MESSAGE });
      if (!counted && isUnavailableError(msg)) {
        // Claude cannot answer (no credit, not logged in, binary missing): keep the finding queued for a
        // later run instead of burning the daily cap on failures, and stop here for this run.
        patchFinding(q.id, { status: 'queued', error: msg, job_id: jobId });
        addLog(`Claude indisponible : ${msg}. Les correspondances restent en attente.`);
        summary.errors.push(`${q.title} : ${msg}`);
        break;
      }
      patchFinding(q.id, { status: 'error', error: msg, job_id: jobId });
      addLog(`Erreur sur « ${q.title} » : ${msg}`);
      summary.errors.push(`${q.title} : ${msg}`);
    }
  }
}

/** Checks every enabled site (or the one given), triages the new postings, then evaluates / generates within the daily cap. */
export async function runWatch(win: BrowserWindow | null, siteId?: string): Promise<WatchRunSummary> {
  if (running) throw new Error('Une vérification est déjà en cours');
  running = true;
  if (win) currentWin = win;
  mutate((w) => {
    w.running = true;
  });
  const summary: WatchRunSummary = { checked: 0, new_items: 0, matches: 0, evaluated: 0, generated: 0, errors: [] };
  const runDir = path.join(runsDir(), `watch-${Date.now()}`);
  try {
    const all = getWatch().sites;
    const sites = siteId ? all.filter((s) => s.id === siteId) : all.filter((s) => s.enabled);
    if (siteId && !sites.length) throw new Error('Site introuvable');
    addLog(sites.length ? `Vérification de ${sites.length} site(s)…` : 'Aucun site activé.');
    const toTriage: Array<{ finding: WatchFinding; site: WatchSite }> = [];
    for (const site of sites) await checkSite(site, summary, toTriage);
    // findings left « à trier » by an earlier failed triage get another chance (same batching, same cost bound)
    // so do the postings recorded untriaged by the first indexation of earlier versions (once: flagged backlog)
    const legacyBacklog = (f: WatchFinding) => f.decision === 'unknown' && f.status === 'ignored' && f.decision_reason.startsWith(FIRST_PASS_REASON);
    const legacyIds = new Set(getWatch().findings.filter(legacyBacklog).map((f) => f.id));
    if (legacyIds.size) {
      mutate((w) => {
        w.findings = w.findings.map((f) => (legacyIds.has(f.id) ? { ...f, backlog: true, status: 'new', decision_reason: '' } : f));
      });
      addLog(`${legacyIds.size} offre(s) de la première indexation jamais triée(s) : tri par compatibilité avec le profil (sans évaluation automatique).`);
    }
    const pending = getWatch().findings.filter((f) => f.decision === 'unknown' && f.status === 'new' && !f.job_id && !toTriage.some((t) => t.finding.id === f.id));
    for (const f of pending) {
      const site = all.find((x) => x.id === f.site_id);
      if (site) toTriage.push({ finding: f, site });
    }
    let claudeDown = false;
    try {
      const res = await triageNew(toTriage, summary, runDir);
      claudeDown = !!res && res.fallback && isUnavailableError(res.fallback_reason);
    } catch (e) {
      const msg = errMsg(e);
      addLog(`Tri impossible : ${msg}`);
      summary.errors.push(`Tri : ${msg}`);
    }
    if (claudeDown) addLog('Claude indisponible : aucune évaluation lancée sur les correspondances issues de la règle des mots-clés ; elles attendent la prochaine vérification.');
    else await processQueued(summary);
    if (!siteId) {
      mutate((w) => {
        w.last_run_at = new Date().toISOString();
      });
    }
    addLog(`Terminé : ${summary.new_items} nouvelle(s), ${summary.matches} correspondance(s), ${summary.evaluated} évaluée(s), ${summary.generated} dossier(s)${summary.errors.length ? `, ${summary.errors.length} erreur(s)` : ''}`);
    return summary;
  } finally {
    running = false;
    mutate((w) => {
      w.running = false;
    });
  }
}

/** Fetches the posting text and creates the job for a finding, without evaluating it (the user launches that from the job). */
export async function createJobFromFinding(win: BrowserWindow | null, findingId: string): Promise<Job> {
  if (win) currentWin = win;
  const w = getWatch();
  const finding = w.findings.find((f) => f.id === findingId);
  if (!finding) throw new Error('Offre introuvable');
  if (finding.job_id) {
    try {
      return getJob(finding.job_id);
    } catch {
      /* the job was deleted: create a new one */
    }
  }
  const site = w.sites.find((s) => s.id === finding.site_id);
  let posting: string;
  try {
    posting = await fetchPostingText(site, finding);
  } catch (e) {
    const msg = errMsg(e);
    patchFinding(findingId, { error: msg });
    if (msg === CHALLENGE_MESSAGE && site) patchSite(site.id, { last_error: CHALLENGE_MESSAGE });
    throw new Error(`Impossible de lire l’annonce : ${msg}`);
  }
  const job = upsertJob(buildJob(site, finding, posting));
  // a manually linked finding keeps its status ('queued' is reserved for the automatic path); 'error' is cleared
  patchFinding(findingId, { job_id: job.id, error: null, status: finding.status === 'error' ? 'new' : finding.status });
  addLog(`Annonce créée à la main : ${finding.title}`);
  return job;
}

// ---------------------------------------------------------------------------------------------- scheduler

function dueNow(w: WatchState, launchedAt: number): boolean {
  if (!w.sites.some((s) => s.enabled)) return false;
  // cost guard: nothing runs by itself until the user has launched one manual « Vérifier maintenant »
  if (!w.last_run_at) return false;
  const last = new Date(w.last_run_at).getTime();
  // after launch, leave a short delay before the first automatic check even when one is overdue
  if (Date.now() - launchedAt < FIRST_RUN_DELAY_MS) return false;
  if (w.criteria.schedule_mode === 'times') {
    // one check per fixed hour; a slot missed while the app was closed is caught up once (only the latest one)
    const slot = lastScheduledSlot(w.criteria.schedule_hours ?? []);
    return !!slot && last < slot.getTime();
  }
  return Date.now() - last >= Math.max(1, w.criteria.interval_hours) * 3600 * 1000;
}

/** Registers 'watch:open-site' and starts the periodic check: only once a manual run has happened, then at the fixed hours (schedule_mode 'times') or every interval_hours (earliest 3 min after launch). */
export function startWatchScheduler(getWin: () => BrowserWindow | null): void {
  ipcMain.handle('watch:open-site', (_e, siteId: string) => {
    const site = getWatch().sites.find((s) => s.id === siteId);
    if (!site) throw new Error('Site introuvable');
    openSiteWindow(site.url, site.name);
  });
  const launchedAt = Date.now();
  const tick = async () => {
    try {
      if (running) return;
      const w = getWatch();
      if (!dueNow(w, launchedAt)) return;
      await runWatch(getWin());
    } catch (e) {
      try {
        addLog(`Vérification automatique en échec : ${errMsg(e)}`);
      } catch {
        /* nothing more to do */
      }
    }
  };
  setTimeout(() => void tick(), FIRST_RUN_DELAY_MS + 1000);
  setInterval(() => void tick(), SCHEDULER_TICK_MS);
}
