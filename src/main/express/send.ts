// Sends a message through the macOS Mail app (AppleScript run by osascript), from one of the accounts configured in Mail.
// Used only by « CV express »: the candidate asked, in a memo mailed to himself, for his CV to be sent to a recruiter.
import fs from 'node:fs';
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 2 * 60 * 1000;

const SCRIPT = [
  'on run argv',
  'set theSender to item 1 of argv',
  'set theTo to item 2 of argv',
  'set theSubject to item 3 of argv',
  'set theBody to item 4 of argv',
  'tell application "Mail"',
  'set m to make new outgoing message with properties {subject:theSubject, content:theBody & return & return, visible:false}',
  'if theSender is not "" then set sender of m to theSender',
  'tell m',
  'make new to recipient at end of to recipients with properties {address:theTo}',
  'repeat with i from 5 to count of argv',
  'set f to POSIX file (item i of argv)',
  'make new attachment with properties {file name:(f as alias)} at after the last paragraph of content',
  'end repeat',
  'end tell',
  // Mail needs a moment to load the attachments before sending, or it sends without them
  'delay ((count of argv) - 3)',
  'set ok to send m',
  // Exchange accounts keep the draft Mail autosaved while the attachments loaded: it is moved to the trash
  'delay 5',
  'try',
  'repeat with acc in accounts',
  'if (email addresses of acc) contains theSender then',
  'repeat with mb in mailboxes of acc',
  'if {"Drafts", "Brouillons", "Draft", "Entwürfe"} contains (name of mb) then delete (every message of mb whose subject is theSubject)',
  'end repeat',
  'end if',
  'end repeat',
  'end try',
  'return ok as string',
  'end tell',
  'end run',
];

export interface OutgoingMail {
  from: string;           // address of a Mail account ('' = Mail's default account)
  to: string;
  subject: string;
  body: string;
  attachments: string[];  // absolute paths
}

export function sendWithAppleMail(m: OutgoingMail): Promise<void> {
  for (const a of m.attachments) if (!fs.existsSync(a)) return Promise.reject(new Error(`Pièce jointe introuvable : ${a}`));
  const args: string[] = [];
  for (const line of SCRIPT) args.push('-e', line);
  args.push(m.from, m.to, m.subject, m.body, ...m.attachments);
  return new Promise((resolve, reject) => {
    execFile('osascript', args, { timeout: TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) {
        const msg = `${stderr || err.message}`;
        if (/-1743|not allowed|non autoris|Not authorized/i.test(msg))
          reject(new Error('macOS refuse à ApplyDesk le contrôle de Mail : Réglages Système → Confidentialité et sécurité → Automatisation → ApplyDesk → coche « Mail ».'));
        else reject(new Error(`Envoi par Mail impossible : ${msg.trim().slice(0, 240)}`));
        return;
      }
      if (stdout.trim() !== 'true') reject(new Error(`Mail n’a pas accepté l’envoi (réponse « ${stdout.trim()} »).`));
      else resolve();
    });
  });
}
