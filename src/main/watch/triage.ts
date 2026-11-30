// Triage of the postings found by the watch: one cheap Claude call per batch (no tools, Sonnet), with a
// keyword-rule fallback when the CLI is unavailable. Everything but `triageWithClaude` is pure and testable.
import fs from 'node:fs';
import path from 'node:path';
import type { FindingKind, Settings, WatchCriteria, WatchSite } from '@shared/types';
import { WATCH_TRIAGE_SCHEMA } from '@shared/schema';
import { runClaude } from '../claude';
import { resolveClaude } from '../env';
import { localIsoDate } from './dedup';

export interface TriageInput {
  id: string;
  site: string;       // site name
  title: string;
  location: string;
  posted: string;     // ISO date or ''
  snippet: string;
  deadline?: string;  // ISO date or '' (stated by the listing)
  grade?: string;
  reference?: string;
  public_sector?: boolean;
  events?: boolean;    // the site lists recruiting events, not postings
  url?: string;        // given to Claude for events: the link often names the event when the listing shows only a date
}

/** A posting already known (recent, not a duplicate itself), given to Claude to spot repeats of it. */
export interface KnownFinding {
  id: string;
  site: string;
  title: string;
  company: string;
  deadline: string;
  reference: string;
}

export interface TriageDecision {
  id: string;
  match: boolean;
  fit: number | null;          // 0–100 compatibility with the profile; null when the keyword rule decided
  match_basis: 'criteres' | 'profil' | 'les_deux' | 'aucun' | null;
  deferred: boolean;           // keyword rule found nothing: left « à trier » so Claude judges it against the profile next run
  reason: string;
  title_clean: string;
  company: string;
  location: string;
  kind: FindingKind;
  deadline: string;            // ISO date or '' (event: registration deadline)
  event_date: string;          // event: ISO date of the event, else ''
  grade: string;
  reference: string;
  summary: string;
  duplicate_of: string;        // id of a known posting this one repeats, or ''
}

export interface TriageResult {
  decisions: Map<string, TriageDecision>;
  fallback: boolean;        // true when the keyword rule decided (CLI unavailable or call failed)
  fallback_reason: string;  // '' when Claude answered
  cost_usd: number;
}

export const TRIAGE_BATCH = 60;
export const TRIAGE_MODEL = 'sonnet';
export const TRIAGE_BUDGET_USD = 1;
/** The profile goes whole into the triage prompt up to this size (the Obsidian sheet is ~55k chars). */
export const TRIAGE_PROFILE_MAX_CHARS = 70_000;

// ---------------------------------------------------------------------------------------------- keyword rules

function norm(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function containsTerm(haystack: string, term: string): boolean {
  const t = norm(term).trim();
  if (!t) return false;
  const h = norm(haystack);
  // short acronyms (IA, AI, BI…) must stand as whole words, longer terms may be substrings (Power Apps / PowerApps…)
  if (t.length <= 3) return new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(h);
  return h.includes(t);
}

/** Whole-word match (a plural « s » allowed): an excluded « Director » must not rule out « Directorate », nor « Stage » « Stagecoach ». */
function containsWord(haystack: string, term: string): boolean {
  const t = norm(term).trim();
  if (!t) return false;
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
  return new RegExp(`(^|[^a-z0-9])${escaped}(e?s)?([^a-z0-9]|$)`).test(norm(haystack));
}

/** The exclude term found in the title (whole words), or null. Applied before triage (saves a Claude call per obvious miss). */
export function excludedBy(criteria: WatchCriteria, title: string): string | null {
  for (const term of criteria.keywords_exclude) if (containsWord(title, term)) return term;
  return null;
}

/**
 * Fallback rule (Claude unavailable): match when any include term appears in the title or the snippet. Without a
 * hit the posting is NOT ruled out: it stays « à trier » (deferred) so that the next triage by Claude can judge it
 * against the profile — a posting may fit the profile without containing any searched keyword.
 */
export function keywordDecision(criteria: WatchCriteria, input: TriageInput): TriageDecision {
  const text = `${input.title}\n${input.snippet}`;
  const hit = criteria.keywords_include.find((k) => containsTerm(text, k));
  return {
    id: input.id,
    match: !!hit,
    fit: null,
    match_basis: hit ? 'criteres' : null,
    deferred: !hit,
    reason: hit ? `règle mots-clés : « ${hit} » présent (compatibilité avec le profil non estimée)` : 'aucun mot-clé recherché ; en attente du tri par Claude pour juger la compatibilité avec le profil',
    title_clean: input.title,
    company: '',
    location: input.location,
    kind: input.events ? 'evenement' : 'offre',
    deadline: input.deadline ?? '',
    event_date: '',
    grade: input.grade ?? '',
    reference: input.reference ?? '',
    summary: '',
    duplicate_of: '',
  };
}

// ---------------------------------------------------------------------------------------------- prompt

function template(): string {
  const candidates = [path.join(__dirname, 'prompts', 'watch-triage.md'), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', 'watch-triage.md'), path.join(__dirname, '..', 'prompts', 'watch-triage.md')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('Modèle de prompt introuvable : watch-triage.md');
}

/** A finding kind returned by Claude, or '' when it is not one of the three. */
export function parseKind(v: unknown): FindingKind | '' {
  return v === 'offre' || v === 'concours' || v === 'evenement' ? v : '';
}

/** An ISO date (YYYY-MM-DD) returned by Claude, or ''. */
export function isoDate(v: unknown): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : '';
}

export function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => (k in vars ? vars[k] : `{{${k}}}`));
}

