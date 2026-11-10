// Pure computations for the dashboard: everything is derived from the jobs and the watch findings in the store.
import type { Job, JobStatus, WatchState } from '@shared/types';

/** Pipeline depth of each status (refus / abandonne are outcomes, not stages). */
const RANK: Partial<Record<JobStatus, number>> = { nouveau: 0, evalue: 1, genere: 2, envoye: 3, entretien: 4, offre: 5 };
const SENT: JobStatus[] = ['envoye', 'entretien', 'offre'];
const INTERVIEW: JobStatus[] = ['entretien', 'offre'];

export const RELANCE_DAYS = 10; // an application without news after this many days is worth a follow-up

export interface JobFacts {
  job: Job;
  depth: number;             // deepest stage reached (0 = à évaluer … 5 = offre)
  score: number | null;      // latest overall score
  evaluatedAt: string | null;
  sentAt: string | null;
  sentInferred: boolean;     // the date comes from the last update, not from a recorded status change
  interviewAt: string | null;
  offerAt: string | null;
}

function history(job: Job) {
  return job.status_history?.length ? job.status_history : [{ status: job.status, at: job.updated_at || job.created_at, inferred: true }];
}

export function factsOf(job: Job): JobFacts {
  const h = history(job);
  const statuses = new Set<JobStatus>([...h.map((e) => e.status), job.status]);
  let depth = Math.max(0, ...[...statuses].map((s) => RANK[s] ?? 0));
  if (job.evaluations.length) depth = Math.max(depth, 1);
  if (job.generations.some((g) => g.result)) depth = Math.max(depth, 2);
  // A refusal is an answer to an application: it was sent even if « Envoyée » was never selected.
  if (statuses.has('refus')) depth = Math.max(depth, 3);

  const first = (wanted: JobStatus[]) => h.find((e) => wanted.includes(e.status)) ?? null;
  const sentEntry = first(SENT) ?? (statuses.has('refus') ? first(['refus']) : null);
  const interviewEntry = first(INTERVIEW);
  const offerEntry = first(['offre']);
  const firstEval = job.evaluations[job.evaluations.length - 1];

  return {
    job,
    depth,
    score: job.evaluations[0]?.derived.overall ?? null,
    evaluatedAt: firstEval?.created_at ?? null,
    sentAt: depth >= 3 ? sentEntry?.at ?? job.updated_at : null,
    sentInferred: depth >= 3 ? !sentEntry || !!sentEntry.inferred : false,
    interviewAt: depth >= 4 ? interviewEntry?.at ?? job.updated_at : null,
    offerAt: depth >= 5 ? offerEntry?.at ?? job.updated_at : null,
  };
}

export const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

export function mondayOf(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export interface WeekBucket {
  start: Date;
  evaluated: number;
  sent: number;
  interviews: number;
}

export function weekly(facts: JobFacts[], weeks: number): WeekBucket[] {
  const thisMonday = mondayOf(new Date());
  const buckets: WeekBucket[] = Array.from({ length: weeks }, (_, i) => {
    const start = new Date(thisMonday);
    start.setDate(start.getDate() - 7 * (weeks - 1 - i));
    return { start, evaluated: 0, sent: 0, interviews: 0 };
  });
  const put = (iso: string | null, key: 'evaluated' | 'sent' | 'interviews') => {
    if (!iso) return;
    const m = mondayOf(new Date(iso)).getTime();
    const b = buckets.find((x) => x.start.getTime() === m);
    if (b) b[key] += 1;
  };
  for (const f of facts) {
    put(f.evaluatedAt, 'evaluated');
    put(f.sentAt, 'sent');
    put(f.interviewAt, 'interviews');
  }
  return buckets;
}

export interface Dashboard {
  facts: JobFacts[];
  total: number;
  evaluated: number;
  ready: number;
  sent: number;
  interviews: number;
  offers: number;
  refused: number;
  waiting: JobFacts[];        // sent, no answer yet
  toFollowUp: JobFacts[];     // waiting for RELANCE_DAYS or more
  sentThisWeek: number;
  avgScore: number | null;
  avgScoreSent: number | null;
  avgDaysToInterview: number | null;
  watch: { seen: number; matched: number; auto: number };
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export function computeDashboard(jobs: Job[], watch: WatchState | undefined): Dashboard {
  const facts = jobs.map(factsOf);
  const sentF = facts.filter((f) => f.depth >= 3);
  const waiting = facts.filter((f) => f.job.status === 'envoye').sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''));
  const monday = mondayOf(new Date()).getTime();
  const delays = facts.filter((f) => f.sentAt && f.interviewAt && !f.sentInferred).map((f) => (new Date(f.interviewAt!).getTime() - new Date(f.sentAt!).getTime()) / 86_400_000);
  const findings = watch?.findings ?? [];
  return {
    facts,
    total: facts.length,
    evaluated: facts.filter((f) => f.depth >= 1).length,
    ready: facts.filter((f) => f.depth >= 2).length,
    sent: sentF.length,
    interviews: facts.filter((f) => f.depth >= 4).length,
    offers: facts.filter((f) => f.depth >= 5).length,
    refused: facts.filter((f) => f.job.status === 'refus').length,
    waiting,
    toFollowUp: waiting.filter((f) => f.sentAt && daysSince(f.sentAt) >= RELANCE_DAYS),
    sentThisWeek: sentF.filter((f) => f.sentAt && new Date(f.sentAt).getTime() >= monday).length,
    avgScore: avg(facts.map((f) => f.score).filter((s): s is number => s != null)),
    avgScoreSent: avg(sentF.map((f) => f.score).filter((s): s is number => s != null)),
    avgDaysToInterview: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null,
    watch: {
      seen: findings.length,
      matched: findings.filter((f) => f.decision === 'match').length,
      auto: findings.filter((f) => f.status === 'evaluated' || f.status === 'generated').length,
    },
  };
}

export const SCORE_BANDS = [
  { label: '< 45', min: 0, max: 44 },
  { label: '45–59', min: 45, max: 59 },
  { label: '60–69', min: 60, max: 69 },
  { label: '70–79', min: 70, max: 79 },
  { label: '80+', min: 80, max: 100 },
];
