// Mailbox watch: reads the recent messages of the connected Outlook mailboxes (inbox and junk folder, read-only), keeps the
// ones that may answer an application (local filter, see match.ts), has Claude classify them (one Sonnet call per batch,
// PDF attachments read), then moves the application's status forward when the reply is clear, or leaves it to confirm.
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, Notification, shell } from 'electron';
import type { Job, JobStatus, MailAccount, MailAttachment, MailFolder, MailKind, MailMatch, MailRunSummary, MailSettingsPatch, MailState } from '@shared/types';
import { JOB_STATUS_LABELS, MAIL_KIND_LABELS } from '@shared/types';
import { MAIL_TRIAGE_SCHEMA } from '@shared/schema';
import { runClaude } from '../claude';
import { pushMailReplies } from '../alert';
import { resolveClaude } from '../env';
import { extractWithPython } from '../profile';
import { getJob, getMail, getSettings, loadState, newId, runsDir, setMail, upsertJob } from '../store';
import { writeTrackingNote } from '../vault';
import { forgetAccount, accessToken, signIn } from './oauth';
import { listMessages, messageText, pdfAttachments, type GraphMessage, type PdfAttachment } from './graph';
import { appleMessageText, applePdfAttachments, listAppleAccounts, listAppleMessages } from './applemail';
import { checkCandidate, OPEN_STATUSES, statusChange } from './match';
import { localIsoDate } from '../watch/dedup';

const FOLDERS: MailFolder[] = ['inbox', 'junkemail'];
const FOLDER_LABEL: Record<MailFolder, string> = { inbox: 'boîte de réception', junkemail: 'courrier indésirable' };
const LOG_MAX = 100;
const SEEN_MAX = 4000;
const MATCHES_MAX = 500;
const OVERLAP_MS = 60 * 60 * 1000;      // re-read the last hour: late-indexed messages are not missed (seen_ids avoids repeats)
const BATCH = 12;
const BODY_MAX = 3500;
const PDF_TEXT_MAX = 6000;
const MODEL = 'sonnet';
const BUDGET_USD = 1;
const TICK_MS = 60 * 1000;
const FIRST_TICK_MS = 2 * 60 * 1000;
const NOTIFY_MAX = 3;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;

let running = false;
let currentWin: BrowserWindow | null = null;

// ---------------------------------------------------------------------------------------------- state helpers

function send(m: MailState): void {
  const w = currentWin;
  if (w && !w.isDestroyed()) w.webContents.send('mail', m);
}

function mutate(fn: (m: MailState) => void): MailState {
  const m = getMail();
  fn(m);
  const saved = setMail(m);
  send(saved);
  return saved;
}

function stamp(): string {
  return new Date().toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function addLog(line: string): void {
  mutate((m) => {
    m.log = [`${stamp()} · ${line}`, ...m.log].slice(0, LOG_MAX);
  });
}

function patchAccount(id: string, patch: Partial<MailAccount>): void {
  mutate((m) => {
    m.accounts = m.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a));
  });
}

function errMsg(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).split('\n')[0];
}

function notify(title: string, body: string): void {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  } catch {
    /* notifications are a convenience */
  }
}

