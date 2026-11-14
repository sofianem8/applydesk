// Mailbox source « app Mail du Mac »: reads the accounts configured in Apple Mail through Apple Events (JavaScript for
// Automation run by osascript). No Microsoft registration needed: whatever account Mail shows (Outlook.com, Exchange,
// IMAP, iCloud…) can be watched. Read-only: messages are listed, read and their PDF attachments copied, nothing else.
// macOS asks once « ApplyDesk souhaite contrôler Mail » (Info.plist carries NSAppleEventsUsageDescription).
import { execFile } from 'node:child_process';
import type { AppleMailAccount, MailFolder } from '@shared/types';
import type { GraphMessage, PdfAttachment } from './graph';

const TIMEOUT_MS = 4 * 60 * 1000;
const MAX_PER_FOLDER = 600;
const PDF_MAX_BYTES = 8 * 1024 * 1024;
const PDF_MAX_PER_MESSAGE = 3;
const SOURCE_MAX_CHARS = 40 * 1024 * 1024;

/** Mailbox names Mail uses for the inbox (plus the archive, where replies read on the phone often end up) and the junk folder, in French and English, per account type. */
const INBOX_RE = '^(inbox|bo[iî]te de r[eé]ception|r[eé]ception|archives?)$';
const JUNK_RE = '(junk|ind[eé]sirable|spam|pourriel)';

function jxa<T>(script: string, args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = `${stderr || err.message}`;
        if (/-1743|not allowed|non autoris|Not authorized/i.test(msg))
          reject(new Error('macOS refuse à ApplyDesk le contrôle de Mail : Réglages Système → Confidentialité et sécurité → Automatisation → ApplyDesk → coche « Mail ».'));
        else if (/-1728|Can't get|Impossible d’obtenir|Impossible d'obtenir/i.test(msg)) reject(new Error(`Élément introuvable dans Mail (${msg.trim().slice(0, 160)}).`));
        else reject(new Error(`Lecture de Mail impossible : ${msg.trim().slice(0, 240)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as T);
      } catch {
        reject(new Error(`Réponse illisible de Mail : ${stdout.slice(0, 160)}`));
      }
    });
  });
}


/** The accounts configured in Mail (Mail is launched in the background if needed). */
export function listAppleAccounts(): Promise<AppleMailAccount[]> {
  const script = `
function run() {
  const Mail = Application('Mail');
  const out = [];
  const accs = Mail.accounts();
  for (const a of accs) {
    let addrs = [];
    try { addrs = a.emailAddresses(); } catch (e) {}
    let en = true;
    try { en = a.enabled(); } catch (e) {}
    out.push({ name: a.name(), addresses: addrs, enabled: en });
  }
  return JSON.stringify(out);
}`;
  return jxa<AppleMailAccount[]>(script, []);
}

function parseSender(s: string): { name: string; address: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s ?? '');
  if (m) return { name: m[1].trim(), address: m[2].trim().toLowerCase() };
  return { name: '', address: (s ?? '').trim().toLowerCase() };
}

/** Message key stored by the watch: mailbox name and Mail's numeric id, so the message can be found again. */
function key(mailbox: string, id: number): string {
  return `am:${encodeURIComponent(mailbox)}:${id}`;
}

function unkey(k: string): { mailbox: string; id: number } {
  const [, mb, id] = k.split(':');
  return { mailbox: decodeURIComponent(mb ?? ''), id: Number(id) };
}

/** Messages of the account's inbox (or junk mailboxes) received after `since`, newest first. */
export async function listAppleMessages(account: string, folder: MailFolder, since: string): Promise<GraphMessage[]> {
  const script = `
function run(argv) {
  const [acctName, folder, sinceIso, max, inboxRe, junkRe] = argv;
  const Mail = Application('Mail');
  const acct = Mail.accounts.byName(acctName);
  const re = new RegExp(folder === 'inbox' ? inboxRe : junkRe, 'i');
  const since = new Date(sinceIso);
  const out = [];
  const errors = [];
  const walk = (boxes) => {
    for (const mb of boxes) {
      let name = '';
      try { name = mb.name(); } catch (e) { continue; }
      if (re.test(name.normalize('NFC'))) {
        try {
          const f = mb.messages.whose({ dateReceived: { _greaterThan: since } });
          const ids = f.id();
          if (ids.length) {
            const subj = f.subject(), snd = f.sender(), dates = f.dateReceived(), mids = f.messageId();
            for (let i = 0; i < ids.length; i++) {
              out.push({ mailbox: name, id: ids[i], subject: subj[i] || '', sender: snd[i] || '', date: dates[i] ? dates[i].toISOString() : '', mid: mids[i] || '' });
            }
          }
        } catch (e) {
          errors.push(name + ' : ' + String(e).slice(0, 120));
        }
      }
      if (folder === 'inbox') continue; // junk folders may be nested (Outlook.com « Courrier indésirable » under the account root)
      try { walk(mb.mailboxes()); } catch (e) {}
    }
  };
  walk(acct.mailboxes());
  // la limite garde les plus récents, quel que soit l'ordre dans lequel Mail rend les dossiers et les messages
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return JSON.stringify({ rows: out.slice(0, Number(max)), errors: errors });
}`;
  const res = await jxa<{ rows: Array<{ mailbox: string; id: number; subject: string; sender: string; date: string; mid: string }>; errors: string[] }>(script, [account, folder, since, String(MAX_PER_FOLDER), INBOX_RE, JUNK_RE]);
  // a folder Mail could not answer for (busy downloading, AppleEvent timeout): the whole account is retried next run
  // rather than moving its watermark past messages that were never read
  if (res.errors.length) throw new Error(`Mail ne répond pas pour ${res.errors.length} dossier(s), sans doute pendant une synchronisation : nouvel essai à la prochaine vérification (${res.errors[0]}).`);
  return res.rows
    .map((r) => {
      const s = parseSender(r.sender);
      return {
        id: key(r.mailbox, r.id),
        subject: r.subject,
        from_address: s.address,
        from_name: s.name,
        received_at: r.date,
        preview: '',
        has_attachments: true, // checked when the message is read (cheap only for the few candidates)
        web_link: r.mid ? `message://%3C${encodeURIComponent(r.mid.replace(/^<|>$/g, ''))}%3E` : '',
        conversation_id: '',
      };
    })
    .sort((a, b) => (a.received_at < b.received_at ? 1 : -1));
}

