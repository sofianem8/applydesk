// 'generic' adapter: a hidden BrowserWindow renders the page (sites whose job list is built client-side,
// e.g. SuccessFactors), then the DOM is read. Never tries to solve or bypass an anti-robot check: the
// user passes it himself once in a visible window sharing the same session (openSiteWindow).
import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { normalizeUrl, type ListingItem } from './adapters';
import { extractDeadline, extractReference, parseDateLoose } from './dedup';

export const WATCH_PARTITION = 'persist:applydesk-watch';
export const CHALLENGE_MESSAGE = 'Vérification anti-robot : ouvre le site une fois via « Ouvrir dans l’app » puis relance';

const TOTAL_TIMEOUT_MS = 15_000;
const SETTLE_MS = 3_000;
const MAX_LINKS = 150;
const JOB_LINK_RE = /\/job\/|\/jobs\/|\/offre|\/poste|\/emploi|[?&]jobId=|\/position/i;
const GENERIC_LINK_TEXT = /^(read more|more|more info|details?|view( job| offer| details)?|apply( now)?|voir( l.offre| le poste| plus)?|en savoir plus|lire la suite|postuler|consulter|stellenangebot anzeigen|mehr( erfahren)?|details anzeigen|>|»)\s*[»>]?$/i;
const CHALLENGE_RE = /challenge|captcha|Friendly Captcha|vérification|Just a moment/i;

interface PageSnapshot {
  title: string;
  url: string;
  text: string;
  links: Array<{ href: string; text: string; context?: string; time?: string }>;
}

// For each link, the text of its row / card (table row, list item, article…) and the first <time datetime> in it:
// listings of competitions put grade, place and deadline next to the title.
const snapshotScript = (allowExternal: boolean) => `(() => {
  const ALLOW_EXTERNAL = ${allowExternal ? 'true' : 'false'};
  const origin = location.origin;
  const clean = (s) => (s || '').trim().replace(/\\s+/g, ' ');
  const links = [...document.querySelectorAll('a[href]')]
    .map((a) => {
      let row = a.closest('tr, li, article, [class*="card"], [class*="item"], [class*="result"], [class*="views-row"]') || (a.parentElement && a.parentElement.parentElement);
      // grow to the parent while it still holds a single posting (one heading, at most two distinct links):
      // the deadline / employer block often sits next to the title block
      const single = (el) => el.querySelectorAll('h1, h2, h3, h4').length <= 1 && new Set([...el.querySelectorAll('a[href]')].map((x) => x.href)).size <= 2;
      while (row && row.tagName !== 'TR' && row.parentElement && row.parentElement !== document.body && single(row.parentElement) && (row.parentElement.innerText || '').length <= 2500) row = row.parentElement;
      // visible text first; collapsed blocks (« more details ») are only in textContent
      const shownText = row ? clean(row.innerText) : '';
      const allText = row ? clean(row.textContent) : '';
      const rowText = allText.length > shownText.length + 20 && allText.length <= 2500 ? allText : shownText || allText;
      const t = row ? row.querySelector('time[datetime]') : null;
      return { href: a.href, text: clean(a.innerText || a.textContent).slice(0, 300), context: rowText.length <= 2500 ? rowText.slice(0, 1500) : '', time: t ? t.getAttribute('datetime') || '' : '' };
    })
    // other domains only when the site gives its own link pattern (job boards hosted elsewhere)
    .filter((l) => (l.href.startsWith(origin) || (ALLOW_EXTERNAL && /^https?:/.test(l.href))) && l.text.length >= 3);
  return { title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').slice(0, 20000), links };
})()`;

const DETAIL_SCRIPT = `(() => ({ title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').trim().slice(0, 25000), links: [] }))()`;

/** The default UA minus the Electron / app tokens, so the hidden and visible windows look like the same browser. */
function browserUa(win: BrowserWindow): string {
  return win.webContents.userAgent.replace(/\s?Electron\/\S+/i, '').replace(/\s?applydesk\/\S+/i, '');
}