function template(): string {
  const candidates = [path.join(__dirname, 'prompts', 'mail-triage.md'), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', 'mail-triage.md')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('Modèle de prompt introuvable : mail-triage.md');
}

function attachmentsDir(matchId: string): string {
  return path.join(app.getPath('userData'), 'mail', 'attachments', matchId);
}

function safeName(name: string): string {
  return name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'piece-jointe.pdf';
}

function refreshTrackingNote(): void {
  try {
    writeTrackingNote(getSettings(), loadState().jobs);
  } catch {
    /* non-blocking */
  }
}

/** Sets the job's status from a reply and records where the change came from. */
function setJobStatus(job: Job, status: JobStatus, matchId: string): void {
  if (job.status === status) return;
  const history = [...(job.status_history ?? [])];
  history.push({ status, at: new Date().toISOString(), source: 'mail', mail_id: matchId });
  job.status = status;
  job.status_history = history;
  upsertJob(job);
}

// ---------------------------------------------------------------------------------------------- sources

/** One way of reading an account: Microsoft Graph (token) or the macOS Mail app (Apple Events). */
interface Source {
  list(folder: MailFolder, since: string): Promise<GraphMessage[]>;
  text(id: string): Promise<string>;
  pdfs(id: string): Promise<PdfAttachment[]>;
}

async function sourceFor(mail: MailState, acc: MailAccount): Promise<Source> {
  if (acc.provider === 'apple_mail') {
    const name = acc.apple_account ?? acc.id.replace(/^applemail:/, '');
    return { list: (f, since) => listAppleMessages(name, f, since), text: (id) => appleMessageText(name, id), pdfs: (id) => applePdfAttachments(name, id) };
  }
  if (!mail.client_id.trim()) throw new Error('Connexion Microsoft non configurée (ID d’application absent).');
  const token = await accessToken(mail, acc.id);
  return { list: (f, since) => listMessages(token, f, since), text: (id) => messageText(token, id), pdfs: (id) => pdfAttachments(token, id) };
}

// ---------------------------------------------------------------------------------------------- prompt

interface Candidate {
  key: string;               // short id given to Claude (m1, m2…)
  account: MailAccount;
  folder: MailFolder;
  msg: GraphMessage;
  hints: string[];
  body: string;
  pdfs: Array<{ name: string; tmpPath: string; text: string }>;
}

interface Verdict {
  id: string;
  related: boolean;
  job_id: string;
  kind: MailKind;
  new_status: '' | 'envoye' | 'entretien' | 'offre' | 'refus';
  confidence: number;
  summary: string;
  interview_at: string;
  action_needed: string;
  company: string;
  title: string;
  reason: string;
}

function sentDate(j: Job): string {
  const e = [...(j.status_history ?? [])].reverse().find((h) => h.status === 'envoye' && !h.inferred);
  return e ? e.at.slice(0, 10) : '';
}

function applicationsBlock(jobs: Job[]): string {
  if (!jobs.length) return '(aucune candidature suivie dans l’application)';
  return jobs
    .map((j) => {
      const meta = j.evaluations[0]?.evaluation.meta;
      const parts = [
        `id: ${j.id}`,
        `entreprise: ${j.company || meta?.company || '?'}`,
        `poste: ${j.title || meta?.title || '?'}`,
        `statut: ${JOB_STATUS_LABELS[j.status]}`,
      ];
      const sent = sentDate(j);
      if (sent) parts.push(`envoyée le: ${sent}`);
      if (meta?.location) parts.push(`lieu: ${meta.location}`);
      if (j.source_url) parts.push(`annonce: ${j.source_url}`);
      return `- ${parts.join(' | ')}`;
    })
    .join('\n');
}

function mailsBlock(batch: Candidate[]): string {
  return batch
    .map((c) => {
      const L = [
        `<mail id="${c.key}" boite="${c.account.address}" dossier="${FOLDER_LABEL[c.folder]}" date="${c.msg.received_at}">`,
        `De : ${c.msg.from_name} <${c.msg.from_address}>`,
        `Objet : ${c.msg.subject}`,
      ];
      if (c.hints.length) L.push(`hints : ${c.hints.join(', ')}`);
      L.push('Corps :', c.body || c.msg.preview || '(vide)');
      for (const p of c.pdfs) L.push(`<attachment name="${p.name}">`, p.text || '(texte illisible : PDF scanné ou protégé)', '</attachment>');
      L.push('</mail>');
      return L.join('\n');
    })
    .join('\n\n');
}

// ---------------------------------------------------------------------------------------------- run

function emptySummary(): MailRunSummary {
  return { accounts: 0, scanned: 0, candidates: 0, related: 0, applied: 0, pending: 0, errors: [] };
}

/** Reads the body (and the PDFs) of a candidate message. Failures leave the preview, they never drop the message. */
async function enrich(c: Candidate, src: Source, mail: MailState, tmpDir: string): Promise<void> {
  try {
    c.body = (await src.text(c.msg.id)).slice(0, BODY_MAX);
  } catch {
    c.body = c.msg.preview;
  }
  if (!mail.read_pdf || !c.msg.has_attachments) return;
  try {
    const pdfs = await src.pdfs(c.msg.id);
    for (const [i, p] of pdfs.entries()) {
      const dir = path.join(tmpDir, c.key);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = path.join(dir, `${i + 1}-${safeName(p.name)}`);
      fs.writeFileSync(tmpPath, p.bytes);
      let text = '';
      try {
        text = (await extractWithPython(tmpPath)).trim().slice(0, PDF_TEXT_MAX);
      } catch {
        /* unreadable PDF: Claude is told so */
      }
      c.pdfs.push({ name: p.name, tmpPath, text });
    }
  } catch (e) {
    addLog(`Pièces jointes illisibles (« ${c.msg.subject.slice(0, 60)} ») : ${errMsg(e)}`);
  }
}

function keepAttachments(c: Candidate, matchId: string): MailAttachment[] {
  const out: MailAttachment[] = [];
  for (const p of c.pdfs) {
    let saved: string | null = null;
    try {
      const dir = attachmentsDir(matchId);
      fs.mkdirSync(dir, { recursive: true });
      saved = path.join(dir, safeName(p.name));
      // deux pièces jointes du même nom : la seconde ne remplace pas la première
      if (fs.existsSync(saved)) saved = path.join(dir, `${out.length + 1}-${safeName(p.name)}`);
      fs.copyFileSync(p.tmpPath, saved);
    } catch {
      saved = null;
    }
    out.push({ name: p.name, path: saved, text_chars: p.text.length });
  }
  return out;
}

/** Turns one verdict into a stored match, applying the status change when the reply is clear enough. */
function recordVerdict(c: Candidate, v: Verdict, mail: MailState, summary: MailRunSummary, notices: string[]): void {
  const matchId = newId();
  const jobs = loadState().jobs;
  const job = v.job_id ? jobs.find((j) => j.id === v.job_id) : undefined;
  const proposed: JobStatus | null = v.new_status ? v.new_status : null;
  const confidence = Math.max(0, Math.min(100, Math.round(Number(v.confidence) || 0)));
  const match: MailMatch = {
    id: matchId,
    account_id: c.account.id,
    account_address: c.account.address,
    message_id: c.msg.id,
    folder: c.folder,
    from_address: c.msg.from_address,
    from_name: c.msg.from_name,
    subject: c.msg.subject,
    received_at: c.msg.received_at,
    preview: (c.msg.preview || c.body).slice(0, 300),
    web_link: c.msg.web_link,
    attachments: keepAttachments(c, matchId),
    job_id: job?.id ?? null,
    company: v.company,
    title: v.title,
    kind: v.kind,
    confidence,
    summary: v.summary,
    interview_at: v.interview_at || null,
    action_needed: v.action_needed,
    proposed_status: proposed,
    previous_status: null,
    state: 'info',
    reason: v.reason,
    created_at: new Date().toISOString(),
    applied_at: null,
  };
  const where = c.folder === 'junkemail' ? ' (arrivée dans les indésirables)' : '';
  const label = `${job?.company || v.company || c.msg.from_name || 'Recruteur'}`;
  if (!job) {
    if (proposed) {
      match.state = 'pending';
      match.reason = `Candidature non identifiée : choisis-la. ${v.reason}`.trim();
    }
  } else {
    const change = statusChange(job.status, proposed);
    if (change === 'apply' && mail.auto_apply && confidence >= mail.min_confidence) {
      match.previous_status = job.status;
      setJobStatus(job, proposed!, matchId);
      match.state = 'applied';
      match.applied_at = new Date().toISOString();
      summary.applied++;
      notices.push(`${label} — ${MAIL_KIND_LABELS[v.kind]} : statut « ${JOB_STATUS_LABELS[proposed!]} »${where}`);
    } else if (change === 'apply') {
      match.state = 'pending';
      match.reason = `${mail.auto_apply ? `Confiance ${confidence} % (< ${mail.min_confidence} %)` : 'Mise à jour automatique désactivée'} : à confirmer. ${v.reason}`.trim();
    } else if (change === 'conflict') {
      match.state = 'pending';
      match.reason = `La candidature est close (« ${JOB_STATUS_LABELS[job.status]} ») mais la réponse indique « ${JOB_STATUS_LABELS[proposed!]} » : à confirmer. ${v.reason}`.trim();
    }
  }
  if (match.state === 'pending') summary.pending++;
  if (match.state === 'info' && c.folder === 'junkemail') notices.push(`${label} — ${MAIL_KIND_LABELS[v.kind]}${where}`);
  mutate((m) => {
    m.matches = [match, ...m.matches.filter((x) => x.message_id !== match.message_id)].slice(0, MATCHES_MAX);
  });
}

export async function runMail(win: BrowserWindow | null): Promise<MailRunSummary> {
  if (win) currentWin = win;
  if (running) throw new Error('Une vérification des e-mails est déjà en cours.');
  running = true;
  mutate((m) => {
    m.running = true;
  });
  const summary = emptySummary();
  const runDir = path.join(runsDir(), `${new Date().toISOString().replace(/[:.]/g, '-')}-mail`);
  const tmpDir = path.join(runDir, 'pdf');
  try {
    const mail = getMail();
    const accounts = mail.accounts.filter((a) => a.enabled);
    if (!accounts.length) throw new Error('Aucun compte Outlook actif.');
    const openJobs = loadState().jobs.filter((j) => OPEN_STATUSES.includes(j.status));
    const own = mail.accounts.map((a) => a.address.toLowerCase());
    const candidates: Candidate[] = [];
    const sources = new Map<string, Source>();
    const pendingSeen = new Map<string, { seen: string[]; watermarks: MailAccount['watermarks'] }>();

    for (const acc of accounts) {
      summary.accounts++;
      try {
        const src = await sourceFor(mail, acc);
        sources.set(acc.id, src);
        const seen = new Set(acc.seen_ids ?? []);
        const newlySeen: string[] = [];
        const watermarks: MailAccount['watermarks'] = { ...(acc.watermarks ?? {}) };
        // retenus seulement si tout le compte a été lu : sinon ils seraient classés maintenant puis relus au passage suivant
        const kept: Array<Omit<Candidate, 'key'>> = [];
        let count = 0;
        for (const folder of FOLDERS) {
          const wm = acc.watermarks?.[folder];
          const since = wm ? new Date(new Date(wm).getTime() - OVERLAP_MS) : new Date(Date.now() - Math.max(1, mail.lookback_days) * 86_400_000);
          const msgs = await src.list(folder, since.toISOString().replace(/\.\d{3}Z$/, 'Z'));
          count += msgs.length;
          let newest = wm ?? '';
          for (const msg of msgs) {
            if (msg.received_at > newest) newest = msg.received_at;
            if (seen.has(msg.id)) continue;
            const check = checkCandidate(msg, openJobs, own);
            if (check.keep) kept.push({ account: acc, folder, msg, hints: check.job_ids, body: '', pdfs: [] });
            else newlySeen.push(msg.id);
          }
          if (newest) watermarks[folder] = newest;
        }
        summary.scanned += count;
        for (const k of kept) candidates.push({ ...k, key: `m${candidates.length + 1}` });
        pendingSeen.set(acc.id, { seen: newlySeen, watermarks });
        patchAccount(acc.id, { last_checked_at: new Date().toISOString(), last_error: null, last_count: count });
      } catch (e) {
        const msg = errMsg(e);
        summary.errors.push(`${acc.address} : ${msg}`);
        patchAccount(acc.id, { last_checked_at: new Date().toISOString(), last_error: msg });
      }
    }
    summary.candidates = candidates.length;

    // Candidates whose batch fails are neither marked as seen nor passed by the watermark: they come back next run.
    const failed = new Set<string>();
    const done = new Set<string>();
    const notices: string[] = [];
    const phone: string[] = [];   // every recruiter reply, for the phone / watch push
    if (candidates.length) {
      const claudePath = resolveClaude(getSettings());
      if (!claudePath) throw new Error('CLI claude introuvable : indique son chemin dans les réglages.');
      for (const c of candidates) await enrich(c, sources.get(c.account.id)!, mail, tmpDir);
      const tpl = template();
      for (let start = 0; start < candidates.length; start += BATCH) {
        const batch = candidates.slice(start, start + BATCH);
        const prompt = tpl
          // fonctions de remplacement : un « $& » ou « $' » dans un mail ne doit pas être interprété par replace
          .replace('{{TODAY}}', () => localIsoDate())
          .replace('{{APPLICATIONS}}', () => applicationsBlock(openJobs))
          .replace('{{MAILS}}', () => mailsBlock(batch));
        try {
          fs.mkdirSync(runDir, { recursive: true });
          fs.writeFileSync(path.join(runDir, `prompt-${start / BATCH + 1}.md`), prompt, 'utf8');
          const res = await runClaude<{ items: Verdict[] }>({
            claudePath,
            prompt,
            schema: MAIL_TRIAGE_SCHEMA,
            model: MODEL,
            cwd: runDir,
            tools: [],
            allowedTools: [],
            authMode: getSettings().auth_mode,
            maxBudgetUsd: BUDGET_USD,
          });
          fs.writeFileSync(path.join(runDir, `result-${start / BATCH + 1}.json`), JSON.stringify(res.output, null, 2), 'utf8');
          const byKey = new Map((res.output?.items ?? []).map((v) => [v.id, v]));
          for (const c of batch) {
            const v = byKey.get(c.key);
            if (!v) {
              failed.add(c.key);
              continue;
            }
            done.add(c.key);
            if (!v.related) continue;
            summary.related++;
            recordVerdict(c, v, getMail(), summary, notices);
            phone.push(
              `${v.company || c.msg.from_name || 'Recruteur'} — ${MAIL_KIND_LABELS[v.kind]}` +
                (v.summary ? ` : ${v.summary.slice(0, 140)}` : '') +
                (c.folder === 'junkemail' ? ' (dans les indésirables)' : ''),
            );
          }
        } catch (e) {
          for (const c of batch) failed.add(c.key);
          summary.errors.push(`Classement des e-mails : ${errMsg(e)}`);
        }
      }
    }

    // Persist what was read: seen ids and watermarks (held back to the oldest failed candidate of each folder).
    mutate((m) => {
      m.accounts = m.accounts.map((a) => {
        const p = pendingSeen.get(a.id);
        if (!p) return a;
        const watermarks = { ...p.watermarks };
        for (const c of candidates) {
          if (c.account.id !== a.id || !failed.has(c.key)) continue;
          const at = new Date(c.msg.received_at).getTime();
          if (Number.isNaN(at)) continue; // message sans date : toISOString lèverait une erreur et tout le passage serait perdu
          const before = new Date(at - 1000).toISOString();
          const cur = watermarks[c.folder];
          if (!cur || before < cur) watermarks[c.folder] = before;
        }
        const seenNow = [...p.seen, ...candidates.filter((c) => c.account.id === a.id && done.has(c.key)).map((c) => c.msg.id)];
        return { ...a, watermarks, seen_ids: [...(a.seen_ids ?? []), ...seenNow].slice(-SEEN_MAX) };
      });
      m.last_run_at = new Date().toISOString();
    });

    if (summary.applied) refreshTrackingNote();
    if (notices.length) {
      const body = notices.slice(0, NOTIFY_MAX).join('\n') + (notices.length > NOTIFY_MAX ? `\n… et ${notices.length - NOTIFY_MAX} autre(s)` : '');
      notify(summary.applied ? 'ApplyDesk — statut mis à jour' : 'ApplyDesk — réponse reçue', body);
    }
    await pushMailReplies(getSettings(), phone, addLog);
    if (summary.pending) notify('ApplyDesk — réponse à confirmer', `${summary.pending} réponse(s) de recruteur à confirmer dans l’onglet Courrier.`);
    addLog(
      `${summary.accounts} boîte(s), ${summary.scanned} message(s) lus, ${summary.candidates} retenu(s) par le filtre, ${summary.related} réponse(s) de recruteur, ` +
        `${summary.applied} statut(s) mis à jour, ${summary.pending} à confirmer${summary.errors.length ? `, ${summary.errors.length} erreur(s)` : ''}.`,
    );
    for (const e of summary.errors) addLog(`Erreur : ${e}`);
    return summary;
  } catch (e) {
    addLog(`Vérification impossible : ${errMsg(e)}`);
    throw e;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* temporary copies only */
    }
    running = false;
    mutate((m) => {
      m.running = false;
    });
  }
}