export function criteriaBlock(c: WatchCriteria): string {
  return [
    `Description : ${c.description.trim() || '(non renseignée)'}`,
    `Lieux acceptés (locations) : ${c.locations.length ? c.locations.join(', ') : '(tous)'}`,
    `Indices favorables (keywords_include) : ${c.keywords_include.join(', ') || '(aucun)'}`,
    `Indices défavorables (keywords_exclude) : ${c.keywords_exclude.join(', ') || '(aucun)'}`,
  ].join('\n');
}

export function sitesBlock(sites: WatchSite[]): string {
  return sites.map((s) => `- ${s.name} (${s.kind}${s.aggregator ? ', agrégateur multi-employeurs' : ''}) → ${s.notes.trim() || '(pas de note)'}`).join('\n') || '(aucun site)';
}

function cell(s: string): string {
  return (s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
}

export function itemsBlock(items: TriageInput[]): string {
  return items
    .map((i) => {
      const facts = [i.events ? `événements de recrutement${i.url ? `, lien ${cell(i.url)}` : ''}` : '', i.public_sector ? 'secteur public' : '', i.grade ? `grade ${cell(i.grade)}` : '', i.reference ? `réf. ${cell(i.reference)}` : ''].filter(Boolean).join(', ');
      return `${i.id} | ${cell(i.site)} | ${cell(i.title)} | ${cell(i.location) || '—'} | ${i.posted || '—'} | ${i.deadline || '—'} | ${facts || '—'} | ${cell(i.snippet).slice(0, 400) || '—'}`;
    })
    .join('\n');
}

export const KNOWN_MAX = 150;

export function knownBlock(known: KnownFinding[]): string {
  if (!known.length) return '(aucune)';
  return known
    .slice(0, KNOWN_MAX)
    .map((k) => `${k.id} | ${cell(k.site)} | ${cell(k.title)} | ${cell(k.company) || '—'} | ${k.deadline || '—'} | ${cell(k.reference) || '—'}`)
    .join('\n');
}

export function profileBlock(profile: string): string {
  const t = (profile ?? '').trim();
  if (!t) return '(profil non renseigné : estimer `fit` d’après la description de `<criteria>`)';
  if (t.length <= TRIAGE_PROFILE_MAX_CHARS) return t;
  return `${t.slice(0, TRIAGE_PROFILE_MAX_CHARS)}\n\n[… profil tronqué à ${TRIAGE_PROFILE_MAX_CHARS} caractères]`;
}

/** A posting of the watch that got a full evaluation: the triage fit next to the final score, to calibrate the next triages. */
export interface CalibrationSample {
  site: string;
  title: string;
  company: string;
  fit: number;
  score: number;
}

export const CALIBRATION_MAX = 40;

export function calibrationBlock(samples: CalibrationSample[]): string {
  const rows = samples.slice(0, CALIBRATION_MAX);
  if (!rows.length) return '(aucune offre évaluée pour l’instant)';
  return rows.map((s) => `${cell(s.site) || '—'} | ${cell(s.title)} | ${cell(s.company) || '—'} | ${s.fit} → ${s.score}`).join('\n');
}

export function buildTriagePrompt(criteria: WatchCriteria, sites: WatchSite[], items: TriageInput[], profile = '', known: KnownFinding[] = [], calibration: CalibrationSample[] = []): string {
  return fill(template(), {
    CALIBRATION: calibrationBlock(calibration),
    KNOWN: knownBlock(known),
    TODAY: localIsoDate(),
    PROFILE: profileBlock(profile),
    CRITERIA: criteriaBlock(criteria),
    SITES_NOTES: sitesBlock(sites),
    ITEMS: itemsBlock(items),
  });
}

// ---------------------------------------------------------------------------------------------- Claude call

interface TriageOutput {
  items: TriageDecision[];
}

export function isUnavailableError(message: string): boolean {
  return /crédit|credit|session claude|not logged|login|authenticate|oauth|introuvable|impossible de lancer|ENOENT/i.test(message);
}

/**
 * Decides which postings deserve a full evaluation. One `claude -p` call per batch of TRIAGE_BATCH items
 * (no tools, Sonnet, 1 $ cap). On an unavailable CLI (no credit, not logged in, binary missing) or any
 * failure of the call, every item of the batch gets the keyword rule and `fallback` is set.
 */
export async function triageItems(settings: Settings, criteria: WatchCriteria, sites: WatchSite[], inputs: TriageInput[], runDir: string, log: (line: string) => void, profile = '', known: KnownFinding[] = [], calibration: CalibrationSample[] = []): Promise<TriageResult> {
  const result: TriageResult = { decisions: new Map(), fallback: false, fallback_reason: '', cost_usd: 0 };
  if (!inputs.length) return result;
  const applyFallback = (batch: TriageInput[], why: string) => {
    result.fallback = true;
    result.fallback_reason = result.fallback_reason || why;
    for (const i of batch) result.decisions.set(i.id, keywordDecision(criteria, i));
  };

  const claudePath = resolveClaude(settings);
  if (!claudePath) {
    applyFallback(inputs, 'CLI claude introuvable');
    log('Tri par la règle des mots-clés : le CLI claude est introuvable (indique son chemin dans les réglages).');
    return result;
  }

  for (let start = 0; start < inputs.length; start += TRIAGE_BATCH) {
    const batch = inputs.slice(start, start + TRIAGE_BATCH);
    const prompt = buildTriagePrompt(criteria, sites, batch, profile, known, calibration);
    try {
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, `triage-prompt-${start / TRIAGE_BATCH + 1}.md`), prompt, 'utf8');
    } catch {
      /* non-blocking */
    }
    try {
      const res = await runClaude<TriageOutput>({
        claudePath,
        prompt,
        schema: WATCH_TRIAGE_SCHEMA,
        model: TRIAGE_MODEL,
        cwd: runDir,
        tools: [],
        allowedTools: [],
        authMode: settings.auth_mode,
        maxBudgetUsd: TRIAGE_BUDGET_USD,
      });
      result.cost_usd += res.cost_usd ?? 0;
      try {
        fs.writeFileSync(path.join(runDir, `triage-result-${start / TRIAGE_BATCH + 1}.json`), JSON.stringify(res.output, null, 2), 'utf8');
      } catch {
        /* non-blocking */
      }
      const byId = new Map((res.output?.items ?? []).map((d) => [d.id, d]));
      let missing = 0;
      for (const i of batch) {
        const d = byId.get(i.id);
        if (d) {
          const fit = Number.isFinite(d.fit) ? Math.max(0, Math.min(100, Math.round(Number(d.fit)))) : null;
          const basis = d.match_basis && ['criteres', 'profil', 'les_deux', 'aucun'].includes(d.match_basis) ? d.match_basis : null;
          const knownIds = new Set(known.map((k) => k.id));
          const dupOf = typeof d.duplicate_of === 'string' && knownIds.has(d.duplicate_of.trim()) ? d.duplicate_of.trim() : '';
          const deadline = typeof d.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.deadline.trim()) ? d.deadline.trim() : i.deadline ?? '';
          result.decisions.set(i.id, {
            id: i.id,
            match: !!d.match && !dupOf,
            fit,
            match_basis: d.match && !dupOf ? (basis === 'aucun' ? null : basis) : 'aucun',
            deferred: false,
            reason: (d.reason ?? '').trim(),
            title_clean: (d.title_clean ?? '').trim() || i.title,
            company: (d.company ?? '').trim(),
            location: (d.location ?? '').trim() || i.location,
            kind: parseKind(d.kind) || (i.events ? 'evenement' : 'offre'),
            deadline,
            event_date: isoDate(d.event_date),
            grade: (d.grade ?? '').trim() || i.grade || '',
            reference: (d.reference ?? '').trim() || i.reference || '',
            summary: (d.summary ?? '').trim(),
            duplicate_of: dupOf,
          });
        } else {
          missing++;
          result.decisions.set(i.id, keywordDecision(criteria, i));
        }
      }
      if (missing) log(`Tri : ${missing} offre(s) absente(s) de la réponse de Claude, décidée(s) par la règle des mots-clés.`);
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      const why = msg.split('\n')[0];
      if (isUnavailableError(msg)) {
        // no credit / not logged in / binary missing: the remaining batches would fail the same way, no more spawns
        applyFallback(inputs.slice(start), why);
        log(`Claude indisponible (${why}) : tri par la règle des mots-clés pour les ${inputs.length - start} offre(s) restante(s).`);
        break;
      }
      applyFallback(batch, why);
      log(`Tri Claude en échec (${why}) : tri par la règle des mots-clés.`);
    }
  }
  return result;
}