// Pages of arbitrary career sites (and their ads in iframes) run in this session: they must never hand a link to
// the OS (souffleur:// would start a call with audio and screen capture), nor reach the microphone or the screen.
// Electron grants 'openExternal' when no handler is set, so the handlers are always installed.
export const WATCH_DENIED_PERMISSIONS = new Set<string>(['openExternal', 'media', 'display-capture', 'geolocation', 'notifications', 'midi', 'midiSysex', 'hid', 'serial', 'usb', 'clipboard-read', 'idle-detection', 'fileSystem', 'window-management']);
const hardened = new WeakSet<Session>();

/** Refuses the dangerous permissions in a session (request and check), once per session. */
export function denyDangerousPermissions(ses: Session): void {
  if (hardened.has(ses)) return;
  hardened.add(ses);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(!WATCH_DENIED_PERMISSIONS.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => !WATCH_DENIED_PERMISSIONS.has(permission));
}

function watchSession(): Session {
  const ses = session.fromPartition(WATCH_PARTITION);
  denyDangerousPermissions(ses);
  return ses;
}

const isWebUrl = (u: string): boolean => /^https?:/i.test(u) || /^about:blank/i.test(u);

/** Only http(s) navigations in a watch window (main frame and sub-frames), never a new window. */
function guardContents(wc: WebContents): void {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => {
    if (!isWebUrl(e.url)) e.preventDefault();
  });
  wc.on('will-frame-navigate', (e) => {
    if (!isWebUrl(e.url)) e.preventDefault();
  });
  wc.on('will-redirect', (e) => {
    if (!isWebUrl(e.url)) e.preventDefault();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function snapshot(url: string, script: string): Promise<PageSnapshot> {
  watchSession();
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: { partition: WATCH_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, images: false },
  });
  const started = Date.now();
  // did-fail-load also fires for blocked sub-frames (ads, analytics): only a main-frame failure ends the wait
  let resolveLoaded: () => void = () => undefined;
  const onFail = (_e: unknown, _code: number, _desc: string, _url: string, isMainFrame: boolean) => {
    if (isMainFrame) resolveLoaded();
  };
  try {
    win.webContents.setUserAgent(browserUa(win));
    guardContents(win.webContents);
    const loaded = new Promise<void>((resolve) => {
      resolveLoaded = () => {
        win.webContents.off('did-fail-load', onFail);
        resolve();
      };
      win.webContents.once('did-finish-load', () => resolveLoaded()); // a soft failure still leaves a page to inspect
      win.webContents.on('did-fail-load', onFail);
    });
    const timeout = sleep(TOTAL_TIMEOUT_MS).then(() => {
      throw new Error('Délai dépassé : la page ne s’est pas chargée en 15 s');
    });
    await Promise.race([Promise.all([win.loadURL(url).catch(() => undefined), loaded]), timeout]);
    const remaining = TOTAL_TIMEOUT_MS - (Date.now() - started);
    await sleep(Math.max(500, Math.min(SETTLE_MS, remaining)));
    if (win.isDestroyed()) throw new Error('Fenêtre fermée pendant le chargement');
    const snap = (await win.webContents.executeJavaScript(script, true)) as PageSnapshot;
    return { title: snap?.title ?? '', url: snap?.url ?? url, text: snap?.text ?? '', links: Array.isArray(snap?.links) ? snap.links : [] };
  } finally {
    if (!win.isDestroyed()) {
      win.webContents.off('did-fail-load', onFail);
      win.destroy();
    }
  }
}

export function looksLikeChallenge(snap: PageSnapshot, jobLinks: number): boolean {
  return jobLinks === 0 && (CHALLENGE_RE.test(snap.title) || CHALLENGE_RE.test(snap.text.slice(0, 4000)));
}

function linkRegex(pattern: string | undefined): RegExp {
  if (pattern && pattern.trim()) {
    try {
      return new RegExp(pattern.trim(), 'i');
    } catch {
      /* invalid pattern: default rule */
    }
  }
  return JOB_LINK_RE;
}

