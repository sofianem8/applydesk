// Pre-check of the watch: before the costly full evaluation of a queued match, one cheap Claude call (no tools,
// Sonnet) reads the WHOLE posting against the profile and estimates the score the evaluation would give. The triage
// only saw a title and a short snippet, so it cannot see a required language or « 8 years of experience »: this is
// where such postings are stopped. Everything but `precheckPosting` is pure and testable.
import fs from 'node:fs';
import path from 'node:path';
import type { Settings, WatchFinding } from '@shared/types';
import { WATCH_PRECHECK_SCHEMA } from '@shared/schema';
import { runClaude } from '../claude';
import { resolveClaude } from '../env';
import { jaccard, titleTokens } from './dedup';
import { fill, profileBlock } from './triage';

export const PRECHECK_MODEL = 'sonnet';
export const PRECHECK_BUDGET_USD = 0.6;
export const PRECHECK_POSTING_MAX_CHARS = 14_000;
/** Marks a finding the pre-check sent back to the user (start of its `decision_reason`). */
export const PRECHECK_PREFIX = 'pré-contrôle : ';

/** Same keys and weights as the full evaluation (prompts/evaluate.md, score.dimensions). */
export const PRECHECK_WEIGHTS: Record<string, number> = {
  competences_techniques: 3,
  experience: 3,
  formation_certifications: 1,
  langues: 2,
  localisation_mobilite: 1,
  seniorite: 2,
  secteur_culture: 1,
};

export interface PrecheckOutput {
  dimensions: Array<{ key: string; score: number }>;
  blockers: string[];
  reason: string;
}

export interface PrecheckResult {
  estimate: number;        // 0–100, weighted mean of the seven dimensions
  blockers: string[];
  reason: string;
  cost_usd: number;
}

/** Weighted mean of the dimensions, like `computeDerived` does for a full evaluation; null when none is usable. */
export function estimateFrom(dimensions: PrecheckOutput['dimensions'] | undefined): number | null {
  let sum = 0;
  let wsum = 0;
  const seen = new Set<string>();
  for (const d of dimensions ?? []) {
    const w = PRECHECK_WEIGHTS[d?.key];
    const s = Number(d?.score);
    if (!w || !Number.isFinite(s) || seen.has(d.key)) continue;
    seen.add(d.key);
    sum += Math.max(0, Math.min(100, s)) * w;
    wsum += w;
  }
  // a partial answer would give a mean over the wrong weights
  return seen.size === Object.keys(PRECHECK_WEIGHTS).length ? Math.round(sum / wsum) : null;
}

/** What the list shows for a finding stopped by the pre-check. */
export function precheckReason(estimate: number, threshold: number, blockers: string[], reason: string): string {
  const why = blockers.length ? blockers.join(' ; ') : reason;
  return `${PRECHECK_PREFIX}score estimé ${estimate} / 100, sous le seuil de ${threshold}${why ? ` (${why})` : ''} — non évaluée automatiquement, à lancer à la main si tu veux`.slice(0, 400);
}

const SAME_JOB_TITLE_MIN = 0.85;
const SAME_JOB_WINDOW_DAYS = 60;

/**
 * A finding already judged (evaluated, or stopped by the pre-check) that is the same job as `f` at the same employer
 * (same title, near-identical words): one vacancy published once per career or grade, or re-listed under another
 * reference. The watch's duplicate rule keeps them apart on purpose (two references = two notices), but judging the
 * job once is enough. An evaluated twin wins over a pre-checked one.
 */
export function sameJobJudged(f: WatchFinding, pool: WatchFinding[], now = Date.now()): WatchFinding | null {
  const toks = titleTokens(f.title);
  const comp = titleTokens(f.company);
  if (toks.size < 2 || !comp.size) return null;
  let prechecked: WatchFinding | null = null;
  for (const o of pool) {
    const evaluated = o.score != null && !!o.job_id;
    const stopped = o.estimate != null && o.decision_reason.startsWith(PRECHECK_PREFIX);
    if (o.id === f.id || (!evaluated && !stopped)) continue;
    const age = (now - new Date(o.first_seen_at).getTime()) / 86_400_000;
    if (Number.isFinite(age) && age > SAME_JOB_WINDOW_DAYS) continue;
    if (jaccard(toks, titleTokens(o.title)) < SAME_JOB_TITLE_MIN) continue;
    if (jaccard(comp, titleTokens(o.company)) < 0.5) continue;
    if (evaluated) return o;
    prechecked ??= o;
  }
  return prechecked;
}

function template(): string {
  const candidates = [path.join(__dirname, 'prompts', 'watch-precheck.md'), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', 'watch-precheck.md'), path.join(__dirname, '..', 'prompts', 'watch-precheck.md')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('Modèle de prompt introuvable : watch-precheck.md');
}

export function buildPrecheckPrompt(profile: string, title: string, company: string, posting: string): string {
  // function replacers everywhere: a « $& » in a posting must not be read as a replacement pattern
  return fill(template(), {
    TODAY: new Date().toISOString().slice(0, 10),
    PROFILE: profileBlock(profile),
    TITLE: title.trim() || '(inconnu)',
    COMPANY: company.trim() || '(inconnu)',
    POSTING: posting.trim().slice(0, PRECHECK_POSTING_MAX_CHARS),
  });
}

/**
 * Estimates the score of one posting. Throws when Claude cannot answer or returns an unusable object: the caller
 * decides (unavailable → the finding stays queued; anything else → the full evaluation runs as before).
 */
export async function precheckPosting(settings: Settings, profile: string, input: { id: string; title: string; company: string; posting: string }, runDir: string): Promise<PrecheckResult> {
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const prompt = buildPrecheckPrompt(profile, input.title, input.company, input.posting);
  try {
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, `precheck-prompt-${input.id}.md`), prompt, 'utf8');
  } catch {
    /* non-blocking */
  }
  const res = await runClaude<PrecheckOutput>({
    claudePath,
    prompt,
    schema: WATCH_PRECHECK_SCHEMA,
    model: PRECHECK_MODEL,
    cwd: runDir,
    tools: [],
    allowedTools: [],
    authMode: settings.auth_mode,
    maxBudgetUsd: PRECHECK_BUDGET_USD,
  });
  try {
    fs.writeFileSync(path.join(runDir, `precheck-result-${input.id}.json`), JSON.stringify(res.output, null, 2), 'utf8');
  } catch {
    /* non-blocking */
  }
  const estimate = estimateFrom(res.output?.dimensions);
  if (estimate == null) throw new Error('Pré-contrôle : réponse incomplète (dimensions manquantes)');
  const blockers = (Array.isArray(res.output.blockers) ? res.output.blockers : []).map((b) => String(b ?? '').trim()).filter(Boolean).slice(0, 3);
  return { estimate, blockers, reason: String(res.output.reason ?? '').trim(), cost_usd: res.cost_usd ?? 0 };
}
