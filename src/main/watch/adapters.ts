// Listing adapters that need no Electron: RSS 2.0 feeds and Workday career sites (public JSON API).
// The 'generic' adapter (hidden BrowserWindow) lives in ./generic.ts so this file stays testable with plain Node.

export interface ListingItem {
  url: string;
  title: string;
  company: string;            // '' when the source does not say (the caller falls back to the site name)
  location: string;
  posted_at: string | null;   // ISO date (YYYY-MM-DD) or null
  snippet: string;            // plain text, 400 chars max
  key?: string;               // identity when several rows of a listing share one link (url + row title)
  deadline?: string | null;   // application deadline (ISO) when the listing states it
  grade?: string;             // grade / function group when the listing states it (AD 7, FG IV…)
  contract?: string;          // contract type when the listing states it
  reference?: string;         // reference of the notice when the listing states it
}


export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 25_000;
const WORKDAY_PAGE = 20;
const WORKDAY_MAX = 200;

// ---------------------------------------------------------------------------------------------- helpers

/**
 * Job boards that link one posting through many tracking URLs (sponsored / organic / search position): one URL per
 * posting id, so it is seen once. Indeed: the `jk` (or `vjk`) parameter on any path (/viewjob, /rc/clk, /pagead/clk);
 * LinkedIn: the numeric id of /jobs/view/<slug>-<id> (or `currentJobId`). Null for other sites.
 */
function jobBoardCanonical(url: URL): string | null {
  const host = url.hostname;
  if (/(^|\.)indeed\.[a-z.]+$/.test(host)) {
    const jk = url.searchParams.get('jk') ?? url.searchParams.get('vjk');
    if (jk && /^[0-9a-f]{8,32}$/i.test(jk)) return `https://${host}/viewjob?jk=${jk.toLowerCase()}`;
    return null;
  }
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const m = url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})\/?$/) ?? url.pathname.match(/\/jobs\/view\/(\d{6,})/);
    const id = m?.[1] ?? url.searchParams.get('currentJobId');
    if (id && /^\d{6,}$/.test(id)) return `https://linkedin.com/jobs/view/${id}`;
    return null;
  }
  return null;
}

/**
 * Canonical form used to decide whether a posting was already seen: https, lower-case host without www,
 * no hash, no tracking parameters (utm_*, fbclid, gclid, mc_*), sorted query, no trailing slash.
 */