// ---------------------------------------------------------------------------------------------- user actions

function patchMatch(id: string, fn: (m: MailMatch) => MailMatch): MailState {
  return mutate((s) => {
    s.matches = s.matches.map((m) => (m.id === id ? fn(m) : m));
  });
}

function findMatch(id: string): MailMatch {
  const m = getMail().matches.find((x) => x.id === id);
  if (!m) throw new Error('Réponse introuvable.');
  return m;
}

/** The user confirms a reply: links it to `jobId` and sets `status` (his choice wins over the rules). */
function applyByHand(matchId: string, jobId: string, status: JobStatus): MailState {
  const match = findMatch(matchId);
  const job = getJob(jobId);
  const previous = job.status;
  setJobStatus(job, status, matchId);
  refreshTrackingNote();
  return patchMatch(matchId, (m) => ({ ...m, job_id: jobId, proposed_status: status, previous_status: previous, state: 'applied', applied_at: new Date().toISOString(), reason: match.state === 'applied' ? m.reason : 'Confirmé à la main.' }));
}

/** Puts back the status a reply changed (only when nothing else changed it since). */
function undo(matchId: string): MailState {
  const match = findMatch(matchId);
  if (match.state !== 'applied' || !match.job_id || !match.previous_status) throw new Error('Rien à annuler pour cette réponse.');
  const job = getJob(match.job_id);
  if (job.status !== match.proposed_status) throw new Error(`Le statut a changé depuis (« ${JOB_STATUS_LABELS[job.status]} ») : modifie-le dans l’annonce.`);
  const history = [...(job.status_history ?? [])];
  history.push({ status: match.previous_status, at: new Date().toISOString() });
  job.status = match.previous_status;
  job.status_history = history;
  upsertJob(job);
  refreshTrackingNote();
  return patchMatch(matchId, (m) => ({ ...m, state: 'pending', applied_at: null, reason: `Mise à jour annulée à la main (statut remis à « ${JOB_STATUS_LABELS[m.previous_status!]} »).` }));
}

