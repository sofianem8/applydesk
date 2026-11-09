// 'generic' adapter: a hidden BrowserWindow renders the page (sites whose job list is built client-side,
// e.g. SuccessFactors), then the DOM is read. Never tries to solve or bypass an anti-robot check: the
// user passes it himself once in a visible window sharing the same session (openSiteWindow).
import { BrowserWindow } from 'electron';
import { normalizeUrl, type ListingItem } from './adapters';

export const WATCH_PARTITION = 'persist:boussole-watch';
export const CHALLENGE_MESSAGE = 'Vérification anti-robot : ouvre le site une fois via « Ouvrir dans l’app » puis relance';

const TOTAL_TIMEOUT_MS = 15_000;
const SETTLE_MS = 3_000;
const MAX_LINKS = 150;
const JOB_LINK_RE = /\/job\/|\/jobs\/|\/offre|\/poste|\/emploi|[?&]jobId=|\/position/i;
const CHALLENGE_RE = /challenge|captcha|Friendly Captcha|vérification|Just a moment/i;

interface PageSnapshot {
  title: string;
  url: string;
  text: string;
  links: Array<{ href: string; text: string }>;
}

const SNAPSHOT_SCRIPT = `(() => {
  const origin = location.origin;
  const links = [...document.querySelectorAll('a[href]')]
    .map((a) => ({ href: a.href, text: (a.innerText || a.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 160) }))
    .filter((l) => l.href.startsWith(origin) && l.text.length >= 6);
  return { title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').slice(0, 20000), links };
})()`;

const DETAIL_SCRIPT = `(() => ({ title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').trim().slice(0, 25000), links: [] }))()`;

/** The default UA minus the Electron / app tokens, so the hidden and visible windows look like the same browser. */
function browserUa(win: BrowserWindow): string {
  return win.webContents.userAgent.replace(/\s?Electron\/\S+/i, '').replace(/\s?boussole\/\S+/i, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function snapshot(url: string, script: string): Promise<PageSnapshot> {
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
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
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

export function pickJobLinks(snap: PageSnapshot, listingUrl: string): ListingItem[] {
  const seen = new Set<string>([normalizeUrl(listingUrl)]);
  const items: ListingItem[] = [];
  for (const l of snap.links) {
    if (!JOB_LINK_RE.test(l.href)) continue;
    const url = normalizeUrl(l.href);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    items.push({ url, title: l.text, company: '', location: '', posted_at: null, snippet: '' });
    if (items.length >= MAX_LINKS) break;
  }
  return items;
}

/** Listing of a generic site; `challenge` is true when a human check blocks the page (no job links). */
export async function fetchGenericListing(url: string): Promise<{ items: ListingItem[]; challenge: boolean }> {
  const snap = await snapshot(url, SNAPSHOT_SCRIPT);
  const items = pickJobLinks(snap, url);
  return { items, challenge: looksLikeChallenge(snap, items.length) };
}

/** Main text of a posting page rendered in the hidden window. */
export async function fetchGenericDetail(url: string): Promise<string> {
  const snap = await snapshot(url, DETAIL_SCRIPT);
  if (looksLikeChallenge(snap, 0) && snap.text.length < 1500) throw new Error(CHALLENGE_MESSAGE);
  return snap.text;
}

let visible: BrowserWindow | null = null;

/** Visible window on the same session: the user passes the human check once, cookies persist for the hidden window. */
export function openSiteWindow(url: string, title: string): void {
  if (visible && !visible.isDestroyed()) {
    visible.focus();
    void visible.loadURL(url);
    return;
  }
  visible = new BrowserWindow({
    width: 1100,
    height: 800,
    title: `${title} — Boussole`,
    webPreferences: { partition: WATCH_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  visible.webContents.setUserAgent(browserUa(visible));
  visible.on('closed', () => {
    visible = null;
  });
  void visible.loadURL(url);
}
