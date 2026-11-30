// Job-board watch: checks the monitored sites, triages the new postings, and (within the daily cap)
// evaluates the matches and generates the dossier when the score reaches the threshold.
import path from 'node:path';
import { BrowserWindow, ipcMain, Notification } from 'electron';
import type { Job, WatchFinding, WatchRunSummary, WatchSite, WatchState } from '@shared/types';
import { lastScheduledSlot } from '@shared/schedule';
import { evaluateJob, generateDocuments } from '../pipelines';
import { composeProfile } from '../profile';
import { getJob, getSettings, getWatch, newId, runsDir, setWatch, upsertJob } from '../store';
import { fetchDetailPlain, fetchEightfoldDetail, fetchListingPlain, fetchWorkdayDetail, isEightfoldUrl, normalizeUrl, type ListingItem } from './adapters';
import { CHALLENGE_MESSAGE, fetchGenericDetail, fetchGenericListing, fetchGenericPage, openSiteWindow } from './generic';
import { CALIBRATION_MAX, excludedBy, isUnavailableError, triageItems, type CalibrationSample, type KnownFinding, type TriageInput, type TriageResult } from './triage';
import { daysUntil, extractDeadline, extractReference, findDuplicate, findRepeats } from './dedup';
import { detailsFor, type DetailsInput } from './details';
import { precheckPosting, precheckReason, sameJobJudged } from './precheck';

const LOG_MAX = 100;
const SCHEDULER_TICK_MS = 60 * 1000;
const FIRST_RUN_DELAY_MS = 3 * 60 * 1000;
const FAILURE_BACKOFF_MS = 15 * 60 * 1000;
const MIN_POSTING_CHARS = 120;
const AUTO_MAX_AGE_DAYS = 30;
const OLD_POSTING_SUFFIX = ' (ancienne offre : évaluer à la main)';
const FIRST_PASS_REASON = 'première indexation';
const KNOWN_MAX_AGE_DAYS = 120;
const EXCLUDED_PREFIX = 'exclu par mot-clé : ';
const DETAILS_MAX_PER_RUN = 12;
const NOTIFY_LIST_MAX = 3;
/** Pre-checks per run (each one is a cheap Claude call); the matches beyond wait for the next run. */
const PRECHECK_MAX_PER_RUN = 15;
/** Job statuses after which deadline reminders stop (the user applied or gave up). */
const DONE_JOB_STATUSES = new Set(['envoye', 'entretien', 'offre', 'refus', 'abandonne']);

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
    if (Notification.isSupported()) new Notification({ title: 'ApplyDesk', body }).show();
  } catch {
    /* notifications are a convenience */
  }
}

function errMsg(e: unknown): string {
  return ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300);
}

// ---------------------------------------------------------------------------------------------- fetching

