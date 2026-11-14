// « CV express »: during a recruiting event the candidate mails himself a memo (recruiter's address, role, optionally the
// company, event, language). While the Mac is awake, ApplyDesk spots the memo in the mailboxes read through the Mail app,
// works out the company (from the recruiter's domain when it is not given), generates a CV for that role with the
// candidature-ats skill, sends it to the recruiter from the same mailbox, drops a copy in iCloud Drive and replies to the
// candidate with what was done. Without a recruiter address the CV only goes to iCloud Drive (and the reply).
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, ipcMain, Notification, powerSaveBlocker } from 'electron';
import type { ExpressRequest, ExpressSettingsPatch, ExpressState, GenerationRun, Job, MailState } from '@shared/types';
import { EXPRESS_BRIEF_SCHEMA } from '@shared/schema';
import { runClaude } from '../claude';
import { resolveClaude } from '../env';
import { composeProfile } from '../profile';
import { generateDocuments } from '../pipelines';
import { getExpress, getJob, getMail, getSettings, newId, runsDir, setExpress, upsertJob } from '../store';
import { appleMessageText, listAppleAccounts, listAppleMessages } from '../mail/applemail';
import { sendWithAppleMail } from './send';
import { localIsoDate } from '../watch/dedup';

const TICK_MS = 30 * 1000;
const OVERLAP_MS = 20 * 60 * 1000;
const FIRST_LOOKBACK_MS = 30 * 60 * 1000;
const SEEN_MAX = 2000;
const LOG_MAX = 100;
const REQUESTS_MAX = 200;
const PROFILE_MAX = 30_000;
const RAW_MAX = 4000;
/** Subject tag of the mails ApplyDesk sends itself (confirmations): never read back as a request. */
const TAG = '[ApplyDesk]';
const PUBLIC_DOMAINS = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|orange|wanadoo|free|sfr|laposte|neuf|bbox|proton|protonmail|pm|tutanota|yandex|mail|zoho)\./i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

let running = false;
let currentWin: BrowserWindow | null = null;
let blocker: number | null = null;
const queue: string[] = [];
let working = false;

// ---------------------------------------------------------------------------------------------- state helpers

function send(x: ExpressState): void {
  const w = currentWin;
  if (w && !w.isDestroyed()) w.webContents.send('express', x);
}

function mutate(fn: (x: ExpressState) => void): ExpressState {
  const x = getExpress();
  fn(x);
  const saved = setExpress(x);
  send(saved);
  return saved;
}

function stamp(): string {
  return new Date().toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function addLog(line: string): void {
  mutate((x) => {
    x.log = [`${stamp()} · ${line}`, ...x.log].slice(0, LOG_MAX);
  });
}

function patchRequest(id: string, patch: Partial<ExpressRequest>): ExpressRequest {
  let out: ExpressRequest | null = null;
  mutate((x) => {
    x.requests = x.requests.map((r) => (r.id === id ? (out = { ...r, ...patch }) : r));
  });
  if (!out) throw new Error('Demande introuvable.');
  return out;
}

function findRequest(id: string): ExpressRequest {
  const r = getExpress().requests.find((q) => q.id === id);
  if (!r) throw new Error('Demande introuvable.');
  return r;
}

function errMsg(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).split('\n')[0];
}

function notify(title: string, body: string): void {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  } catch {
    /* convenience only */
  }
}

function template(): string {
  const candidates = [path.join(__dirname, 'prompts', 'express-brief.md'), path.join(__dirname, '..', '..', 'src', 'main', 'prompts', 'express-brief.md')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('Modèle de prompt introuvable : express-brief.md');
}

function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => (k in vars ? vars[k] : `{{${k}}}`));
}

function keepAwake(on: boolean): void {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!on && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}

// ---------------------------------------------------------------------------------------------- memo parsing

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export interface Memo {
  recruiter_email: string;
  recruiter_name: string;
  title: string;
  company: string;
  event: string;
  lang: 'fr' | 'en' | null;
  notes: string;
}

