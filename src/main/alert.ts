// Phone alert when an evaluation recommends applying: macOS notifications never reach an iPhone or a watch,
// so the alert goes out by e-mail (Mail app, to the candidate's own address) or by ntfy (push app on the phone).
import { Notification } from 'electron';
import type { EvaluationRun, Job, Settings } from '../shared/types';
import { sendWithAppleMail } from './express/send';

const TAG = '[ApplyDesk]';   // mails carrying this tag are never read back by the mailbox watch or « CV express »

export function alertQualifies(s: Settings, run: EvaluationRun): boolean {
  const reco = run.evaluation.pitch?.recommendation;
  const recoOk = s.alert_score_only || reco === 'postuler' || (s.alert_conditional && reco === 'postuler_sous_conditions');
  return recoOk && run.derived.overall >= (s.alert_min_score || 0);
}

function message(job: Job, run: EvaluationRun): { title: string; body: string; url: string } {
  const ev = run.evaluation;
  const title = `${run.derived.overall} % · ${job.title || ev.meta.title}${job.company ? ` · ${job.company}` : ''}`;
  const RECO: Record<string, string> = { postuler: 'Postuler', postuler_sous_conditions: 'Postuler sous conditions' };
  const reco = RECO[ev.pitch?.recommendation ?? ''] ?? 'Avis : ne pas postuler';
  const lines = [
    `${reco} — ${ev.pitch?.recommendation_reason ?? ''}`,
    ev.score.verdict_line,
    `Chance d’entretien ~${Math.round(ev.score.interview_chance)} %`,
  ];
  if (job.source_url) lines.push(job.source_url);
  return { title, body: lines.filter(Boolean).join('\n'), url: job.source_url };
}

async function sendNtfy(s: Settings, title: string, body: string, url: string): Promise<void> {
  const topic = s.alert_ntfy_topic.trim();
  if (!topic) throw new Error('Sujet ntfy vide : choisis un nom de sujet difficile à deviner et abonne-toi dans l’app ntfy.');
  const server = (s.alert_ntfy_server.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
  const res = await fetch(server, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, title, message: body, priority: 4, tags: ['briefcase'], ...(url ? { click: url } : {}) }),
  });
  if (!res.ok) throw new Error(`ntfy a répondu ${res.status} ${(await res.text()).slice(0, 160)}`);
}

async function deliver(s: Settings, title: string, body: string, url: string): Promise<void> {
  if (s.alert_channel === 'ntfy') return sendNtfy(s, title, body, url);
  const to = s.alert_mail_to.trim();
  if (!to) throw new Error('Adresse e-mail vide : indique l’adresse dont l’iPhone affiche les notifications.');
  await sendWithAppleMail({ from: to, to, subject: `${TAG} Offre compatible : ${title}`, body, attachments: [] });
}

/** Called after each evaluation. Sends at most one alert per job (the first evaluation that qualifies). Never throws. */
export async function maybeAlert(s: Settings, job: Job, log: (line: string) => void): Promise<void> {
  if (!s.alert_enabled) return;
  const [run, ...older] = job.evaluations;
  if (!run || !alertQualifies(s, run) || older.some((r) => alertQualifies(s, r))) return;
  try {
    const { title, body, url } = message(job, run);
    await deliver(s, title, body, url);
    log(`Alerte envoyée sur le téléphone (${s.alert_channel === 'ntfy' ? 'ntfy' : 'e-mail'}).`);
  } catch (e) {
    log(`Alerte téléphone non envoyée : ${(e as Error).message}`);
    try {
      if (Notification.isSupported()) new Notification({ title: 'ApplyDesk : alerte non envoyée', body: (e as Error).message }).show();
    } catch {
      /* la notification est un confort */
    }
  }
}

/** Recruiter replies found by the mailbox watch, pushed through ntfy (never by e-mail: a mail about a mail would be noise). Never throws. */
export async function pushMailReplies(s: Settings, lines: string[], log: (line: string) => void): Promise<void> {
  if (!lines.length || !s.alert_enabled || !s.alert_mail_replies || s.alert_channel !== 'ntfy') return;
  const title = lines.length === 1 ? 'Réponse à une candidature' : `${lines.length} réponses à des candidatures`;
  const body = lines.slice(0, 6).join('\n') + (lines.length > 6 ? `\n… et ${lines.length - 6} autre(s)` : '');
  try {
    await sendNtfy(s, title, body, '');
  } catch (e) {
    log(`Alerte téléphone non envoyée : ${(e as Error).message}`);
  }
}

export async function sendTestAlert(s: Settings): Promise<void> {
  await deliver(s, 'Test ApplyDesk', 'Les offres à postuler arriveront ainsi sur ton téléphone et ta montre.', '');
}