async function connect(): Promise<MailAccount> {
  const mail = getMail();
  const who = await signIn(mail);
  const existing = mail.accounts.find((a) => a.id === who.id);
  const account: MailAccount = existing
    ? { ...existing, address: who.address || existing.address, name: who.name, enabled: true, last_error: null, connected_at: new Date().toISOString() }
    : { id: who.id, address: who.address, name: who.name, enabled: true, connected_at: new Date().toISOString(), last_checked_at: null, last_error: null, last_count: 0, watermarks: {}, seen_ids: [] };
  mutate((m) => {
    m.accounts = existing ? m.accounts.map((a) => (a.id === who.id ? account : a)) : [...m.accounts, account];
  });
  addLog(`Compte connecté : ${account.address}`);
  return account;
}

// ---------------------------------------------------------------------------------------------- IPC + scheduler

function dueNow(m: MailState, launchedAt: number): boolean {
  if (!m.enabled || !m.accounts.some((a) => a.enabled && (a.provider === 'apple_mail' || !!m.client_id))) return false;
  if (!m.last_run_at) return false; // the first check is launched by hand (it may read several weeks of mail)
  if (Date.now() - launchedAt < FIRST_TICK_MS) return false;
  return Date.now() - new Date(m.last_run_at).getTime() >= Math.max(5, m.interval_minutes) * 60 * 1000;
}