/** Reads the « Label : value » lines of a memo; other lines are kept as notes. */
export function parseMemo(body: string, own: string[]): Memo {
  const memo: Memo = { recruiter_email: '', recruiter_name: '', title: '', company: '', event: '', lang: null, notes: '' };
  const notes: string[] = [];
  const ownSet = new Set(own.map((a) => a.toLowerCase()));
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(--|envoy[eé] de|sent from|le .* a [eé]crit|on .* wrote)/i.test(line)) break; // signature or quoted mail
    const m = /^([^:]{2,40}?)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      notes.push(line);
      continue;
    }
    const label = norm(m[1]);
    const value = m[2].trim();
    const emailIn = (value.match(EMAIL_RE) ?? []).find((e) => !ownSet.has(e.toLowerCase())) ?? '';
    if (/(mail|courriel|adresse)/.test(label)) memo.recruiter_email = memo.recruiter_email || emailIn.toLowerCase();
    else if (/(poste|role|job|fonction|intitule)/.test(label)) memo.title = memo.title || value;
    else if (/(entreprise|societe|company|cabinet|employeur|organisation)/.test(label)) memo.company = memo.company || value;
    else if (/(evenement|event|salon|forum)/.test(label)) memo.event = memo.event || value;
    else if (/(langue|language|lang)/.test(label)) memo.lang = /^(en|ang|eng)/i.test(norm(value)) ? 'en' : /^fr/i.test(norm(value)) ? 'fr' : memo.lang;
    else if (/(recruteur|contact|nom|interlocut|name)/.test(label)) {
      if (emailIn) memo.recruiter_email = memo.recruiter_email || emailIn.toLowerCase();
      const name = value.replace(EMAIL_RE, '').replace(/[<>()]/g, '').trim();
      if (name) memo.recruiter_name = memo.recruiter_name || name;
    } else notes.push(line);
  }
  if (!memo.recruiter_email) {
    const any = (body.match(EMAIL_RE) ?? []).find((e) => !ownSet.has(e.toLowerCase()));
    if (any) memo.recruiter_email = any.toLowerCase();
  }
  memo.notes = notes.join('\n');
  return memo;
}

/** A request is a mail from one of the candidate's own addresses, with a « Poste : » / « Type de poste : » line or « CV express » in the subject. */
export function isRequest(subject: string, body: string): boolean {
  if (subject.includes(TAG)) return false;
  return /^\s*(type de poste|poste|job|role|position)\s*:/im.test(body) || /cv\s*express|^\s*cv\b/i.test(subject);
}

// ---------------------------------------------------------------------------------------------- check the mailboxes

function ownAddresses(mail: MailState, extra: string[] = []): string[] {
  return [...new Set([...mail.accounts.map((a) => a.address.toLowerCase()), ...extra.map((a) => a.toLowerCase())])].filter(Boolean);
}

