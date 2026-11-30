// Pure helpers for the watch: loose date parsing, application-deadline extraction and duplicate detection
// across sites (same competition on the EU portal and on the institution's site, FR / EN versions…).
// No Electron, no I/O: testable with plain Node.
import type { WatchFinding } from '@shared/types';

// ---------------------------------------------------------------------------------------------- dates

const MONTHS: Record<string, number> = {
  jan: 1, janv: 1, january: 1, janvier: 1,
  feb: 2, fev: 2, fevr: 2, february: 2, fevrier: 2,
  mar: 3, march: 3, mars: 3,
  apr: 4, avr: 4, april: 4, avril: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, juin: 6,
  jul: 7, juil: 7, july: 7, juillet: 7,
  aug: 8, aou: 8, august: 8, aout: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, december: 12, decembre: 12,
};

function fold(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const MONTH_RE = '(jan(?:vier|uary|v)?|f[eé]v(?:rier|r)?|feb(?:ruary)?|mar(?:s|ch)?|avr(?:il)?|apr(?:il)?|mai|may|juin|june?|juil(?:let)?|july?|ao[uû]t?|aug(?:ust)?|sept?(?:embre|ember)?|oct(?:obre|ober)?|nov(?:embre|ember)?|d[eé]c(?:embre|ember)?)\\.?';
const DATE_PATTERNS: Array<{ re: RegExp; parse: (m: RegExpExecArray) => string | null }> = [
  { re: /(?<!\d)(20\d{2})-(\d{2})-(\d{2})/, parse: (m) => iso(+m[1], +m[2], +m[3]) },
  { re: /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})(?!\d)/, parse: (m) => iso(+m[3], +m[2], +m[1]) },
  { re: new RegExp(`\\b(\\d{1,2})(?:er|st|nd|rd|th)?\\s+${MONTH_RE}\\s+(20\\d{2})\\b`, 'i'), parse: (m) => iso(+m[3], monthOf(m[2]), +m[1]) },
  { re: new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'i'), parse: (m) => iso(+m[3], monthOf(m[1]), +m[2]) },
];

function monthOf(word: string): number {
  const w = fold(word).replace(/\.$/, '');
  if (MONTHS[w]) return MONTHS[w];
  for (const len of [5, 4, 3]) if (MONTHS[w.slice(0, len)]) return MONTHS[w.slice(0, len)];
  return 0;
}

/** First date found in the text, as YYYY-MM-DD (ISO, dd/mm/yyyy, « 25 novembre 2026 », « November 25, 2026 »…). */
export function parseDateLoose(text: string): string | null {
  let best: { at: number; value: string } | null = null;
  for (const p of DATE_PATTERNS) {
    const m = p.re.exec(text ?? '');
    if (!m) continue;
    const value = p.parse(m);
    if (value && (!best || m.index < best.at)) best = { at: m.index, value };
  }
  return best?.value ?? null;
}

const DEADLINE_KEYWORDS =
  /(deadline|closing date|date limite|date de cl[oô]ture|cl[oô]ture des (?:inscriptions|candidatures)|expiration|expiry date|apply by|apply before|applications?\s+(?:must|should|will)\s+be\s+(?:submitted|received)\s+(?:by|before)|registration (?:deadline|closes)|candidatures?[^.\n]{0,60}?(?:avant|jusqu.au|au plus tard)|inscriptions?[^.\n]{0,40}?(?:avant|jusqu.au)|jusqu.au|au plus tard le|date d.?[eé]ch[eé]ance)/gi;

/** Application deadline stated in a text (a date that follows a deadline keyword within ~90 characters). */
export function extractDeadline(text: string): string | null {
  const t = text ?? '';
  DEADLINE_KEYWORDS.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DEADLINE_KEYWORDS.exec(t))) {
    const d = parseDateLoose(t.slice(m.index, m.index + m[0].length + 90));
    if (d) return d;
  }
  return null;
}

/** Date du jour en heure locale, AAAA-MM-JJ (toISOString donne le jour UTC : la veille entre minuit et 1 h ou 2 h). */
export function localIsoDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Whole days from today (local) to an ISO date; negative when past. */
export function daysUntil(isoDate: string | null | undefined, now = new Date()): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return null;
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((target - today) / 86_400_000);
}

// ---------------------------------------------------------------------------------------------- references