export function normalizeUrl(u: string): string {
  const s = (u ?? '').trim();
  if (!s) return '';
  try {
    const url = new URL(s);
    // only web postings: an application scheme (souffleur:, file:, javascript:…) found on a page is never kept
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.protocol = 'https:';
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    const board = jobBoardCanonical(url);
    if (board) return board;
    for (const k of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(k)) url.searchParams.delete(k);
    url.searchParams.sort();
    return url.toString().replace(/\?$/, '').replace(/\/+$/, '');
  } catch {
    if (!/^https?:\/\//i.test(s)) return '';
    return s.replace(/#.*$/, '').replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ocirc: 'ô', ecirc: 'ê', icirc: 'î', ucirc: 'û', euml: 'ë', iuml: 'ï', uuml: 'ü', ugrave: 'ù', acirc: 'â', ndash: '–', mdash: '—', laquo: '«', raquo: '»', deg: '°', euro: '€' };

/** String.fromCodePoint lève une erreur hors plage : une entité mal formée ne doit pas faire perdre tout le flux. */
function codePoint(n: number, raw: string): string {
  return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m: string, h: string) => codePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m: string, d: string) => codePoint(parseInt(d, 10), m))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

/** HTML → readable text: drops script/style/nav/header/footer/aside, keeps line breaks on block boundaries. */
export function htmlToText(html: string): string {
  let s = html ?? '';
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|noscript|svg|nav|header|footer|aside|iframe|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol|table|blockquote|dd|dt)>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '• ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t ]+/g, ' ');
  s = s.replace(/ *\n */g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** Text of the main content of an HTML page (main / article / role=main, else body), ready for a prompt. */
export function mainContentText(html: string, maxChars = 25_000): string {
  const pick = (re: RegExp) => {
    const m = html.match(re);
    return m ? m[0] : null;
  };
  const region = pick(/<main\b[\s\S]*?<\/main>/i) ?? pick(/<[a-z]+\b[^>]*role=["']main["'][\s\S]*?<\/(?:div|section)>\s*(?=<footer|<\/body)/i) ?? pick(/<article\b[\s\S]*?<\/article>/i) ?? pick(/<body\b[\s\S]*?<\/body>/i) ?? html;
  let text = htmlToText(region);
  const qui = text.search(/Qui recrute/i);
  if (qui > 0) text = text.slice(qui);
  return text.slice(0, maxChars);
}

export async function fetchText(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; text: string; url: string }> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8', ...(init.headers ?? {}) },
    body: init.body,
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} sur ${url.slice(0, 120)}`);
  return { status: res.status, text, url: res.url || url };
}

export function toIsoDate(s: string | null | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

// ---------------------------------------------------------------------------------------------- RSS

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  let v = m[1].trim();
  const cdata = v.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) v = cdata[1];
  return v.trim();
}

/** "Qui recrute ? L’ALIA (Autorité…) est un établissement…" → "L’ALIA" ; '' when the pattern is absent. */
export function companyFromDescription(text: string): string {
  const m = text.match(/Qui recrute\s*\?\s*([^\n]+)/i);
  if (!m) return '';
  let s = m[1].trim();
  s = s.split(/\s(?:est|sont|recherche|recrute|souhaite|propose|a pour)\s/i)[0];
  s = s.split(/\s[–—-]\s|\s\(|,\s|\.\s|\s:|Ressources Humaines|Service du personnel|E-mail|Tél/i)[0];
  // "Centre pour le développement moteur et corporelDario DA SILVA" → the contact person's name is glued to the recruiter
  s = s.replace(/([a-zéèêàçôû])(?:[A-ZÉ][a-zéèêàçôû-]+\s)+[A-ZÉ]{2,}.*$/, '$1');
  s = s.replace(/[.,;:]$/, '').trim();
  return s.length > 80 ? '' : s;
}

/** <category domain="X">value</category> pairs of an RSS item (EU Careers puts City, Grade, Contract type… there). */
export function rssCategories(block: string): Array<{ domain: string; value: string }> {
  const out: Array<{ domain: string; value: string }> = [];
  const re = /<category\b([^>]*)>([\s\S]*?)<\/category>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const domain = decodeEntities((m[1].match(/domain=["']([^"']*)["']/i) ?? [])[1] ?? '').trim();
    let v = m[2].trim();
    const cdata = v.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
    if (cdata) v = cdata[1];
    v = htmlToText(decodeEntities(v));
    if (v) out.push({ domain, value: v });
  }
  return out;
}

/** A title that is only a reference code (« SANTE/COM/2026/2223 ») says nothing about the job. */
export function isReferenceOnly(title: string): boolean {
  return /^[A-Z0-9][A-Z0-9/._ -]{3,40}$/.test(title.trim()) && /\d/.test(title) && !/\s[a-z]/.test(title);
}

/** Absolute web URL of a feed link: relative ('/jobs/1'), protocol-relative ('//site.fr/…') or schemeless ('www.site.fr/…'). */
export function resolveFeedLink(link: string, baseUrl?: string): string {
  const s = (link ?? '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:/i.test(s)) return ''; // application scheme (souffleur:, javascript:…)
  if (/^https?:\/\//i.test(s)) return s;
  // 'www.site.fr/job' (or 'site.fr/job' without a base to resolve against) is a host, not a relative path
  if (/^www\./i.test(s) || (!baseUrl && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/|$)/i.test(s))) return `https://${s}`;
  if (baseUrl) {
    try {
      return new URL(s, baseUrl).toString();
    } catch {
      /* invalid base: dropped below */
    }
  }
  return s.startsWith('//') ? `https:${s}` : s;
}

export function parseRss(xml: string, baseUrl?: string): ListingItem[] {
  const items: ListingItem[] = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const block = m[1];
    // <guid> is a fallback only when it is a real URL (isPermaLink="false" guids are opaque ids)
    const guid = decodeEntities(tag(block, 'guid'));
    const link = decodeEntities(tag(block, 'link')) || (/^https?:\/\//i.test(guid) ? guid : '');
    let title = htmlToText(decodeEntities(tag(block, 'title')));
    if (!link || !title) continue;
    const descText = htmlToText(decodeEntities(tag(block, 'description')));
    const cats = rssCategories(block);
    const cat = (re2: RegExp) => cats.filter((c) => re2.test(c.domain)).map((c) => c.value);
    const city = cat(/^(city|location|lieu|ville|country|pays)$/i);
    const grades = cat(/^grade|grade$/i);
    const contract = cat(/contract|contrat/i)[0] ?? '';
    const employer = cat(/institution|agency|employer|organisation|organization|corporate-body/i);
    const standardTitle = cat(/job title/i)[0] ?? '';
    let reference = '';
    if (isReferenceOnly(title)) {
      reference = title;
      if (standardTitle) title = standardTitle;
    }
    const facts = [grades.length ? `Grade : ${grades.join(' – ')}` : '', contract ? `Contrat : ${contract}` : '', reference ? `Réf. ${reference}` : ''].filter(Boolean).join(' · ');
    items.push({
      url: normalizeUrl(resolveFeedLink(link, baseUrl)),
      title,
      company: employer.find((e) => !/directorate|direction/i.test(e)) ?? employer[0] ?? companyFromDescription(descText),
      location: city.join(', '),
      posted_at: toIsoDate(tag(block, 'pubDate') || tag(block, 'dc:date')),
      snippet: clip(facts ? `${facts} — ${descText}` : descText, 400),
      ...(grades.length ? { grade: grades.join(' – ') } : {}),
      ...(contract ? { contract } : {}),
      ...(reference ? { reference } : {}),
    });
  }
  return items;
}

export async function fetchRss(url: string): Promise<ListingItem[]> {
  const { text } = await fetchText(url, { headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
  if (!/<rss\b|<feed\b|<item\b/i.test(text)) throw new Error('La réponse n’est pas un flux RSS (page HTML ou vérification anti-robot ?)');
  return parseRss(text, url);
}

/** Detail page of an RSS item: main content as text (certaines pages publiques répondent to a browser User-Agent). */
export async function fetchRssDetail(url: string): Promise<string> {
  const { text } = await fetchText(normalizeUrl(url), { headers: { Accept: 'text/html,application/xhtml+xml' } });
  return mainContentText(text);
}

// ---------------------------------------------------------------------------------------------- Workday

export interface WorkdayTarget {
  host: string;      // exemple.wd3.myworkdayjobs.com
  tenant: string;    // exemple
  site: string;      // Global_Experienced_Careers
  locale: string;    // '' or 'en-US'
  searchText: string;
  facets?: Record<string, string[]>; // other query parameters of the search page (Workday facets: locationMainGroup…)
}

/** "https://<tenant>.wd<N>.myworkdayjobs.com/[<locale>/]<site>?q=<text>" → tenant, site, searchText. */
export function parseWorkdayUrl(url: string): WorkdayTarget {
  const u = new URL(url);
  const host = u.host;
  const tenant = host.split('.')[0];
  const segs = u.pathname.split('/').filter(Boolean);
  let locale = '';
  if (segs[0] && /^[a-z]{2}-[A-Z]{2}$/.test(segs[0])) locale = segs.shift() as string;
  const site = segs[0];
  if (!/myworkdayjobs\.com$/i.test(host) || !site) throw new Error('URL Workday non reconnue (attendu : https://<tenant>.wd<N>.myworkdayjobs.com/<site>?q=…)');
  // the other query parameters of a filtered search page (locationMainGroup, locationCountry, jobFamilyGroup…) are
  // Workday facets: passed to the API as they are
  const facets: Record<string, string[]> = {};
  for (const k of new Set(u.searchParams.keys())) if (k !== 'q' && !/^(utm_|source$|lang$)/i.test(k)) facets[k] = u.searchParams.getAll(k);
  return { host, tenant, site, locale, searchText: u.searchParams.get('q') ?? '', facets };
}

/** "Posted 2 Days Ago" / "Posted Today" / "Posted Yesterday" / "Posted 30+ Days Ago" → ISO date (approximate). */
export function postedOnToIso(postedOn: string | undefined, now = new Date()): string | null {
  if (!postedOn) return null;
  const s = postedOn.toLowerCase();
  const d = new Date(now);
  if (/today|aujourd/.test(s)) return d.toISOString().slice(0, 10);
  if (/yesterday|hier/.test(s)) {
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  const m = s.match(/(\d+)\+?\s*(day|jour)/);
  if (m) {
    d.setDate(d.getDate() - parseInt(m[1], 10));
    return d.toISOString().slice(0, 10);
  }
  return toIsoDate(postedOn);
}

interface WorkdayPosting {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
}

export function workdayPublicUrl(t: WorkdayTarget, externalPath: string): string {
  const prefix = t.locale ? `/${t.locale}/${t.site}` : `/${t.site}`;
  return `https://${t.host}${prefix}${externalPath}`;
}

export async function fetchWorkday(url: string, maxItems = WORKDAY_MAX): Promise<ListingItem[]> {
  const t = parseWorkdayUrl(url);
  const api = `https://${t.host}/wday/cxs/${t.tenant}/${t.site}/jobs`;
  const items: ListingItem[] = [];
  let total = Infinity;
  for (let offset = 0; offset < Math.min(total, maxItems); offset += WORKDAY_PAGE) {
    const { text } = await fetchText(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ appliedFacets: t.facets ?? {}, limit: WORKDAY_PAGE, offset, searchText: t.searchText }),
    });
    const data = JSON.parse(text) as { total?: number; jobPostings?: WorkdayPosting[] };
    // certains sites ne donnent `total` que sur la première page (0 ensuite) : on garde celui de la première page,
    // la boucle s'arrête de toute façon sur une page incomplète
    if (offset === 0) total = typeof data.total === 'number' ? data.total : 0;
    else if (typeof data.total === 'number' && data.total > 0) total = data.total;
    const page = data.jobPostings ?? [];
    for (const p of page) {
      if (!p.externalPath || !p.title) continue;
      items.push({
        url: normalizeUrl(workdayPublicUrl(t, p.externalPath)),
        title: p.title.trim(),
        company: '',
        location: (p.locationsText ?? '').trim(),
        posted_at: postedOnToIso(p.postedOn),
        snippet: clip([p.locationsText, p.postedOn, ...(p.bulletFields ?? [])].filter(Boolean).join(' · '), 400),
      });
    }
    if (page.length < WORKDAY_PAGE) break;
  }
  return items;
}

/** Full posting text from the public job URL (https://<host>/[<locale>/]<site>/job/...). */
export async function fetchWorkdayDetail(url: string): Promise<string> {
  const t = parseWorkdayUrl(url);
  const u = new URL(url);
  const segs = u.pathname.split('/').filter(Boolean);
  if (t.locale) segs.shift();
  segs.shift(); // site
  const externalPath = '/' + segs.join('/');
  const api = `https://${t.host}/wday/cxs/${t.tenant}/${t.site}${externalPath}`;
  const { text } = await fetchText(api, { headers: { Accept: 'application/json' } });
  const data = JSON.parse(text) as { jobPostingInfo?: { title?: string; location?: string; postedOn?: string; timeType?: string; jobDescription?: string; externalUrl?: string; startDate?: string } };
  const info = data.jobPostingInfo;
  if (!info) throw new Error('Réponse Workday sans jobPostingInfo');
  const head = [info.title, info.location ? `Lieu : ${info.location}` : '', info.timeType ? `Temps de travail : ${info.timeType}` : '', info.postedOn ? `Publiée : ${info.postedOn}` : ''].filter(Boolean).join('\n');
  return `${head}\n\n${htmlToText(info.jobDescription ?? '')}`.trim().slice(0, 25_000);
}

// ---------------------------------------------------------------------------------------------- Eightfold

const EIGHTFOLD_PAGE = 10;
const EIGHTFOLD_MAX = 100;

/** Eightfold career sites (https://<host>/careers?location=…&domain=…): the cards are not links, the list comes from the public JSON API. */
export function isEightfoldUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return /^\/careers(\/job\/\d+)?\/?$/.test(u.pathname) && (u.searchParams.has('domain') || u.searchParams.has('pid') || /\/careers\/job\/\d+/.test(u.pathname) || /eightfold\.ai$/i.test(u.hostname));
  } catch {
    return false;
  }
}

interface EightfoldPosition {
  id?: number | string;
  name?: string;
  location?: string;
  locations?: string[];
  department?: string | null;
  business_unit?: string | null;
  t_create?: number;
  canonicalPositionUrl?: string;
  job_description?: string;
}

export async function fetchEightfold(url: string, maxItems = EIGHTFOLD_MAX): Promise<ListingItem[]> {
  const u = new URL(url);
  const items: ListingItem[] = [];
  let total = Infinity;
  for (let start = 0; start < Math.min(total, maxItems); start += EIGHTFOLD_PAGE) {
    const api = new URL(`${u.origin}/api/apply/v2/jobs`);
    for (const [k, v] of u.searchParams) if (k !== 'pid' && k !== 'start' && k !== 'num') api.searchParams.set(k, v);
    if (!api.searchParams.has('sort_by')) api.searchParams.set('sort_by', 'timestamp');
    api.searchParams.set('start', String(start));
    api.searchParams.set('num', String(EIGHTFOLD_PAGE));
    const { text } = await fetchText(api.toString(), { headers: { Accept: 'application/json' } });
    const data = JSON.parse(text) as { count?: number; positions?: EightfoldPosition[] };
    if (start === 0) total = typeof data.count === 'number' ? data.count : 0;
    const page = data.positions ?? [];
    for (const p of page) {
      if (p.id == null || !p.name) continue;
      const location = (p.locations?.length ? p.locations.join(' ; ') : p.location ?? '').trim();
      const posted = typeof p.t_create === 'number' ? new Date(p.t_create * 1000).toISOString().slice(0, 10) : null;
      items.push({
        url: normalizeUrl(p.canonicalPositionUrl || `${u.origin}/careers/job/${p.id}`),
        title: p.name.trim(),
        company: '',
        location,
        posted_at: posted,
        snippet: clip([location, p.department, p.business_unit].filter(Boolean).join(' · '), 400),
      });
    }
    if (page.length < EIGHTFOLD_PAGE) break;
  }
  return items;
}

/** Full posting text from an Eightfold job link (…/careers/job/<id> or …/careers?pid=<id>). */
export async function fetchEightfoldDetail(url: string): Promise<string> {
  const u = new URL(url);
  const id = u.pathname.match(/\/careers\/job\/(\d+)/)?.[1] ?? u.searchParams.get('pid');
  if (!id || !/^\d+$/.test(id)) throw new Error('Lien Eightfold non reconnu (attendu : …/careers/job/<id> ou …/careers?pid=<id>)');
  const api = new URL(`${u.origin}/api/apply/v2/jobs/${id}`);
  const domain = u.searchParams.get('domain');
  if (domain) api.searchParams.set('domain', domain);
  const { text } = await fetchText(api.toString(), { headers: { Accept: 'application/json' } });
  const p = JSON.parse(text) as EightfoldPosition & { display_job_id?: string };
  if (!p.name) throw new Error('Réponse Eightfold sans intitulé de poste');
  const location = (p.locations?.length ? p.locations.join(' ; ') : p.location ?? '').trim();
  const head = [p.name, location ? `Lieu : ${location}` : '', [p.department, p.business_unit].filter(Boolean).join(' · '), p.display_job_id ? `Référence : ${p.display_job_id}` : ''].filter(Boolean).join('\n');
  return `${head}\n\n${htmlToText(p.job_description ?? '')}`.trim().slice(0, 25_000);
}

// ---------------------------------------------------------------------------------------------- dispatch (non-Electron kinds)

export async function fetchListingPlain(kind: 'rss' | 'workday' | 'eightfold', url: string): Promise<ListingItem[]> {
  return kind === 'rss' ? fetchRss(url) : kind === 'eightfold' ? fetchEightfold(url) : fetchWorkday(url);
}

export async function fetchDetailPlain(kind: 'rss' | 'workday' | 'eightfold', url: string): Promise<string> {
  return kind === 'rss' ? fetchRssDetail(url) : kind === 'eightfold' ? fetchEightfoldDetail(url) : fetchWorkdayDetail(url);
}