async function check(): Promise<ExpressState> {
  if (running) return getExpress();
  running = true;
  mutate((x) => {
    x.running = true;
  });
  try {
    const x = getExpress();
    const mail = getMail();
    const accounts = mail.accounts.filter((a) => a.provider === 'apple_mail');
    if (!accounts.length) throw new Error('Aucune boîte de l’app Mail n’est reliée : ajoute-la dans « Boîtes mail surveillées » ci-dessous.');
    // Mail account addresses (aliases included) count as the candidate's own addresses
    let aliases: string[] = [];
    try {
      aliases = (await listAppleAccounts()).flatMap((a) => a.addresses);
    } catch {
      /* the watched addresses are enough */
    }
    const own = ownAddresses(mail, aliases);
    const trusted = new Set((x.trigger_senders.length ? x.trigger_senders : own).map((a) => a.toLowerCase()));
    const floor = new Date(x.enabled_at ?? new Date().toISOString()).getTime();
    const from = Math.max(floor, x.last_check_at ? new Date(x.last_check_at).getTime() - OVERLAP_MS : Date.now() - FIRST_LOOKBACK_MS);
    const since = new Date(from).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const seen = new Set(x.seen_ids);
    const newSeen: string[] = [];
    const found: ExpressRequest[] = [];
    const startedAt = new Date().toISOString();
    for (const acc of accounts) {
      const name = acc.apple_account ?? acc.id.replace(/^applemail:/, '');
      const msgs = await listAppleMessages(name, 'inbox', since);
      for (const msg of msgs) {
        const id = `${acc.id}|${msg.id}`;
        if (seen.has(id) || newSeen.includes(id)) continue;
        // message sans date lisible : jamais traité (on ne peut pas garantir qu'il est postérieur à l'activation)
        if (!(new Date(msg.received_at).getTime() >= floor)) continue;
        if (!trusted.has(msg.from_address) || msg.subject.includes(TAG)) {
          newSeen.push(id);
          continue;
        }
        const body = await appleMessageText(name, msg.id);
        newSeen.push(id);
        if (!isRequest(msg.subject, body)) continue;
        // the same memo sent to two watched mailboxes arrives twice: handled once
        // `raw` est tronqué à RAW_MAX : la comparaison se fait sur la même forme (sinon un long mémo partirait deux fois)
        const raw = body.trim().slice(0, RAW_MAX);
        if (found.some((f) => f.raw === raw) || x.requests.some((r) => r.raw === raw && Math.abs(new Date(r.received_at).getTime() - new Date(msg.received_at).getTime()) < 10 * 60 * 1000)) continue;
        const memo = parseMemo(body, own);
        found.push({
          id: newId(),
          received_at: msg.received_at,
          account_address: acc.address,
          from_address: msg.from_address,
          subject: msg.subject,
          raw,
          recruiter_email: memo.recruiter_email,
          recruiter_name: memo.recruiter_name,
          company: memo.company,
          company_basis: memo.company ? 'indiquée dans le mémo' : '',
          title: memo.title,
          event: memo.event,
          lang: memo.lang,
          job_id: null,
          state: 'en_attente',
          step: 'Mémo reçu, en file d’attente',
          sent_at: null,
          icloud_dir: null,
          cost_usd: null,
          error: null,
        });
      }
    }
    const state = mutate((s) => {
      s.seen_ids = [...newSeen, ...s.seen_ids].slice(0, SEEN_MAX);
      s.last_check_at = startedAt;
      s.requests = [...found, ...s.requests].slice(0, REQUESTS_MAX);
    });
    for (const r of found) {
      addLog(`Mémo reçu : ${r.title || 'poste ?'}${r.company ? ` · ${r.company}` : ''}${r.recruiter_email ? ` → ${r.recruiter_email}` : ' (sans adresse : iCloud)'}`);
      enqueue(r.id);
    }
    return state;
  } catch (e) {
    addLog(`Vérification impossible : ${errMsg(e)}`);
    throw e;
  } finally {
    running = false;
    mutate((s) => {
      s.running = false;
    });
  }
}

// ---------------------------------------------------------------------------------------------- processing

function enqueue(id: string): void {
  if (!queue.includes(id)) queue.push(id);
  void drain();
}

async function drain(): Promise<void> {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      try {
        await processRequest(id);
      } catch (e) {
        const msg = errMsg(e);
        try {
          const r = patchRequest(id, { state: 'erreur', error: msg, step: 'Échec' });
          addLog(`Échec pour ${r.company || r.title || 'un mémo'} : ${msg}`);
          notify('CV express : échec', msg);
          await confirm(r, `Le CV n’a pas pu être préparé : ${msg}\n\nTu peux relancer la demande depuis ApplyDesk (Courrier des recruteurs → CV express).`, []).catch(() => undefined);
        } catch {
          /* demande retirée entre-temps : les suivantes de la file sont quand même traitées */
        }
      }
    }
  } finally {
    working = false;
  }
}

/** Jour local : le plafond du jour repart à minuit, heure locale. */
function today(): string {
  return localIsoDate();
}