export function startMailWatch(getWin: () => BrowserWindow | null): void {
  const win = () => {
    const w = getWin();
    if (w) currentWin = w;
    return w;
  };
  ipcMain.handle('mail:settings', (_e, patch: MailSettingsPatch) =>
    mutate((m) => {
      const clean: MailSettingsPatch = { ...patch };
      if (typeof clean.client_id === 'string') clean.client_id = clean.client_id.trim();
      if (clean.interval_minutes !== undefined) clean.interval_minutes = Math.max(5, Math.round(clean.interval_minutes));
      if (clean.lookback_days !== undefined) clean.lookback_days = Math.max(1, Math.min(365, Math.round(clean.lookback_days)));
      if (clean.min_confidence !== undefined) clean.min_confidence = Math.max(50, Math.min(100, Math.round(clean.min_confidence)));
      Object.assign(m, clean);
    }),
  );
  ipcMain.handle('mail:connect', () => {
    win();
    return connect();
  });
  ipcMain.handle('mail:apple-accounts', () => listAppleAccounts());
  ipcMain.handle('mail:apple-add', async (_e, name: string) => {
    const accs = await listAppleAccounts();
    const a = accs.find((x) => x.name === name);
    if (!a) throw new Error(`Compte « ${name} » introuvable dans Mail.`);
    const id = `applemail:${name}`;
    const state = mutate((m) => {
      if (m.accounts.some((x) => x.id === id)) return;
      m.accounts.push({ id, provider: 'apple_mail', apple_account: name, address: (a.addresses[0] ?? name).toLowerCase(), name, enabled: true, connected_at: new Date().toISOString(), last_checked_at: null, last_error: null, last_count: 0, watermarks: {}, seen_ids: [] });
    });
    addLog(`Compte ajouté depuis l’app Mail : ${a.addresses[0] ?? name}`);
    return state;
  });
  ipcMain.handle('mail:disconnect', (_e, accountId: string) => {
    if (!accountId.startsWith('applemail:')) forgetAccount(accountId);
    return mutate((m) => {
      m.accounts = m.accounts.filter((a) => a.id !== accountId);
    });
  });
  ipcMain.handle('mail:toggle', (_e, accountId: string, enabled: boolean) =>
    mutate((m) => {
      m.accounts = m.accounts.map((a) => (a.id === accountId ? { ...a, enabled } : a));
    }),
  );
  ipcMain.handle('mail:run', () => runMail(win()));
  ipcMain.handle('mail:apply', (_e, matchId: string, jobId: string, status: JobStatus) => applyByHand(matchId, jobId, status));
  ipcMain.handle('mail:dismiss', (_e, matchId: string) => patchMatch(matchId, (m) => ({ ...m, state: 'dismissed' })));
  ipcMain.handle('mail:undo', (_e, matchId: string) => undo(matchId));
  ipcMain.handle('mail:open', async (_e, matchId: string) => {
    const m = findMatch(matchId);
    if (m.web_link) await shell.openExternal(m.web_link);
  });

  const launchedAt = Date.now();
  let lastFailureAt = 0;
  const tick = async () => {
    try {
      if (running || !dueNow(getMail(), launchedAt)) return;
      // après un échec (last_run_at inchangé), pas de nouvel essai à chaque minute
      if (Date.now() - lastFailureAt < FAILURE_BACKOFF_MS) return;
      await runMail(win());
    } catch {
      lastFailureAt = Date.now();
      /* already in the log */
    }
  };
  setInterval(() => void tick(), TICK_MS);
}