/** Reference of a notice found in a title or a snippet (EPSO/AD/412/26, SANTE/COM/2026/2223, Réf. : 12345…), normalised. */
export function extractReference(text: string): string {
  const t = text ?? '';
  const slash = t.match(/\b[A-Z][A-Z0-9]{1,11}(?:\s?\/\s?[A-Z0-9-]{1,12}){2,5}\b/);
  if (slash) return normRef(slash[0]);
  const labelled = t.match(/\b(?:r[ée]f(?:[ée]rence)?|ref(?:erence)?|vacancy (?:notice )?(?:no|n°|number)|avis n°)\.?\s*(?:n°|no\.?|nr\.?)?\s*[:#]?\s*([A-Z0-9][A-Z0-9/._-]{3,30})/i);
  return labelled && /\d/.test(labelled[1]) ? normRef(labelled[1]) : '';
}

export function normRef(s: string): string {
  return (s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[._-]+$/, '');
}

// ---------------------------------------------------------------------------------------------- duplicates

const STOP = new Set(
  'a an and at au aux avec by d de des du en et for h f m x d mfd fh hf mfx in l la le les of on or ou par pour sur the to un une with within dans chez cdi cdd full time temps plein part partiel'.split(' '),
);

/** Meaningful words of a title (accents, punctuation, gender marks and stop words removed). */
export function titleTokens(title: string): Set<string> {
  const t = fold(title)
    .replace(/\((?:m|f|h|x|d)(?:\s*\/\s*(?:m|f|h|x|d))+\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ');
  return new Set(t.split(' ').filter((w) => w.length >= 2 && !STOP.has(w)));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// Words that say nothing about who the employer is: legal forms, « careers / jobs » suffixes of site names, country.
const EMPLOYER_NOISE = new Set(
  'sa sarl sas sca scs secs asbl ltd llc llp plc inc corp co gmbh ag se nv bv spa srl lp group groupe holding holdings international internationale global europe european luxembourg lux france belgique belgium germany deutschland suisse switzerland offres offre jobs job careers career carrieres carriere emploi emplois recrutement recruitment vacancies opportunities opportunites postes experienced juniors junior'.split(' '),
);

/**
 * Distinctive words of an employer name: what follows « — » / « – » (site names such as « Acme — offres ») is dropped,
 * then legal forms, « jobs / careers » words and the country. « Acme Luxembourg — Juniors » → {acme}.
 */
export function employerTokens(name: string): Set<string> {
  // « Acme (cabinet de conseil), bureau de Strassen » → « Acme »: what is in brackets or after a comma is the office or a gloss
  const head = (name ?? '').split(/\s[—–]\s/)[0].replace(/\([^)]*\)/g, ' ').split(',')[0];
  return new Set([...titleTokens(head)].filter((w) => !EMPLOYER_NOISE.has(w)));
}

// Sector words: shared by many employers (« Banque du Nord » / « Banque Martin »), so never enough alone.
const EMPLOYER_SECTOR = new Set(
  'banque bank banking assurance assurances insurance life vie capital asset assets management gestion fund funds fonds investment investments investissement partners associes consulting conseil advisory services service solutions technologies technology digital financial finance private wealth'.split(' '),
);

/**
 * Same employer. With distinctive words on both sides: one set holds the other (« Acme » vs « Acme IT Services &
 * Engineering ») or at least half of it (« Acme Tax » vs « Acme Consulting »). When one name is only sector words
 * (« Banque du Nord »), the names must be equal.
 */
export function sameEmployerName(a: string, b: string): boolean {
  const x = employerTokens(a);
  const y = employerTokens(b);
  if (!x.size || !y.size) return false;
  const dx = new Set([...x].filter((w) => !EMPLOYER_SECTOR.has(w)));
  const dy = new Set([...y].filter((w) => !EMPLOYER_SECTOR.has(w)));
  if (!dx.size || !dy.size) return x.size === y.size && [...x].every((w) => y.has(w));
  let inter = 0;
  for (const w of dx) if (dy.has(w)) inter++;
  if (inter > 0 && inter === Math.min(dx.size, dy.size)) return true;
  return inter > 0 && inter / Math.min(dx.size, dy.size) >= 0.5 && inter / Math.max(dx.size, dy.size) >= 0.34;
}

/** Title words minus generic place / work-mode words (« Power Platform Developer - Luxembourg » vs « Power Platform Developer »). */
const TITLE_PLACE = new Set(['luxembourg', 'lux', 'france', 'belgique', 'belgium', 'germany', 'suisse', 'switzerland', 'remote', 'hybrid', 'hybride', 'teletravail']);
function titleWords(title: string): Set<string> {
  const toks = titleTokens(title);
  const kept = new Set([...toks].filter((w) => !TITLE_PLACE.has(w)));
  return kept.size >= 2 ? kept : toks;
}

// Words that make two otherwise equal titles two postings: level, internship, required language.
const DISTINCT_WORDS = new Set(
  'vie senior junior jr sr lead principal chief head manager director directeur associate assistant intern internship interns stage stagiaire trainee graduate apprenti alternant alternance working student werkstudent phd ii iii iv german french english dutch luxembourgish speaker speaking allemand anglais francais luxembourgeois germanophone francophone anglophone'.split(' '),
);

/** The words one title has and the other lacks hold a level / internship / language word. */
function differsInKind(a: Set<string>, b: Set<string>): boolean {
  for (const w of a) if (!b.has(w) && DISTINCT_WORDS.has(w)) return true;
  for (const w of b) if (!a.has(w) && DISTINCT_WORDS.has(w)) return true;
  return false;
}

/** One title is the other plus at most two words (job boards add the team or the sector). */
function nearlyContained(a: Set<string>, b: Set<string>): boolean {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < 3 || big.size - small.size > 2) return false;
  for (const w of small) if (!big.has(w)) return false;
  return true;
}

export interface DupCandidate {
  key: string;
  site_id: string;
  title: string;
  company: string;
  reference: string;
  deadline: string | null;
  posted_at: string | null;
  /** Where the posting is (several offices of one employer publish the same title: never one posting). */
  location?: string;
  /** When the candidate was first seen (default: now); stands in for a missing publication date. */
  seen_at?: string;
  /** Public-sector and event sites: one title is often several vacancies (grades) or dates there. */
  strict?: boolean;
}

// Words of a title that name no job (« Acme — liste d'offres », « Vacancy in ECB »): such a title is a bad reading.
const GENERIC_TITLE = new Set('liste list offres offre offers offer emploi emplois jobs job vacancy vacancies poste postes position positions opening openings careers carrieres recrutement nouvelle new publie aujourd hui hier'.split(' '));

/**
 * The title says nothing beyond the employer's name and generic words, or is a whole card read as a title (more
 * than 14 words, « Publié aujourd'hui Stage … Publié il y a 5 jours Directeur … »): never compared.
 */
function genericTitle(title: string, company: string): boolean {
  if (titleTokens(title).size > 14 || /publi[ée]e?s?\s+(?:aujourd|hier|il y a)|posted\s+(?:today|yesterday|\d+\s+days?\s+ago)/i.test(title)) return true;
  const emp = employerTokens(company);
  const all = titleTokens(company);
  let left = 0;
  for (const w of titleTokens(title)) if (!emp.has(w) && !all.has(w) && !GENERIC_TITLE.has(w) && !EMPLOYER_NOISE.has(w)) left++;
  return left < 2;
}

/** A reference worth comparing: at least four characters, one digit (« G » read off a page is no reference). */
function usableRef(r: string): string {
  return r.length >= 4 && /\d/.test(r) ? r : '';
}

// Words of a location that do not tell two offices apart.
const PLACE_NOISE = new Set('remote hybrid hybride teletravail onsite site office bureau city ville region area grand duche duchy county'.split(' '));
function placeTokens(loc: string | undefined): Set<string> {
  return new Set([...titleTokens(loc ?? '')].filter((w) => !PLACE_NOISE.has(w) && !/^\d+$/.test(w)));
}

/** Both locations are given and share no word (« Suède » vs « Pologne »): two postings. */
function differentPlaces(a: string | undefined, b: string | undefined): boolean {
  const x = placeTokens(a);
  const y = placeTokens(b);
  if (!x.size || !y.size) return false;
  for (const w of x) if (y.has(w)) return false;
  return true;
}

const DUP_TITLE_MIN = 0.85;
const DUP_WINDOW_DAYS = 180;
const SAME_SITE_POSTED_DAYS = 45;

function dayDiff(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b) return null;
  const x = new Date(a).getTime();
  const y = new Date(b).getTime();
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return Math.abs(x - y) / 86_400_000;
}

/**
 * The finding the candidate repeats, or null. Conservative on purpose (a missed duplicate is shown twice, a false one
 * hides a real posting): same reference; or near-identical title (Jaccard ≥ 0.85, at least two words) from the same
 * employer or with the same deadline. Across sites, the same employer also accepts one title plus at most two words
 * (job boards add the team or the sector), never when the difference is a level, an internship or a language. On the same site, a repeated title only counts with
 * the same deadline or publication dates close together (a re-advertisement months later is a new posting).
 * `unknownEmployers`: names that are no employer (job boards: their site name stands in until the triage reads the
 * real one), never used to say « same employer ».
 */
export function findDuplicate(c: DupCandidate, pool: WatchFinding[], now = new Date(), unknownEmployers: Set<string> = new Set()): WatchFinding | null {
  const ref = usableRef(normRef(c.reference));
  const toks = titleWords(c.title);
  const cComp = unknownEmployers.has(c.company) ? '' : c.company;
  const cGeneric = genericTitle(c.title, c.company);
  for (const f of pool) {
    if (f.duplicate_of) continue;
    if ((f.key ?? f.url) === c.key) continue;
    const age = dayDiff(f.first_seen_at, now.toISOString());
    if (age != null && age > DUP_WINDOW_DAYS) continue;
    const fRef = usableRef(normRef(f.reference ?? ''));
    if (ref && fRef) {
      if (ref === fRef) return f;
      continue; // two different references: two different notices, whatever the titles
    }
    const ft = titleWords(f.title);
    if (toks.size < 2 || ft.size < 2) continue;
    if (cGeneric || genericTitle(f.title, f.company)) continue;
    const sim = jaccard(toks, ft);
    if (sim < DUP_TITLE_MIN && !nearlyContained(toks, ft)) continue;
    const fComp = unknownEmployers.has(f.company) ? '' : f.company;
    const sameDeadline = !!c.deadline && !!f.deadline && c.deadline === f.deadline;
    const sameEmployer = !!cComp && !!fComp && sameEmployerName(cComp, fComp);
    const bothUnknown = !employerTokens(cComp).size && !employerTokens(fComp).size;
    if (c.site_id === f.site_id) {
      if (sim < DUP_TITLE_MIN) continue;
      if (differentPlaces(c.location, f.location) || differsInKind(toks, ft)) continue;
      // public sector, events: one title can be several vacancies (grades) or dates, only the reference says « same »
      if (c.strict) continue;
      // without a publication date (LinkedIn, Indeed, Greenhouse…), the day the posting was first seen stands in:
      // job boards re-list the same posting under a new id every few days
      const close = dayDiff(c.posted_at ?? c.seen_at ?? now.toISOString(), f.posted_at ?? f.first_seen_at);
      if (sameDeadline || (close != null && close <= SAME_SITE_POSTED_DAYS && (sameEmployer || bothUnknown))) return f;
      continue;
    }
    if (c.deadline && f.deadline && c.deadline !== f.deadline) continue;
    if (differsInKind(toks, ft)) continue;
    if (sameEmployer) return f;
    if (sameDeadline && sim >= DUP_TITLE_MIN) return f;
  }
  return null;
}

const REPEAT_RECENT_DAYS = 30;

/**
 * Duplicates among findings already recorded (left by an older, stricter rule or by two runs of the triage): pairs
 * { id, dup_of }. The posting kept is the one with an application, then the one that fits, then the first seen;
 * a finding with an application is never hidden. Only findings seen in the last 30 days are looked at.
 */
export function findRepeats(
  findings: WatchFinding[],
  now = new Date(),
  unknownEmployers: Set<string> = new Set(),
  strictSites: Set<string> = new Set(),
): Array<{ id: string; dup_of: string }> {
  const nowMs = now.getTime();
  const ageDays = (f: WatchFinding) => (nowMs - new Date(f.first_seen_at).getTime()) / 86_400_000;
  const rank = (f: WatchFinding) => (f.job_id ? 0 : f.decision === 'match' && f.status !== 'ignored' ? 1 : f.decision === 'match' ? 2 : 3);
  const pool = findings
    .filter((f) => !f.duplicate_of && ageDays(f) <= DUP_WINDOW_DAYS)
    .sort((a, b) => rank(a) - rank(b) || a.first_seen_at.localeCompare(b.first_seen_at));
  const byWord = new Map<string, WatchFinding[]>();
  const out: Array<{ id: string; dup_of: string }> = [];
  for (const f of pool) {
    const words = titleWords(f.title);
    if (!f.job_id && ageDays(f) <= REPEAT_RECENT_DAYS && words.size >= 2) {
      const seen = new Set<WatchFinding>();
      for (const w of words) for (const k of byWord.get(w) ?? []) seen.add(k);
      const dup = seen.size
        ? findDuplicate(
            { key: f.key ?? f.url, site_id: f.site_id, title: f.title, company: f.company, reference: f.reference ?? '', deadline: f.deadline ?? null, posted_at: f.posted_at, location: f.location, seen_at: f.first_seen_at, strict: strictSites.has(f.site_id) },
            [...seen],
            now,
            unknownEmployers,
          )
        : null;
      if (dup) {
        out.push({ id: f.id, dup_of: dup.id });
        continue;
      }
    }
    for (const w of words) byWord.set(w, [...(byWord.get(w) ?? []), f]);
  }
  return out;
}