async function brief(r: ExpressRequest, runDir: string): Promise<{ company: string; company_basis: string; title: string; lang: 'fr' | 'en'; event: string; recruiter_name: string; posting: string; brand: string | null; cost: number | null }> {
  const settings = getSettings();
  const x = getExpress();
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Le CLI claude est introuvable. Indique son chemin dans les réglages.');
  const domain = r.recruiter_email.split('@')[1] ?? '';
  const profile = composeProfile(settings).text.slice(0, PROFILE_MAX);
  const prompt = fill(template(), {
    TODAY: today(),
    SUBJECT: r.subject,
    MEMO: r.raw,
    RECRUITER_EMAIL: r.recruiter_email || '(aucune)',
    DOMAIN: domain || '(aucun)',
    DOMAIN_KIND: !domain ? 'aucun' : PUBLIC_DOMAINS.test(domain) ? 'messagerie grand public, ne désigne pas l’employeur' : 'domaine d’entreprise probable',
    TITLE: r.title || '(non précisé)',
    COMPANY: r.company || '(non précisée)',
    EVENT: r.event || '(non précisé)',
    LANG: r.lang ?? '(aucune ligne « Langue : »)',
    DEFAULT_LANG: x.lang,
    PROFILE: profile || '(profil indisponible)',
  });
  fs.writeFileSync(path.join(runDir, 'brief-prompt.md'), prompt, 'utf8');
  const res = await runClaude<{ company: string; company_basis: string; company_confidence: number; title: string; lang: 'fr' | 'en'; event: string; recruiter_name: string; posting: string; brand_color_hex: string | null; brand_color_note: string }>({
    claudePath,
    prompt,
    schema: EXPRESS_BRIEF_SCHEMA,
    model: 'sonnet',
    cwd: runDir,
    tools: ['WebSearch'],
    allowedTools: ['WebSearch'],
    authMode: settings.auth_mode,
    maxBudgetUsd: 1,
  });
  fs.writeFileSync(path.join(runDir, 'brief.json'), JSON.stringify(res.output, null, 2), 'utf8');
  const o = res.output;
  return {
    company: r.company || (o.company_confidence >= 60 ? o.company.trim() : ''),
    company_basis: r.company ? 'indiquée dans le mémo' : o.company_confidence >= 60 ? o.company_basis : '',
    title: o.title.trim() || r.title,
    lang: r.lang ?? o.lang,
    event: r.event || o.event,
    recruiter_name: r.recruiter_name || o.recruiter_name,
    posting: o.posting.trim(),
    // the brand colour only when the company itself is retained (not a guess from a webmail domain)
    brand: (r.company || o.company_confidence >= 60) && o.brand_color_hex && /^#?[0-9a-f]{6}$/i.test(o.brand_color_hex.trim()) ? `#${o.brand_color_hex.trim().replace(/^#/, '')}` : null,
    cost: res.cost_usd,
  };
}

function expressInstructions(r: ExpressRequest, willSend: boolean): string {
  const lines = [
    'MODE CV EXPRESS : il n’y a pas d’annonce. Le candidat a rencontré ce recruteur lors d’un événement de recrutement et lui a promis son CV.',
    'Le champ `posting` est une fiche reconstituée (poste visé, entreprise, missions habituelles) : ne jamais citer une exigence ou une mission comme si elle venait d’une annonce, ne jamais écrire « suite à votre annonce ».',
    'CV ciblé sur le poste visé dans cette entreprise ; lettre courte qui rappelle la rencontre plutôt qu’une annonce.',
    `Mail d’accompagnement de 60 à 110 mots : rappeler la rencontre${r.event ? ` (${r.event})` : ''}${r.recruiter_name ? `, s’adresser à ${r.recruiter_name}` : ''}, ${getExpress().attach_letter ? 'dire que le CV et une lettre de motivation sont joints' : 'dire que le CV est joint ; seul le CV est joint, ne pas mentionner de lettre de motivation'}, proposer un échange. Objet court et explicite.`,
  ];
  if (willSend)
    lines.push('Ce dossier part automatiquement chez le recruteur, sans relecture : aucun crochet, aucune formule à compléter, aucun élément incertain, aucun mot-clé non étayé par la fiche. Dans le doute, l’omettre.');
  return lines.join('\n');
}

function pdfOf(run: GenerationRun | undefined, kind: 'cv' | 'letter'): string | null {
  const f = run?.result?.files.find((x) => x.kind === kind && x.format === 'pdf');
  const p = f?.path_session || f?.path_vault || null;
  return p && fs.existsSync(p) ? p : null;
}

/** Placeholders a model may leave in a text that is about to be sent unread. */
function placeholders(text: string): string[] {
  const hits = text.match(/\[[^\]\n]{1,60}\]|\{\{[^}]*\}\}|X{3,}|<[A-ZÉ][^>\n]{1,40}>|(?:^|\s)(?:TODO|À COMPLÉTER|A COMPLETER)\b/g) ?? [];
  return [...new Set(hits.map((h) => h.trim()))];
}

function copyToICloud(r: ExpressRequest, folder: string, files: string[], email?: { subject: string; body: string }): string {
  const root = getExpress().icloud_dir.trim();
  if (!root) throw new Error('dossier iCloud Drive non renseigné');
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.copyFileSync(f, path.join(dir, path.basename(f)));
  if (email) fs.writeFileSync(path.join(dir, 'Mail.txt'), `À : ${r.recruiter_email || '(aucune adresse)'}\nObjet : ${email.subject}\n\n${email.body}\n`, 'utf8');
  return dir;
}