export function pickJobLinks(snap: PageSnapshot, listingUrl: string, pattern?: string): ListingItem[] {
  const re = linkRegex(pattern);
  const listing = normalizeUrl(listingUrl);
  const byRow = new Map<string, ListingItem>();
  for (const l of snap.links) {
    if (!re.test(l.href)) continue;
    const url = normalizeUrl(l.href);
    if (!url || url === listing) continue;
    const context = (l.context ?? '').trim();
    // the title link and the « Apply » button of one row point to the same place: one posting, keep the better title.
    // Several ROWS sharing one link (one notice, several language versions…) stay distinct postings.
    const rowId = context ? `${url}|${context}` : url;
    const generic = GENERIC_LINK_TEXT.test(l.text);
    if (generic && !context) continue;
    let rest = context && context !== l.text ? context.replace(l.text, ' ').replace(/\s+/g, ' ').trim() : '';
    // a whole card as link (title + reference + deadline…) or a « Read more » link: the title comes from the card
    let title = l.text;
    if (generic) {
      title = rest.slice(0, 140);
      rest = rest.slice(140);
    } else if (title.length > 120) {
      rest = `${title.slice(120)} ${rest}`.trim();
      title = title.slice(0, 120).replace(/\s+\S*$/, '') + '…';
    }
    if (title.length < 6) continue;
    const prev = byRow.get(rowId);
    if (prev && (generic || prev.title.length >= title.length)) continue;
    const full = `${l.text} ${context}`;
    const deadline = (l.time ? parseDateLoose(l.time) : null) ?? extractDeadline(full);
    const reference = extractReference(full);
    byRow.set(rowId, { url, key: `${url}#${title.toLowerCase()}`, title, company: '', location: '', posted_at: null, snippet: rest.slice(0, 400), ...(deadline ? { deadline } : {}), ...(reference ? { reference } : {}) });
    if (byRow.size >= MAX_LINKS) break;
  }
  const items = [...byRow.values()];
  // a link that appears once keeps the plain URL as identity (stable across versions of the app)
  const perUrl = new Map<string, number>();
  for (const it of items) perUrl.set(it.url, (perUrl.get(it.url) ?? 0) + 1);
  for (const it of items) if (perUrl.get(it.url) === 1) it.key = it.url;
  return items;
}

/** Listing of a generic site; `challenge` is true when a human check blocks the page (no job links). */
export async function fetchGenericListing(url: string, pattern?: string): Promise<{ items: ListingItem[]; challenge: boolean }> {
  const snap = await snapshot(url, snapshotScript(!!pattern?.trim()));
  const items = pickJobLinks(snap, url, pattern);
  return { items, challenge: looksLikeChallenge(snap, items.length) };
}

/** Main text of a posting page rendered in the hidden window. */
export async function fetchGenericDetail(url: string): Promise<string> {
  return (await fetchGenericPage(url)).text;
}

/** Title, final URL and main text of a page rendered in the hidden window (throws CHALLENGE_MESSAGE on a human check). */
export async function fetchGenericPage(url: string): Promise<{ title: string; url: string; text: string }> {
  const snap = await snapshot(url, DETAIL_SCRIPT);
  if (looksLikeChallenge(snap, 0) && snap.text.length < 1500) throw new Error(CHALLENGE_MESSAGE);
  return { title: snap.title, url: snap.url, text: snap.text };
}

let visible: BrowserWindow | null = null;

/** Visible window on the same session: the user passes the human check once, cookies persist for the hidden window. */
export function openSiteWindow(url: string, title: string): void {
  if (!/^https?:/i.test(url)) return;
  watchSession();
  if (visible && !visible.isDestroyed()) {
    visible.focus();
    void visible.loadURL(url);
    return;
  }
  visible = new BrowserWindow({
    width: 1100,
    height: 800,
    title: `${title} — ApplyDesk`,
    webPreferences: { partition: WATCH_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  visible.webContents.setUserAgent(browserUa(visible));
  guardContents(visible.webContents);
  visible.on('closed', () => {
    visible = null;
  });
  void visible.loadURL(url);
}