function findScript(body: string): string {
  return `
function findMsg(Mail, acctName, mbName, id) {
  const acct = Mail.accounts.byName(acctName);
  const walk = (boxes) => {
    for (const mb of boxes) {
      let name = '';
      try { name = mb.name(); } catch (e) { continue; }
      if (name === mbName) {
        const f = mb.messages.whose({ id: id });
        if (f.length) return f[0];
      }
      try { const r = walk(mb.mailboxes()); if (r) return r; } catch (e) {}
    }
    return null;
  };
  return walk(acct.mailboxes());
}
function run(argv) {
  const Mail = Application('Mail');
  const m = findMsg(Mail, argv[0], argv[1], Number(argv[2]));
  if (!m) return JSON.stringify(null);
  ${body}
}`;
}

/** Plain-text body of a message (Mail decodes HTML mails to text). */
export async function appleMessageText(account: string, k: string): Promise<string> {
  const { mailbox, id } = unkey(k);
  const text = await jxa<string | null>(findScript(`return JSON.stringify(m.content() || '');`), [account, mailbox, String(id)]);
  return (text ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Decodes an RFC 2047 encoded word (=?utf-8?B?…?= / =?utf-8?Q?…?=) or an RFC 2231 value (utf-8''…). */
function decodeName(v: string): string {
  let out = v.trim();
  const ext = /^([\w-]+)''(.*)$/.exec(out);
  if (ext) {
    try {
      return decodeURIComponent(ext[2]);
    } catch {
      return ext[2];
    }
  }
  out = out.replace(/=\?([\w-]+)\?([BbQq])\?([^?]*)\?=/g, (_, _cs: string, enc: string, txt: string) => {
    try {
      if (enc.toUpperCase() === 'B') return Buffer.from(txt, 'base64').toString('utf8');
      return Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m: string, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    } catch {
      return txt;
    }
  });
  return out;
}

/**
 * The PDF parts of a raw RFC 822 message. Mail does not download the attachments of Exchange accounts until they are
 * opened (asking for their properties then fails), but the message source holds them: they are decoded from there.
 */
export function pdfPartsFromSource(raw: string): PdfAttachment[] {
  const out: PdfAttachment[] = [];
  const walk = (part: string, depth: number) => {
    if (depth > 8 || out.length >= PDF_MAX_PER_MESSAGE) return;
    const m = /\r?\n\r?\n/.exec(part);
    if (!m) return;
    const head = part.slice(0, m.index).replace(/\r?\n[ \t]+/g, ' ');
    const body = part.slice(m.index + m[0].length);
    const type = (/^content-type:\s*([^;\r\n]+)/im.exec(head)?.[1] ?? 'text/plain').trim().toLowerCase();
    if (type.startsWith('multipart/')) {
      const boundary = /boundary="?([^";\r\n]+)"?/i.exec(head)?.[1];
      if (!boundary) return;
      for (const p of body.split('--' + boundary).slice(1)) {
        if (p.startsWith('--')) break;
        walk(p.replace(/^\r?\n/, ''), depth + 1);
      }
      return;
    }
    // RFC 2231 continuations (filename*0*="utf-8''D%C3%A9ci"; filename*1*="sion.pdf") are joined before decoding
    const segs = [...head.matchAll(/filename\*(\d+)\*?="?([^";\r\n]+)"?/gi)].sort((a, b) => Number(a[1]) - Number(b[1])).map((x) => x[2]);
    const fn = segs.length ? segs.join('') : /filename\*?="?([^";\r\n]+)"?/i.exec(head)?.[1] ?? /[^-]name\*?="?([^";\r\n]+)"?/i.exec(head)?.[1] ?? '';
    const name = decodeName(fn) || 'piece-jointe.pdf';
    const isPdf = type === 'application/pdf' || ((type === 'application/octet-stream' || type === 'application/x-pdf') && /\.pdf$/i.test(name));
    if (!isPdf || !/content-transfer-encoding:\s*base64/i.test(head)) return;
    const bytes = Buffer.from(body.replace(/--\S*\s*$/, '').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
    if (bytes.length && bytes.length <= PDF_MAX_BYTES) out.push({ name, bytes });
  };
  walk(raw, 0);
  return out;
}

/** The PDF attachments of a message (at most 3, each under 8 MB), decoded from its source. */
export async function applePdfAttachments(account: string, k: string): Promise<PdfAttachment[]> {
  const { mailbox, id } = unkey(k);
  const raw = await jxa<string | null>(findScript(`const s = m.source() || ''; return JSON.stringify(s.length > ${SOURCE_MAX_CHARS} ? '' : s);`), [account, mailbox, String(id)]);
  return raw ? pdfPartsFromSource(raw) : [];
}