async function confirm(r: ExpressRequest, text: string, attachments: string[]): Promise<void> {
  if (!getExpress().confirm_to_self || !r.from_address) return;
  const what = [r.title, r.company].filter(Boolean).join(' · ') || 'ta demande';
  await sendWithAppleMail({ from: getExpress().send_from || r.account_address, to: r.from_address, subject: `${TAG} CV express : ${what}`, body: text, attachments });
}

async function processRequest(id: string): Promise<void> {
  let r = findRequest(id);
  const x = getExpress();
  if (x.today.date === today() && x.today.count >= x.max_per_day) {
    patchRequest(id, { state: 'erreur', error: `Plafond du jour atteint (${x.max_per_day} CV express) : relance-la demain ou relève le plafond.`, step: 'Plafond atteint' });
    return;
  }
  mutate((s) => {
    s.today = s.today.date === today() ? { date: s.today.date, count: s.today.count + 1 } : { date: today(), count: 1 };
  });
  const runDir = path.join(runsDir(), `express-${id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });

  // 1. who the recruiter works for, what the role is
  r = patchRequest(id, { state: 'en_cours', error: null, step: r.company ? 'Préparation de la fiche du poste…' : 'Recherche de l’entreprise à partir de l’adresse du recruteur…' });
  const b = await brief(r, runDir);
  r = patchRequest(id, { company: b.company, company_basis: b.company_basis, title: b.title, lang: b.lang, event: b.event, recruiter_name: b.recruiter_name, cost_usd: b.cost, step: 'Génération du CV…' });
  addLog(`${b.company || 'Entreprise non identifiée'}${b.company_basis ? ` (${b.company_basis})` : ''} · ${b.title} · ${b.lang.toUpperCase()}${b.brand ? ` · couleur ${b.brand}` : ' · couleurs par défaut'}`);

  // 2. a job like any other, so the dossier shows in the app and the dashboard
  let jobId = r.job_id;
  if (!jobId || !getExpressJob(jobId)) {
    const now = new Date().toISOString();
    const job: Job = {
      id: newId(),
      created_at: now,
      updated_at: now,
      status: 'nouveau',
      title: b.title,
      company: b.company || 'Candidature spontanée',
      source_url: '',
      posting: b.posting,
      notes: [`CV express (mémo du ${new Date(r.received_at).toLocaleString('fr-FR')})`, r.event && `Événement : ${r.event}`, r.recruiter_name && `Recruteur : ${r.recruiter_name}`, r.recruiter_email && `Adresse : ${r.recruiter_email}`, '', r.raw].filter((l) => l !== '' && l !== null && l !== undefined).join('\n'),
      evaluations: [],
      generations: [],
      reading_selected: [],
      projects_selected: [],
      interviews: [],
      answers: [],
      origin: 'express',
    };
    upsertJob(job);
    jobId = job.id;
    r = patchRequest(id, { job_id: jobId });
  }

  // 3. CV (+ letter) and the accompanying mail
  const willSend = !!r.recruiter_email && x.auto_send;
  const job = await generateDocuments(currentWin, jobId, b.lang, {
    cover_email: { wanted: true, lang: b.lang },
    theme: b.brand ? { accent: b.brand, name: b.company } : 'default',
    instructions: expressInstructions(r, willSend),
    model: x.model || undefined,
  });
  const run = job.generations[0];
  const cv = pdfOf(run, 'cv');
  if (!cv) throw new Error('Le CV PDF n’a pas été produit (voir l’onglet Candidature du dossier).');
  const letter = pdfOf(run, 'letter');
  const attachments = [cv, ...(x.attach_letter && letter ? [letter] : [])];
  const email = run.result?.cover_email ?? null;
  const cost = (r.cost_usd ?? 0) + (run.cost_usd ?? 0);

  // 4. iCloud Drive copy, always (the candidate can show or forward it from the phone)
  let icloud: string | null = null;
  try {
    icloud = copyToICloud(r, run.result?.folder || jobId, [cv, ...(letter ? [letter] : [])], email ? { subject: email.subject, body: email.body } : undefined);
  } catch (e) {
    addLog(`Copie iCloud Drive impossible : ${errMsg(e)}`);
  }
  r = patchRequest(id, { icloud_dir: icloud, cost_usd: cost });

  const where = icloud ? `\n\nCopie dans iCloud Drive : ${icloud.replace(/^.*com~apple~CloudDocs\/?/, 'iCloud Drive/')}` : '';
  const checks = run.result?.to_verify?.length ? `\n\nPoints que Claude signale à vérifier :\n${run.result.to_verify.map((t) => `- ${t}`).join('\n')}` : '';

  if (!r.recruiter_email || !x.auto_send) {
    patchRequest(id, { state: 'icloud', step: r.recruiter_email ? 'Prêt, envoi automatique désactivé' : 'Prêt dans iCloud Drive (pas d’adresse de recruteur)' });
    addLog(`CV prêt (${b.company || b.title})${icloud ? ' dans iCloud Drive' : ''}`);
    notify('CV express prêt', `${b.title}${b.company ? ` · ${b.company}` : ''}${icloud ? ' : dans iCloud Drive' : ''}`);
    await confirm(r, `Ton CV pour ${b.title}${b.company ? ` chez ${b.company}` : ''} est prêt (joint à ce mail).${r.recruiter_email ? `\nL’envoi automatique est désactivé : rien n’a été envoyé à ${r.recruiter_email}.` : '\nAucune adresse de recruteur dans ton mémo : rien n’a été envoyé.'}${email ? `\n\nMail proposé :\nObjet : ${email.subject}\n\n${email.body}` : ''}${where}${checks}`, attachments).catch((e) => addLog(`Confirmation non envoyée : ${errMsg(e)}`));
    return;
  }

  // 5. guard: nothing half-written leaves unread
  const subject = email?.subject?.trim() || (b.lang === 'fr' ? `Candidature : ${b.title}` : `Application: ${b.title}`);
  const body = email?.body?.trim() || '';
  const holes = placeholders(`${subject}\n${body}`);
  if (!body || holes.length) {
    const why = !body ? 'le mail d’accompagnement est vide' : `le mail contient des passages à compléter (${holes.slice(0, 3).join(', ')})`;
    patchRequest(id, { state: 'a_verifier', step: `Non envoyé : ${why}`, error: null });
    addLog(`Non envoyé à ${r.recruiter_email} : ${why}`);
    notify('CV express à vérifier', `${b.company || b.title} : ${why}`);
    await confirm(r, `Ton CV pour ${b.title}${b.company ? ` chez ${b.company}` : ''} est prêt mais n’a PAS été envoyé à ${r.recruiter_email} : ${why}.\nOuvre ApplyDesk (Courrier des recruteurs → CV express) pour l’envoyer tel quel, ou transfère-le toi-même.\n\nObjet : ${subject}\n\n${body}${where}`, attachments).catch((e) => addLog(`Confirmation non envoyée : ${errMsg(e)}`));
    return;
  }

  await deliver(id, subject, body, attachments, where + checks);
}

function getExpressJob(id: string): Job | null {
  try {
    return getJob(id);
  } catch {
    return null;
  }
}

/** Sends the CV to the recruiter, marks the application as sent, tells the candidate. */
async function deliver(id: string, subject: string, body: string, attachments: string[], extra: string): Promise<void> {
  let r = patchRequest(id, { step: `Envoi à ${findRequest(id).recruiter_email}…` });
  await sendWithAppleMail({ from: getExpress().send_from || r.account_address, to: r.recruiter_email, subject, body, attachments });
  const at = new Date().toISOString();
  r = patchRequest(id, { state: 'envoye', sent_at: at, step: `Envoyé à ${r.recruiter_email}` });
  if (r.job_id) {
    const job = getExpressJob(r.job_id);
    if (job && job.status !== 'envoye') {
      job.status = 'envoye';
      job.status_history = [...(job.status_history ?? []), { status: 'envoye', at, source: 'express' }];
      upsertJob(job);
    }
  }
  addLog(`CV envoyé à ${r.recruiter_email} (${r.company || r.title})`);
  notify('CV express envoyé', `${r.title}${r.company ? ` · ${r.company}` : ''} → ${r.recruiter_email}`);
  await confirm(r, `Ton CV pour ${r.title}${r.company ? ` chez ${r.company}` : ''}${r.company_basis && r.company_basis !== 'indiquée dans le mémo' ? ` (entreprise déduite : ${r.company_basis})` : ''} a été envoyé à ${r.recruiter_email}.\n\nObjet : ${subject}\n\n${body}${extra}`, attachments).catch((e) => addLog(`Confirmation non envoyée : ${errMsg(e)}`));
}

/** Demandes dont l'envoi manuel est en cours : un double clic n'envoie pas deux fois le CV au recruteur. */
const sending = new Set<string>();

async function sendNow(id: string): Promise<void> {
  if (sending.has(id)) throw new Error('L’envoi de cette demande est déjà en cours.');
  sending.add(id);
  try {
    await sendNowOnce(id);
  } finally {
    sending.delete(id);
  }
}

async function sendNowOnce(id: string): Promise<void> {
  const r = findRequest(id);
  if (r.state !== 'a_verifier' && r.state !== 'icloud') throw new Error('Cette demande n’est pas en attente d’envoi.');
  if (!r.recruiter_email) throw new Error('Aucune adresse de recruteur dans ce mémo.');
  const job = r.job_id ? getExpressJob(r.job_id) : null;
  const run = job?.generations.find((g) => g.result);
  const cv = pdfOf(run, 'cv');
  if (!cv || !run?.result?.cover_email || !run.result.cover_email.body?.trim()) throw new Error('CV ou mail introuvable : relance la demande.');
  const letter = pdfOf(run, 'letter');
  const attachments = [cv, ...(getExpress().attach_letter && letter ? [letter] : [])];
  await deliver(id, run.result.cover_email.subject, run.result.cover_email.body, attachments, '');
}

// ---------------------------------------------------------------------------------------------- IPC + scheduler

export function startExpress(getWin: () => BrowserWindow | null): void {
  const win = () => {
    const w = getWin();
    if (w) currentWin = w;
    return w;
  };
  ipcMain.handle('express:settings', (_e, patch: ExpressSettingsPatch) => {
    win();
    const st = mutate((x) => {
      const clean: ExpressSettingsPatch = { ...patch };
      if (clean.interval_minutes !== undefined) clean.interval_minutes = Math.max(1, Math.min(60, Math.round(clean.interval_minutes)));
      if (clean.max_per_day !== undefined) clean.max_per_day = Math.max(1, Math.min(50, Math.round(clean.max_per_day)));
      if (typeof clean.send_from === 'string') clean.send_from = clean.send_from.trim().toLowerCase();
      if (clean.trigger_senders) clean.trigger_senders = clean.trigger_senders.map((s) => s.trim().toLowerCase()).filter((s) => s.includes('@'));
      if (clean.enabled === true && !x.enabled) {
        x.enabled_at = new Date().toISOString(); // never the memos received while it was off
        x.last_check_at = null;
      }
      Object.assign(x, clean);
    });
    keepAwake(st.enabled);
    if (patch.enabled === true) addLog('CV express activé : seuls les mémos reçus à partir de maintenant seront traités.');
    if (patch.enabled === false) addLog('CV express désactivé.');
    return st;
  });
  ipcMain.handle('express:run', () => {
    win();
    return check();
  });
  ipcMain.handle('express:retry', (_e, id: string) => {
    win();
    const r = findRequest(id);
    if (r.state === 'en_cours' || queue.includes(id) || sending.has(id)) throw new Error('Cette demande est déjà en cours.');
    const st = patchRequest(id, { state: 'en_attente', error: null, step: 'Relancée, en file d’attente' });
    enqueue(st.id);
    return getExpress();
  });
  ipcMain.handle('express:send', async (_e, id: string) => {
    win();
    await sendNow(id);
    return getExpress();
  });
  ipcMain.handle('express:dismiss', (_e, id: string) =>
    mutate((x) => {
      x.requests = x.requests.filter((r) => r.id !== id || r.state === 'en_cours');
    }),
  );

  keepAwake(getExpress().enabled);
  let lastFailureAt = 0;
  const tick = async () => {
    try {
      const x = getExpress();
      if (!x.enabled || running) return;
      const every = Math.max(1, x.interval_minutes) * 60 * 1000;
      if (x.last_check_at && Date.now() - new Date(x.last_check_at).getTime() < every) return;
      // après un échec (last_check_at inchangé), nouvel essai à l'intervalle normal et non toutes les 30 secondes
      if (Date.now() - lastFailureAt < every) return;
      await check();
    } catch {
      lastFailureAt = Date.now();
      /* in the log */
    }
  };
  setInterval(() => void tick(), TICK_MS);
}
