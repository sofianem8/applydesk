// Pure rules of the mailbox watch (no Electron, no network): which messages may be replies to an application, and what a
// reply may do to the status of the application. Kept separate so they can be tested on their own.
import type { Job, JobStatus } from '@shared/types';

/** Applications a reply can be about: evaluated or further, not closed. */
export const OPEN_STATUSES: JobStatus[] = ['evalue', 'genere', 'envoye', 'entretien', 'offre'];

/** Domains of the recruitment platforms (ATS) that send the replies on behalf of employers. */
export const ATS_DOMAINS = [
  'myworkday.com', 'workday.com', 'successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu', 'taleo.net', 'oraclecloud.com',
  'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'hire.lever.co', 'smartrecruiters.com', 'teamtailor.com', 'teamtailor-mail.com', 'recruitee.com',
  'icims.com', 'jobvite.com', 'workable.com', 'workablemail.com', 'personio.de', 'personio.com', 'csod.com', 'cornerstoneondemand.com',
  'gestmax.fr', 'gestmax.eu', 'welcomekit.co', 'welcometothejungle.com', 'flatchr.io', 'beetween.com', 'talentsoft.com', 'cegid.com',
  'softgarden.io', 'join.com', 'bamboohr.com', 'avature.net', 'phenompeople.com', 'eightfold.ai', 'hellowork.com', 'indeed.com',
  'jobs.ch', 'jobup.ch', 'stepstone.com', 'apec.fr', 'francetravail.fr', 'recruiting.ultipro.com', 'pinpointhq.com', 'jobteaser.com',
];

/** Wording that, on its own, marks a reply to an application (French and English). */
const STRONG_RE =
  /votre candidature|ta candidature|candidature (au|pour|à|a|de|sur)|suite à votre (candidature|entretien)|merci (pour|de) votre (candidature|intérêt)|accusé de réception|your (job )?application|application (for|to|status|received|update)|thank you for (applying|your (application|interest))|invitation (à|a) (un )?entretien|entretien (de recrutement|d'embauche|téléphonique|en visio)|interview (invitation|request|with)|invitation to (an )?interview|we (regret|are pleased)|nous (avons le regret|avons le plaisir)|n'avons pas retenu|not been successful|not (to )?move forward|proposition d'embauche|offer letter|job offer|offre d'emploi (chez|pour)|procédure de sélection|selection procedure|liste de réserve|reserve list|concours/i;

/** Weaker recruitment wording: enough together with an ATS sender. */
const WEAK_RE = /candidat|applica|recrut|recruit|entretien|interview|poste|position|vacan|hiring|talent|emploi|job|carrière|career|offre|offer|sélection|selection/i;

const STOP = new Set([
  'luxembourg', 'france', 'paris', 'group', 'groupe', 'the', 'and', 'des', 'les', 'pour', 'sur', 'avec', 'tax', 'consulting', 'conseil', 'services',
  'service', 'solutions', 'international', 'europe', 'european', 'company', 'societe', 'sarl', 'sàrl', 'gmbh', 'ltd', 'llp', 'inc', 'corp',
  'bank', 'banque', 'agence', 'office', 'centre', 'center', 'technologies', 'technology', 'digital', 'partners', 'associates', 'holding',
]);

export function norm(s: string): string {
  return (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Distinctive words of a company name (« Contoso Tax & Consulting » → contoso; « ACME Luxembourg » → acme). */
export function companyTokens(company: string): string[] {
  return norm(company)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

function hasWord(haystack: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(haystack);
}

export function senderDomain(address: string): string {
  return norm(address.split('@')[1] ?? '');
}

export function isAtsSender(address: string): boolean {
  const d = senderDomain(address);
  return ATS_DOMAINS.some((a) => d === a || d.endsWith('.' + a));
}

export interface CandidateCheck {
  keep: boolean;
  job_ids: string[];        // applications whose company the message names (hints for Claude)
  reason: string;
}

/**
 * Local filter: only messages that may answer an application go to Claude (the rest of the mailbox is never sent).
 * Kept when the message names the company of an open application (sender, domain, subject or preview), or uses reply
 * wording (« votre candidature », « your application »…), or comes from a recruitment platform with recruitment words.
 * Messages sent by the candidate himself are skipped.
 */
export function checkCandidate(msg: { from_address: string; from_name: string; subject: string; preview: string }, jobs: Job[], ownAddresses: string[]): CandidateCheck {
  if (ownAddresses.includes(msg.from_address.toLowerCase())) return { keep: false, job_ids: [], reason: 'envoyé par le candidat' };
  const text = norm(`${msg.from_name} ${msg.from_address.replace(/[@.]/g, ' ')} ${msg.subject} ${msg.preview}`);
  const job_ids = jobs.filter((j) => companyTokens(j.company).some((t) => hasWord(text, t))).map((j) => j.id);
  const strong = STRONG_RE.test(`${msg.subject} ${msg.preview}`);
  const ats = isAtsSender(msg.from_address);
  if (job_ids.length) return { keep: true, job_ids, reason: 'entreprise d’une candidature nommée' };
  if (strong) return { keep: true, job_ids, reason: 'formule de réponse à une candidature' };
  if (ats && WEAK_RE.test(`${msg.subject} ${msg.preview}`)) return { keep: true, job_ids, reason: 'plateforme de recrutement' };
  return { keep: false, job_ids, reason: '' };
}

/** Progress order of the statuses. Refusal and withdrawal close an application. */
const RANK: Record<JobStatus, number> = { nouveau: 0, evalue: 1, genere: 2, envoye: 3, entretien: 4, offre: 5, refus: 6, abandonne: 6 };

/**
 * What a reply may do to an application's status:
 * - 'apply': moves it forward (or closes it with a refusal);
 * - 'none': nothing to change (same status, or it would move backwards: a status never goes back by itself);
 * - 'conflict': the application is closed (refused / dropped) but the reply implies something else → the user decides.
 */
export function statusChange(current: JobStatus, proposed: JobStatus | null): 'apply' | 'none' | 'conflict' {
  if (!proposed || proposed === current) return 'none';
  if (current === 'refus' || current === 'abandonne') return 'conflict';
  if (proposed === 'refus') return 'apply';
  return RANK[proposed] > RANK[current] ? 'apply' : 'none';
}