async function fetchListing(site: WatchSite): Promise<{ items: ListingItem[]; challenge: boolean }> {
  if (site.kind === 'generic') return fetchGenericListing(site.url, site.link_pattern);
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

/** Sites where one title is often several vacancies or dates (public sector, events): only a reference proves a repeat. */
function strictSites(sites: WatchSite[] = getWatch().sites): Set<string> {
  return new Set(sites.filter((s) => s.public_sector || s.events).map((s) => s.id));
}

/** Names that stand for no employer: job-board sites (until the triage reads the real employer in the row). */
function boardNames(sites: WatchSite[] = getWatch().sites): Set<string> {
  return new Set(sites.filter((s) => s.aggregator).map((s) => s.name));
}

/**
 * Hides the duplicates already in the list (same posting re-listed under a new id, or seen on two sites before the
 * rule caught it): the copy becomes « doublon de … », the posting kept lists it under « aussi sur ». Returns the count.
 */
export function dedupeExisting(): number {
  const w = getWatch();
  const pairs = findRepeats(w.findings, new Date(), boardNames(w.sites), strictSites(w.sites));
  if (!pairs.length) return 0;
  const dupOf = new Map(pairs.map((p) => [p.id, p.dup_of]));
  mutate((st) => {
    const byId = new Map(st.findings.map((f) => [f.id, f]));
    for (const [id, origId] of dupOf) {
      const f = byId.get(id);
      const orig = byId.get(origId);
      if (!f || !orig || f.job_id || f.duplicate_of) continue;
      f.duplicate_of = orig.id;
      f.decision = 'no_match';
      f.decision_reason = `doublon de « ${orig.title} »`;
      f.match_basis = 'aucun';
      f.status = 'ignored';
      if (f.url !== orig.url && !(orig.also_on ?? []).some((x) => x.url === f.url)) orig.also_on = [...(orig.also_on ?? []), { site_id: f.site_id, url: f.url }];
      for (const x of f.also_on ?? []) if (x.url !== orig.url && !(orig.also_on ?? []).some((y) => y.url === x.url)) orig.also_on = [...(orig.also_on ?? []), x];
    }
  });
  addLog(`${pairs.length} doublon(s) déjà dans la liste masqué(s) (même offre republiée ou vue sur plusieurs sites).`);
  return pairs.length;
}

async function checkSite(site: WatchSite, summary: WatchRunSummary, toTriage: Array<{ finding: WatchFinding; site: WatchSite }>): Promise<void> {
  const criteria = getWatch().criteria;
  try {
    const { items, challenge } = await fetchListing(site);
    if (challenge) {
      // un site jamais indexé garde last_checked_at à null : sa première lecture réussie reste une « première indexation »
      patchSite(site.id, { last_checked_at: site.last_checked_at === null ? null : new Date().toISOString(), last_error: CHALLENGE_MESSAGE, last_count: 0 });
      addLog(`${site.name} : vérification anti-robot, à ouvrir manuellement (« Ouvrir dans l’app »)`);
      summary.errors.push(`${site.name} : ${CHALLENGE_MESSAGE}`);
      return;
    }
    const all = getWatch().findings;
    const known = new Set(all.map((f) => f.key ?? normalizeUrl(f.url)).filter(Boolean));
    // First pass on a site: the postings already online are triaged too (so the ones that fit the profile are
    // highlighted), but flagged `backlog`: never evaluated automatically, the user decides.
    const firstPass = site.last_checked_at === null;
    const fresh: WatchFinding[] = [];
    const alsoOn: Array<{ id: string; site_id: string; url: string }> = [];
    let dupCount = 0;
    let nonWeb = 0; // postings whose link is not an http(s) URL: dropped, but said (never a silent « 0 nouvelle »)
    for (const it of items) {
      const url = normalizeUrl(it.url);
      const key = it.key ?? url;
      if (!url) {
        nonWeb++;
        continue;
      }
      if (known.has(key)) continue;
      known.add(key);
      const reference = it.reference || extractReference(`${it.title}\n${it.snippet}`);
      // on an event listing, « du 16.11 jusqu'au 20.11 » is the event, not a deadline: the triage / page reading give the registration deadline
      const deadline = site.events ? null : it.deadline ?? extractDeadline(it.snippet);
      // the same posting already seen elsewhere (other site, other language, re-listing): recorded, hidden, not triaged
      const dup = findDuplicate({ key, site_id: site.id, title: it.title, company: it.company || site.name, reference, deadline, posted_at: it.posted_at, location: it.location, strict: !!(site.events || site.public_sector) }, [...fresh, ...all], new Date(), boardNames());
      const excluded = dup ? null : excludedBy(criteria, it.title);
      const f: WatchFinding = {
        ...(firstPass ? { backlog: true } : {}),
        id: newId(),
        site_id: site.id,
        url,
        key,
        title: it.title,
        company: it.company || site.name,
        location: it.location,
        posted_at: it.posted_at,
        first_seen_at: new Date().toISOString(),
        snippet: it.snippet,
        ...(site.events ? { kind: 'evenement' as const } : site.public_sector ? { kind: /concours|competition|s[ée]lection|reserve list|liste de r[ée]serve|epso/i.test(`${it.title} ${site.name}`) ? ('concours' as const) : ('offre' as const) } : {}),
        deadline,
        ...(it.grade ? { grade: it.grade } : {}),
        ...(it.contract ? { contract: it.contract } : {}),
        ...(reference ? { reference } : {}),
        decision: dup || excluded ? 'no_match' : 'unknown',
        decision_reason: dup ? `doublon de « ${dup.title} »` : excluded ? `${EXCLUDED_PREFIX}${excluded}` : '',
        duplicate_of: dup ? dup.id : null,
        status: dup || excluded ? 'ignored' : 'new',
        job_id: null,
        score: null,
        error: null,
      };
      fresh.push(f);
      if (dup) {
        dupCount++;
        alsoOn.push({ id: dup.id, site_id: site.id, url });
      } else if (!excluded) toTriage.push({ finding: f, site });
    }
    mutate((w) => {
      w.findings = [...fresh, ...w.findings].map((f) => {
        const extra = alsoOn.filter((x) => x.id === f.id).map(({ site_id, url }) => ({ site_id, url }));
        return extra.length ? { ...f, also_on: [...(f.also_on ?? []), ...extra] } : f;
      });
      w.sites = w.sites.map((s) => (s.id === site.id ? { ...s, last_checked_at: new Date().toISOString(), last_error: nonWeb ? `${nonWeb} lien(s) non web ignoré(s)` : null, last_count: items.length } : s));
    });
    if (nonWeb) addLog(`${site.name} : ${nonWeb} annonce(s) ignorée(s), lien absent ou non web (http/https)`);
    summary.checked++;
    const excludedCount = fresh.filter((f) => f.status === 'ignored' && !f.duplicate_of).length;
    const dupNote = dupCount ? `, ${dupCount} doublon(s) masqué(s)` : '';
    if (firstPass) {
      addLog(`${site.name} : première indexation, ${fresh.length - dupCount} offre(s) déjà en ligne, triées sans évaluation automatique${excludedCount ? ` (${excludedCount} exclue(s) par mot-clé)` : ''}${dupNote}`);
      return;
    }
    summary.new_items += fresh.length - dupCount;
    addLog(`${site.name} : ${items.length} offre(s), ${fresh.length - dupCount} nouvelle(s)${excludedCount ? `, ${excludedCount} exclue(s) par mot-clé` : ''}${dupNote}`);
  } catch (e) {
    const msg = errMsg(e);
    // même règle : un échec ne compte pas comme première indexation (sinon tout l'existant passerait pour nouveau)
    patchSite(site.id, { last_checked_at: site.last_checked_at === null ? null : new Date().toISOString(), last_error: msg });
    addLog(`${site.name} : erreur — ${msg}`);
    summary.errors.push(`${site.name} : ${msg}`);
  }
}

async function triageNew(toTriage: Array<{ finding: WatchFinding; site: WatchSite }>, summary: WatchRunSummary, runDir: string): Promise<TriageResult | null> {
  if (!toTriage.length) return null;
  const w = getWatch();
  const inputs: TriageInput[] = toTriage.map(({ finding, site }) => ({ id: finding.id, site: site.name, title: finding.title, location: finding.location, posted: finding.posted_at ?? '', snippet: finding.snippet, deadline: finding.deadline ?? '', grade: finding.grade ?? '', reference: finding.reference ?? '', public_sector: !!site.public_sector, events: !!site.events, ...(site.events ? { url: finding.url } : {}) }));
  // recent postings already triaged (not duplicates themselves): Claude spots the same posting under another title / language
  const triaging = new Set(inputs.map((i) => i.id));
  const siteNames = new Map(w.sites.map((s) => [s.id, s.name]));
  const known: KnownFinding[] = w.findings
    .filter((f) => !triaging.has(f.id) && !f.duplicate_of && f.decision !== 'unknown' && !/^exclu par mot-cl/.test(f.decision_reason) && Date.now() - new Date(f.first_seen_at).getTime() < KNOWN_MAX_AGE_DAYS * 86_400_000)
    .sort((a, b) => Number(b.decision === 'match') - Number(a.decision === 'match') || b.first_seen_at.localeCompare(a.first_seen_at))
    .slice(0, 150)
    .map((f) => ({ id: f.id, site: siteNames.get(f.site_id) ?? '', title: f.title, company: f.company, deadline: f.deadline ?? '', reference: f.reference ?? '' }));
  addLog(`Tri de ${inputs.length} offre(s) (recherche + compatibilité avec le profil)…`);
  let profile = '';
  try {
    profile = composeProfile(getSettings()).text;
  } catch {
    /* no profile: the triage falls back on the search criteria */
  }
  if (!profile.trim()) addLog('Aucun profil disponible : le tri ne juge que la recherche (renseigne le profil pour repérer les offres compatibles hors mots-clés).');
  const res = await triageItems(getSettings(), w.criteria, w.sites, inputs, runDir, addLog, profile, known, calibrationSamples());
  let matches = 0;
  let profileOnly = 0;
  let deferred = 0;
  let dups = 0;
  mutate((st) => {
    const extraSources = new Map<string, Array<{ site_id: string; url: string }>>();
    st.findings = st.findings.map((f) => {
      const d = res.decisions.get(f.id);
      if (!d) return f;
      if (d.duplicate_of && d.duplicate_of !== f.id) {
        dups++;
        extraSources.set(d.duplicate_of, [...(extraSources.get(d.duplicate_of) ?? []), { site_id: f.site_id, url: f.url }]);
        return { ...f, decision: 'no_match', decision_reason: d.reason || 'doublon', duplicate_of: d.duplicate_of, fit: d.fit, match_basis: 'aucun', status: f.job_id ? f.status : 'ignored' };
      }
      if (d.deferred) {
        // keyword rule without a hit: not ruled out, Claude will judge it against the profile on the next run
        deferred++;
        return { ...f, decision: 'unknown', decision_reason: d.reason, status: f.job_id ? f.status : 'new' };
      }
      const kind = mergeKind(f.kind, d.kind);
      const eventDate = d.event_date || f.event_date || null;
      const past = kind === 'evenement' && (daysUntil(eventDate) ?? 0) < 0;
      const match = d.match && !past;
      if (match) matches++;
      if (match && d.match_basis === 'profil') profileOnly++;
      const old = match && kind !== 'evenement' && !recentEnough(f.posted_at);
      return {
        ...f,
        title: d.title_clean || f.title,
        company: d.company || f.company,
        location: d.location || f.location,
        decision: match ? 'match' : 'no_match',
        decision_reason: old ? d.reason + OLD_POSTING_SUFFIX : past ? `${d.reason}${d.reason ? ' ' : ''}(événement passé)` : d.reason,
        fit: d.fit,
        match_basis: match ? d.match_basis : 'aucun',
        // an event is never evaluated as a posting: it waits for the user
        // une annonce créée à la main pendant le tri garde son statut (jamais remise dans la file automatique)
        status: f.job_id ? f.status : match ? (st.criteria.auto_evaluate && !old && !f.backlog && kind !== 'evenement' ? 'queued' : 'new') : 'ignored',
        kind,
        deadline: f.deadline || d.deadline || null,
        ...(eventDate ? { event_date: eventDate } : {}),
        grade: f.grade || d.grade || undefined,
        reference: f.reference || d.reference || undefined,
        summary: d.summary || f.summary,
      };
    });
    if (extraSources.size) st.findings = st.findings.map((f) => (extraSources.has(f.id) ? { ...f, also_on: [...(f.also_on ?? []), ...extraSources.get(f.id)!] } : f));
    // second look once the triage has read the employer (job boards give it only in the row): the same posting seen
    // earlier on the employer's site or on another board is hidden before any evaluation
    const boards = boardNames(st.sites);
    for (const f of st.findings) {
      if (!res.decisions.has(f.id) || f.decision !== 'match' || f.duplicate_of || f.job_id) continue;
      const dup = findDuplicate({ key: f.key ?? f.url, site_id: f.site_id, title: f.title, company: f.company, reference: f.reference ?? '', deadline: f.deadline ?? null, posted_at: f.posted_at, location: f.location, seen_at: f.first_seen_at, strict: strictSites(st.sites).has(f.site_id) }, st.findings.filter((x) => x.id !== f.id && x.first_seen_at <= f.first_seen_at && !(res.decisions.has(x.id) && x.first_seen_at === f.first_seen_at && x.id > f.id)), new Date(), boards);
      if (!dup) continue;
      matches--;
      dups++;
      f.decision = 'no_match';
      f.decision_reason = `doublon de « ${dup.title} »`;
      f.duplicate_of = dup.id;
      f.match_basis = 'aucun';
      f.status = 'ignored';
      dup.also_on = [...(dup.also_on ?? []), { site_id: f.site_id, url: f.url }];
    }
  });
  summary.matches += matches;
  addLog(
    `Tri terminé : ${matches} correspondance(s) sur ${inputs.length}${profileOnly ? `, dont ${profileOnly} repérée(s) grâce au profil (hors mots-clés)` : ''}${deferred ? `, ${deferred} en attente du tri par Claude` : ''}${dups ? `, ${dups} doublon(s) masqué(s)` : ''}${res.fallback ? ' (règle des mots-clés)' : res.cost_usd ? ` (${res.cost_usd.toFixed(2)} $)` : ''}`,
  );
  return res;
}

function frDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function deadlineLabel(f: WatchFinding): string {
  if (!f.deadline) return '';
  const n = daysUntil(f.deadline);
  const what = f.kind === 'evenement' ? 'inscription avant le' : 'date limite';
  return n == null ? '' : n < 0 ? ` (${f.kind === 'evenement' ? 'inscriptions closes' : 'clos'} le ${frDate(f.deadline)})` : ` · ${what} ${frDate(f.deadline)}${n <= 14 ? ` (J-${n})` : ''}`;
}

function eventLabel(f: WatchFinding): string {
  if (f.kind !== 'evenement' || !f.event_date) return '';
  const n = daysUntil(f.event_date);
  return ` · le ${frDate(f.event_date)}${n != null && n >= 0 && n <= 14 ? ` (J-${n})` : ''}${f.event_format ? `, ${f.event_format}` : ''}`;
}

const KIND_PREFIX: Record<NonNullable<WatchFinding['kind']>, string> = { offre: '', concours: 'Concours : ', evenement: 'Événement : ' };

/** An event found on an event site stays an event; otherwise the strongest signal wins (event, then competition). */
function mergeKind(current: WatchFinding['kind'], triaged: NonNullable<WatchFinding['kind']>): WatchFinding['kind'] {
  if (current === 'evenement' || triaged === 'evenement') return 'evenement';
  if (current === 'concours' || triaged === 'concours') return 'concours';
  return current ?? (triaged === 'offre' ? undefined : triaged);
}

/** Still worth showing / reading: the application or registration deadline and the event day are not past. */
function isOpen(f: WatchFinding): boolean {
  if (f.deadline && (daysUntil(f.deadline) ?? 0) < 0) return false;
  if (f.kind === 'evenement' && f.event_date && (daysUntil(f.event_date) ?? 0) < 0) return false;
  return true;
}

/** Read first: events and public-sector findings (dates matter most). */
function priority(f: WatchFinding): boolean {
  return f.kind === 'evenement' || f.kind === 'concours' || getWatch().sites.some((s) => s.id === f.site_id && s.public_sector);
}

/**
 * Postings already fully evaluated: the fit announced by the triage next to the final score. Given to the triage so that
 * the fit it announces predicts the evaluation's scale (a score under 10 is a failed evaluation).
 */
function calibrationSamples(): CalibrationSample[] {
  const w = getWatch();
  const siteNames = new Map(w.sites.map((s) => [s.id, s.name]));
  return w.findings
    .filter((f) => f.fit != null && f.score != null && f.score >= 10 && f.kind !== 'evenement' && !f.duplicate_of)
    .sort((a, b) => b.first_seen_at.localeCompare(a.first_seen_at))
    .slice(0, CALIBRATION_MAX)
    .map((f) => ({ site: siteNames.get(f.site_id) ?? '', title: f.title, company: f.company, fit: f.fit!, score: f.score! }));
}

function visibleMatch(f: WatchFinding): boolean {
  return f.decision === 'match' && !f.duplicate_of && f.status !== 'ignored';
}

/** Reads the page of the new matches (competitions first, then best fits) to fill subject, conditions and deadline. */
async function enrichMatches(runDir: string): Promise<void> {
  const w = getWatch();
  const sites = new Map(w.sites.map((s) => [s.id, s]));
  const todo = w.findings
    .filter((f) => visibleMatch(f) && !f.details_at && isOpen(f))
    .sort((a, b) => Number(priority(b)) - Number(priority(a)) || (b.fit ?? -1) - (a.fit ?? -1))
    .slice(0, DETAILS_MAX_PER_RUN);
  if (!todo.length) return;
  addLog(`Lecture de ${todo.length} offre(s) retenue(s) : objet, conditions, date limite…`);
  const inputs: DetailsInput[] = [];
  for (const f of todo) {
    try {
      const text = await fetchPostingText(sites.get(f.site_id), f);
      inputs.push({ id: f.id, site: sites.get(f.site_id)?.name ?? '', title: f.title, company: f.company, text, event: f.kind === 'evenement' });
    } catch (e) {
      patchFinding(f.id, { details_at: new Date().toISOString() });
      addLog(`Page illisible pour « ${f.title} » : ${errMsg(e)}`);
    }
  }
  if (!inputs.length) return;
  const res = await detailsFor(getSettings(), inputs, runDir, addLog);
  const now = new Date().toISOString();
  mutate((st) => {
    st.findings = st.findings.map((f) => {
      const d = res.details.get(f.id);
      if (!d) return f;
      // an event site keeps its findings as events; a page read as an event leaves the evaluation queue
      if (!d.is_posting) {
        // the page is no posting (institutional page, news, listing): out of the matches, never evaluated
        return { ...f, details_at: now, decision: 'no_match' as const, status: f.job_id ? f.status : ('ignored' as const), decision_reason: `pas une offre : ${d.summary || 'page sans poste ni procédure de sélection'}`, summary: d.summary || f.summary };
      }
      const kind = sites.get(f.site_id)?.events ? 'evenement' : d.kind || f.kind;
      const eventDate = d.event_date || f.event_date || null;
      return {
        ...f,
        details_at: now,
        kind,
        ...(kind === 'evenement' && f.status === 'queued' ? { status: 'new' as const } : {}),
        deadline: d.deadline || f.deadline || null,
        ...(eventDate ? { event_date: eventDate } : {}),
        ...(d.event_format ? { event_format: d.event_format } : {}),
        grade: d.grade || f.grade,
        contract: d.contract || f.contract,
        reference: f.reference || d.reference || undefined,
        company: f.company && f.company !== sites.get(f.site_id)?.name ? f.company : d.organisation || f.company,
        summary: d.summary || f.summary,
        conditions: d.conditions || f.conditions,
      };
    });
  });
  // a reference / deadline read on the page can reveal that two findings are the same posting
  mutate((st) => {
    for (const f of st.findings) {
      if (!res.details.has(f.id) || f.duplicate_of) continue;
      const dup = findDuplicate({ key: f.key ?? f.url, site_id: f.site_id, title: f.title, company: f.company, reference: f.reference ?? '', deadline: f.deadline ?? null, posted_at: f.posted_at, location: f.location, seen_at: f.first_seen_at, strict: strictSites(st.sites).has(f.site_id) }, st.findings.filter((x) => x.id !== f.id && x.first_seen_at <= f.first_seen_at), new Date(), boardNames(st.sites));
      if (!dup) continue;
      f.duplicate_of = dup.id;
      f.status = f.job_id ? f.status : 'ignored';
      f.decision_reason = `doublon de « ${dup.title} »`;
      dup.also_on = [...(dup.also_on ?? []), { site_id: f.site_id, url: f.url }];
    }
  });
  addLog(`Détails lus pour ${inputs.length} offre(s)${res.claude ? (res.cost_usd ? ` (${res.cost_usd.toFixed(2)} $)` : '') : ' (date limite tirée du texte, sans Claude)'}`);
}

/** One notification for the matches not announced yet: what it is, where, until when. */
function notifyNewMatches(): void {
  const fresh = getWatch().findings.filter((f) => visibleMatch(f) && !f.notified_at && isOpen(f));
  if (!fresh.length) return;
  const label = (f: WatchFinding) => `${KIND_PREFIX[f.kind ?? 'offre']}${f.title}${f.grade ? ` (${f.grade})` : ''} — ${f.company}${eventLabel(f)}${deadlineLabel(f)}`;
  if (fresh.length === 1) {
    const f = fresh[0];
    notify(`${label(f)}${f.summary ? `\n${f.summary}` : ''}`);
  } else {
    const sorted = [...fresh].sort((a, b) => (a.deadline ?? a.event_date ?? '9999').localeCompare(b.deadline ?? b.event_date ?? '9999'));
    notify(`${fresh.length} offres, concours ou événements correspondent à ton profil :\n${sorted.slice(0, NOTIFY_LIST_MAX).map(label).join('\n')}${fresh.length > NOTIFY_LIST_MAX ? '\n…' : ''}`);
  }
  const ids = new Set(fresh.map((f) => f.id));
  const now = new Date().toISOString();
  mutate((w) => {
    w.findings = w.findings.map((f) => (ids.has(f.id) ? { ...f, notified_at: now } : f));
  });
}

/** Reminders before the application deadline of the matches still open (not ignored, not applied). */
export function deadlineReminders(): void {
  const w = getWatch();
  const days = [...new Set((w.criteria.reminder_days ?? []).filter((n) => Number.isFinite(n) && n >= 0))].sort((a, b) => b - a);
  if (!days.length) return;
  const due: Array<{ f: WatchFinding; left: number; marks: number[] }> = [];
  for (const f of w.findings) {
    if (!visibleMatch(f) || !f.deadline) continue;
    const left = daysUntil(f.deadline);
    if (left == null || left < 0) continue;
    if (f.job_id) {
      try {
        if (DONE_JOB_STATUSES.has(getJob(f.job_id).status)) continue;
      } catch {
        /* job deleted: keep reminding */
      }
    }
    const sent = f.reminders_sent ?? [];
    const reached = days.filter((d) => left <= d && !sent.includes(d));
    if (reached.length) due.push({ f, left, marks: reached });
  }
  // events: a second reminder track on the day of the event itself (separate marks from the registration deadline)
  const dueEvents: Array<{ f: WatchFinding; left: number; marks: number[] }> = [];
  for (const f of w.findings) {
    if (!visibleMatch(f) || f.kind !== 'evenement' || !f.event_date) continue;
    const left = daysUntil(f.event_date);
    if (left == null || left < 0) continue;
    const sent = f.event_reminders_sent ?? [];
    const reached = days.filter((d) => left <= d && !sent.includes(d));
    if (reached.length) dueEvents.push({ f, left, marks: reached });
  }
  if (!due.length && !dueEvents.length) return;
  for (const { f, left } of due) {
    if (f.kind === 'evenement') notify(`Rappel J-${left} : inscription à l’événement « ${f.title} » — ${f.company}, avant le ${frDate(f.deadline!)}${f.event_date ? ` (événement le ${frDate(f.event_date)})` : ''}`);
    else notify(`Rappel J-${left} : ${f.kind === 'concours' ? 'concours ' : ''}« ${f.title} » — ${f.company}, date limite ${frDate(f.deadline!)}`);
  }
  for (const { f, left } of dueEvents) notify(`Rappel : événement « ${f.title} » — ${f.company}, ${left === 0 ? 'aujourd’hui' : left === 1 ? 'demain' : `dans ${left} jours`} (${frDate(f.event_date!)})${f.event_format ? `, ${f.event_format}` : ''}`);
  const marks = new Map(due.map((d) => [d.f.id, d.marks]));
  const eventMarks = new Map(dueEvents.map((d) => [d.f.id, d.marks]));
  mutate((st) => {
    st.findings = st.findings.map((f) => {
      let g = f;
      if (marks.has(f.id)) g = { ...g, reminders_sent: [...(g.reminders_sent ?? []), ...marks.get(f.id)!] };
      if (eventMarks.has(f.id)) g = { ...g, event_reminders_sent: [...(g.event_reminders_sent ?? []), ...eventMarks.get(f.id)!] };
      return g;
    });
  });
  addLog(`${due.length + dueEvents.length} rappel(s) envoyé(s)${dueEvents.length ? `, dont ${dueEvents.length} pour un jour d’événement` : ''}`);
}

function autoAllowed(): boolean {
  let ok = false;
  mutate((w) => {
    if (w.auto_today.date !== today()) w.auto_today = { date: today(), count: 0 };
    ok = w.auto_today.count < w.criteria.max_auto_per_day;
  });
  return ok;
}

/** En file sans annonce, ou laissée en file par une indisponibilité de Claude (son annonce existe déjà et sera réutilisée). */
function stillQueued(f: WatchFinding): boolean {
  return f.status === 'queued' && (!f.job_id || (!!f.error && isUnavailableError(f.error)));
}

async function processQueued(summary: WatchRunSummary, runDir: string): Promise<void> {
  const queued = getWatch()
    .findings.filter((f) => stillQueued(f) && f.decision === 'match' && f.kind !== 'evenement')
    // the daily cap goes to the best fits with the profile first, then the oldest
    .sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1) || a.first_seen_at.localeCompare(b.first_seen_at));
  if (!queued.length) return;
  if (!getWatch().criteria.auto_evaluate) {
    addLog('Évaluation automatique désactivée : les correspondances attendent une action manuelle.');
    return;
  }
  let prechecks = 0;
  let profile: string | null = null;
  for (const snapshotItem of queued) {
    // re-read: the user may have ignored the finding or switched the automation off during the run
    if (!getWatch().criteria.auto_evaluate) {
      addLog('Évaluation automatique désactivée en cours de route : les correspondances restantes attendent une action manuelle.');
      break;
    }
    const q = getWatch().findings.find((f) => f.id === snapshotItem.id);
    if (!q || !stillQueued(q)) continue;
    // annonce déjà créée lors d'un passage où Claude était indisponible : on la reprend au lieu d'en créer une autre
    let existing: Job | null = null;
    if (q.job_id) {
      try {
        existing = getJob(q.job_id);
      } catch {
        // annonce supprimée entre-temps par l'utilisateur : la correspondance lui est rendue
        patchFinding(q.id, { status: 'new', job_id: null, error: null });
        continue;
      }
      if (existing.evaluations.length) {
        patchFinding(q.id, { status: existing.generations.length ? 'generated' : 'evaluated', error: null });
        continue;
      }
    }
    if (!recentEnough(q.posted_at)) {
      // the cap is for fresh postings: an old one (> 30 days) is left to the user
      patchFinding(q.id, { status: 'new', decision_reason: q.decision_reason.endsWith(OLD_POSTING_SUFFIX) ? q.decision_reason : q.decision_reason + OLD_POSTING_SUFFIX });
      addLog(`Offre ancienne (plus de ${AUTO_MAX_AGE_DAYS} jours), non évaluée automatiquement : ${q.title}`);
      continue;
    }
    // one vacancy published once per career / grade, or re-listed: the evaluation already made stands for it
    const twin = existing ? null : sameJobJudged(q, getWatch().findings);
    if (twin) {
      const verdict = twin.score != null ? `déjà évalué (score ${twin.score} / 100)` : `déjà écarté par le pré-contrôle (score estimé ${twin.estimate} / 100)`;
      patchFinding(q.id, { status: 'new', error: null, decision_reason: `même poste ${verdict} : « ${twin.title} » — non évaluée une seconde fois, à lancer à la main si tu veux` });
      addLog(`Même poste ${verdict}, pas de seconde évaluation : ${q.title}`);
      continue;
    }
    if (!autoAllowed()) {
      addLog(`Plafond quotidien atteint (${getWatch().criteria.max_auto_per_day} évaluation(s) automatique(s)) : les correspondances restantes attendent demain ou une action manuelle.`);
      break;
    }
    const state = getWatch();
    const site = state.sites.find((s) => s.id === q.site_id);
    const criteria = state.criteria;
    let jobId: string | null = existing?.id ?? null;
    let counted = false;
    let claudeStage = false;
    try {
      let job = existing;
      if (!job) {
        addLog(`Lecture de l’annonce : ${q.title}`);
        const posting = await fetchPostingText(site, q);
        // Pre-check on the whole posting: the triage only saw a title and a snippet, so a required language or
        // « 8 years of experience » shows up here. Under the threshold, no annonce is created and no evaluation runs.
        const threshold = Math.round(criteria.precheck_min ?? 0);
        if (threshold > 0) {
          if (prechecks >= PRECHECK_MAX_PER_RUN) {
            addLog(`Pré-contrôle : ${PRECHECK_MAX_PER_RUN} offres lues pendant ce passage, les correspondances restantes attendent le prochain.`);
            break;
          }
          if (profile === null) {
            try {
              profile = composeProfile(getSettings()).text;
            } catch {
              profile = '';
            }
          }
          if (profile.trim()) {
            prechecks++;
            let pre: Awaited<ReturnType<typeof precheckPosting>> | null = null;
            try {
              pre = await precheckPosting(getSettings(), profile, { id: q.id, title: q.title, company: q.company, posting }, runDir);
            } catch (e) {
              // Claude out of reach: same path as the evaluation (the finding stays queued); any other failure of
              // this cheap call must not block the evaluation
              if (isUnavailableError(errMsg(e))) {
                claudeStage = true;
                throw e;
              }
              addLog(`Pré-contrôle en échec (${errMsg(e)}) : évaluation complète lancée quand même pour « ${q.title} ».`);
            }
            if (pre) {
              patchFinding(q.id, { estimate: pre.estimate });
              if (pre.estimate < threshold) {
                patchFinding(q.id, { status: 'new', error: null, decision_reason: precheckReason(pre.estimate, threshold, pre.blockers, pre.reason) });
                addLog(`Pré-contrôle : « ${q.title} » estimée à ${pre.estimate} / 100${pre.blockers.length ? ` (${pre.blockers.join(' ; ')})` : ''}, sous le seuil de ${threshold} : pas d’évaluation automatique.`);
                continue;
              }
              addLog(`Pré-contrôle : « ${q.title} » estimée à ${pre.estimate} / 100, évaluation complète lancée.`);
            }
          }
        }
        job = upsertJob(buildJob(site, q, posting));
        jobId = job.id;
      }
      patchFinding(q.id, { job_id: job.id, error: null });
      addLog(`Évaluation automatique : ${q.title} — ${job.company}`);
      claudeStage = true;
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
      if (run?.evaluation.meta.is_job_posting === false) {
        patchFinding(q.id, { decision: 'no_match', decision_reason: `pas une offre (selon l’évaluation) : ${run.evaluation.meta.summary.slice(0, 200)}` });
        addLog(`Pas une offre d'emploi selon l'évaluation, aucun dossier généré : ${label}`);
        continue;
      }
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
      // seulement pendant l'appel à Claude : « Texte de l'annonce introuvable » (page illisible) n'est pas une panne de Claude
      if (claudeStage && !counted && isUnavailableError(msg)) {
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
    // findings excluded by a keyword that no longer matches the title (rule now in whole words, or criteria changed) go back to the triage
    const criteria = getWatch().criteria;
    const unexcluded = new Set(getWatch().findings.filter((f) => f.status === 'ignored' && !f.job_id && !f.duplicate_of && f.decision_reason.startsWith(EXCLUDED_PREFIX) && !excludedBy(criteria, f.title)).map((f) => f.id));
    if (unexcluded.size) {
      mutate((w) => {
        w.findings = w.findings.map((f) => (unexcluded.has(f.id) ? { ...f, decision: 'unknown', status: 'new', decision_reason: '' } : f));
      });
      addLog(`${unexcluded.size} offre(s) écartée(s) par un mot-clé qui ne figure plus dans le titre (mots entiers) : remise(s) au tri.`);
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
    if (!claudeDown) {
      try {
        await enrichMatches(runDir);
      } catch (e) {
        addLog(`Lecture des détails impossible : ${errMsg(e)}`);
      }
    }
    dedupeExisting();
    notifyNewMatches();
    if (claudeDown) addLog('Claude indisponible : aucune évaluation lancée sur les correspondances issues de la règle des mots-clés ; elles attendent la prochaine vérification.');
    else await processQueued(summary, runDir);
    deadlineReminders();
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
  // double clic ou passage automatique pendant la lecture de la page : l'annonce créée entre-temps est rendue
  const linked = getWatch().findings.find((f) => f.id === findingId)?.job_id;
  if (linked && linked !== finding.job_id) {
    try {
      return getJob(linked);
    } catch {
      /* supprimée : on en crée une */
    }
  }
  const job = upsertJob(buildJob(site, finding, posting));
  // a manually linked finding keeps its status ('queued' is reserved for the automatic path); 'error' is cleared
  const current = getWatch().findings.find((f) => f.id === findingId)?.status ?? finding.status;
  patchFinding(findingId, { job_id: job.id, error: null, status: current === 'error' ? 'new' : current });
  addLog(`Annonce créée à la main : ${finding.title}`);
  return job;
}

// ---------------------------------------------------------------------------------------------- import from a link

/** « Technology & Architecture Analyst | Deloitte Luxembourg » → « Technology & Architecture Analyst » (default only). */
function cleanPageTitle(title: string): string {
  const parts = (title ?? '').split(/\s+[|–—]\s+|\s+-\s+/).map((s) => s.trim()).filter(Boolean);
  const first = (parts[0] ?? '').replace(/\s+(job details|job description|offre d.emploi|détails de l.offre)\s*$/i, '').trim();
  return /^(careers?|jobs?|carrières?|emplois?|home|accueil)$/i.test(first) ? '' : first.slice(0, 160);
}

export interface ImportedPosting {
  url: string;
  posting: string;
  title: string;
}

/** Reads a posting from its link: Workday through its JSON API, every other site in the hidden window of the watch. */
export async function readPostingFromUrl(rawUrl: string): Promise<ImportedPosting> {
  let u: URL;
  try {
    u = new URL(rawUrl.trim().replace(/&amp;/g, '&'));
  } catch {
    throw new Error('Lien invalide : colle l’adresse complète de l’annonce (https://…)');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Lien invalide : seules les adresses http(s) sont acceptées');
  const url = u.toString();
  if (/myworkdayjobs\.com$/i.test(u.hostname)) {
    try {
      const text = (await fetchWorkdayDetail(url)).trim();
      if (text.length >= MIN_POSTING_CHARS) return { url, posting: text, title: text.split('\n')[0].trim().slice(0, 160) };
    } catch {
      /* fall back to the rendered page */
    }
  }
  if (isEightfoldUrl(url)) {
    try {
      const text = (await fetchEightfoldDetail(url)).trim();
      if (text.length >= MIN_POSTING_CHARS) return { url, posting: text, title: text.split('\n')[0].trim().slice(0, 160) };
    } catch {
      /* fall back to the rendered page */
    }
  }
  let page: { title: string; url: string; text: string };
  try {
    page = await fetchGenericPage(url);
  } catch (e) {
    const msg = errMsg(e);
    if (msg === CHALLENGE_MESSAGE) {
      openSiteWindow(url, u.hostname);
      throw new Error('Le site demande une vérification anti-robot : passe-la dans la fenêtre qui vient de s’ouvrir, puis relance « Lire l’annonce »');
    }
    throw new Error(`Impossible de lire la page : ${msg}`);
  }
  const text = page.text.trim();
  if (text.length < MIN_POSTING_CHARS) throw new Error('Texte de l’annonce introuvable ou trop court sur la page (annonce expirée ou page de connexion ?)');
  return { url, posting: text, title: cleanPageTitle(page.title) };
}

/** Fills a job from a link (posting, link, title if empty, note) and links the watch finding with the same link, if any. */
export async function importJobFromUrl(win: BrowserWindow | null, jobId: string, rawUrl: string): Promise<Job> {
  if (win) currentWin = win;
  const read = await readPostingFromUrl(rawUrl);
  const job = getJob(jobId);
  const key = normalizeUrl(read.url);
  const finding = getWatch().findings.find((f) => normalizeUrl(f.url) === key);
  job.posting = read.posting;
  job.source_url = read.url;
  if (!job.title.trim()) job.title = (finding?.title || read.title).trim();
  if (!job.company.trim() && finding?.company) job.company = finding.company.trim();
  const line = `Importée depuis le lien le ${new Date().toLocaleDateString('fr-FR')}`;
  if (!job.notes.includes('Importée depuis le lien')) job.notes = job.notes.trim() ? `${job.notes.trim()}\n${line}` : line;
  const saved = upsertJob(job);
  if (finding && !finding.job_id) patchFinding(finding.id, { job_id: saved.id, error: null });
  return saved;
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
  try {
    if (!getWatch().running) dedupeExisting();
  } catch (e) {
    addLog(`Doublons : nettoyage impossible — ${errMsg(e)}`);
  }
  const launchedAt = Date.now();
  let lastReminderCheck = 0;
  let lastFailureAt = 0;
  const tick = async () => {
    try {
      if (running) return;
      // après un échec, pas de nouvel essai chaque minute (last_run_at n'a pas bougé)
      if (Date.now() - lastFailureAt < FAILURE_BACKOFF_MS) return;
      if (Date.now() - lastReminderCheck > 3600 * 1000) {
        lastReminderCheck = Date.now();
        deadlineReminders();
      }
      const w = getWatch();
      if (!dueNow(w, launchedAt)) return;
      await runWatch(getWin());
    } catch (e) {
      lastFailureAt = Date.now();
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
