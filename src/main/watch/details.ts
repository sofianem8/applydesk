// Details pass of the watch: for the postings kept by the triage, the posting page is read and one cheap Claude call
// (no tools, Sonnet) says what it is about — subject, exams, eligibility conditions, deadline, grade — so that the
// notification and the list tell the user what the competition / vacancy is without opening it.
// Without Claude, the deadline still comes from the page text (regular expressions).
import fs from 'node:fs';
import path from 'node:path';
import type { FindingKind, Settings } from '@shared/types';
import { WATCH_DETAILS_SCHEMA } from '@shared/schema';
import { runClaude } from '../claude';
import { resolveClaude } from '../env';
import { extractDeadline, extractReference, localIsoDate } from './dedup';
import { fill, isoDate, isUnavailableError, parseKind } from './triage';

export interface DetailsInput {
  id: string;
  site: string;
  title: string;
  company: string;
  text: string;            // posting page text
  event?: boolean;         // listed as a recruiting event (event site or triage)
}

export interface FindingDetails {
  id: string;
  is_posting: boolean;     // false: no posting, competition or event (institutional page, news, listing, removed posting)
  kind: FindingKind | '';
  deadline: string;        // ISO or '' (event: registration deadline)
  event_date: string;      // event: ISO date of the event, else ''
  event_format: string;    // event: présentiel / en ligne / hybride, venue
  grade: string;
  contract: string;
  organisation: string;
  reference: string;
  summary: string;
  conditions: string;
  fit: number | null;      // predicted score of the full evaluation, from the whole page; null when not estimated
  fit_note: string;
}

export const DETAILS_BATCH = 8;
export const DETAILS_TEXT_MAX = 9_000;
const DETAILS_MODEL = 'sonnet';
const DETAILS_BUDGET_USD = 0.8;

function template(): string {
  const candidates = [path.join(__dirname, 'prompts', 'watch-details.md'), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', 'watch-details.md'), path.join(__dirname, '..', 'prompts', 'watch-details.md')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('Modèle de prompt introuvable : watch-details.md');
}

/** What the page text alone gives (no Claude): deadline and reference. */
export function regexDetails(i: DetailsInput): FindingDetails {
  return { id: i.id, is_posting: true, kind: '', deadline: extractDeadline(i.text) ?? '', event_date: '', event_format: '', grade: '', contract: '', organisation: '', reference: extractReference(i.text), summary: '', conditions: '' };
}

export function postingsBlock(items: DetailsInput[]): string {
  return items.map((i) => `<posting id="${i.id}">\nSite : ${i.site}\nIntitulé : ${i.title}\nEmployeur : ${i.company || '—'}${i.event ? '\nType présumé : événement de recrutement' : ''}\n\n${i.text.slice(0, DETAILS_TEXT_MAX)}\n</posting>`).join('\n\n');
}

function clean(d: Partial<FindingDetails>, fallback: FindingDetails, event = false): FindingDetails {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  // for an event, a date found by the regular expressions is often the event itself (« jusqu'au 20.11 »): only Claude's registration deadline counts
  const isEvent = event || d.kind === 'evenement';
  const deadline = /^\d{4}-\d{2}-\d{2}$/.test(s(d.deadline)) ? s(d.deadline) : isEvent ? '' : fallback.deadline;
  return {
    id: fallback.id,
    is_posting: d.is_posting !== false,
    kind: parseKind(d.kind),
    deadline,
    event_date: isoDate(d.event_date),
    event_format: s(d.event_format).slice(0, 120),
    grade: s(d.grade),
    contract: s(d.contract),
    organisation: s(d.organisation),
    reference: s(d.reference) || fallback.reference,
    summary: s(d.summary).slice(0, 400),
    conditions: s(d.conditions).slice(0, 300),
  };
}

/** Details of each posting; `claude` is false when only the regular expressions answered. */
export async function detailsFor(settings: Settings, inputs: DetailsInput[], runDir: string, log: (line: string) => void): Promise<{ details: Map<string, FindingDetails>; claude: boolean; cost_usd: number }> {
  const details = new Map<string, FindingDetails>(inputs.map((i) => [i.id, i.event ? { ...regexDetails(i), deadline: '' } : regexDetails(i)]));
  const isEvent = new Map(inputs.map((i) => [i.id, !!i.event]));
  const out = { details, claude: false, cost_usd: 0 };
  if (!inputs.length) return out;
  const claudePath = resolveClaude(settings);
  if (!claudePath) return out;
  for (let start = 0; start < inputs.length; start += DETAILS_BATCH) {
    const batch = inputs.slice(start, start + DETAILS_BATCH);
    const prompt = fill(template(), { TODAY: localIsoDate(), POSTINGS: postingsBlock(batch) });
    try {
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, `details-prompt-${start / DETAILS_BATCH + 1}.md`), prompt, 'utf8');
    } catch {
      /* non-blocking */
    }
    try {
      const res = await runClaude<{ items: FindingDetails[] }>({
        claudePath,
        prompt,
        schema: WATCH_DETAILS_SCHEMA,
        model: DETAILS_MODEL,
        cwd: runDir,
        tools: [],
        allowedTools: [],
        authMode: settings.auth_mode,
        maxBudgetUsd: DETAILS_BUDGET_USD,
      });
      out.cost_usd += res.cost_usd ?? 0;
      out.claude = true;
      for (const d of res.output?.items ?? []) {
        const fb = details.get(d.id);
        if (fb) details.set(d.id, clean(d, fb, isEvent.get(d.id)));
      }
    } catch (e) {
      const msg = ((e as Error).message ?? String(e)).split('\n')[0];
      log(`Lecture des détails par Claude en échec (${msg}) : date limite tirée du texte seulement.`);
      if (isUnavailableError(msg)) break;
    }
  }
  return out;
}
