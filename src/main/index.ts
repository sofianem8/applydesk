import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { JOB_STATUS_LABELS } from '@shared/types';
import type { Job, ProfileInfo, ProfileSyncResult, Settings, WatchCriteria, WatchFinding, WatchSite } from '@shared/types';
import { askProfileQuestions, composeProfile, importProfileDocument, saveQuestionnaire } from './profile';
import { localDay, precisionLine, syncPrecisionSection } from './precisions';
import { createJobFromFinding, importJobFromUrl, runWatch, startWatchScheduler } from './watch';
import { denyDangerousPermissions } from './watch/generic';
import { startMailWatch } from './mail';
import { startExpress } from './express';
import { startApplyFeature } from './apply';
import { checkEnv, resetShellEnv } from './env';
import { killAllClaude } from './claude';
import { askJob, cancelAsk, cancelJob, evaluateJob, generateDocuments, prepareInterview } from './pipelines';
import { getJob, getSettings, getWatch, loadState, newId, onJobClosed, removeJob, setSettings, setWatch, upsertJob } from './store';
import { trashJobFolders } from './dossier';
import { writeTrackingNote } from './vault';
import { sendTestAlert } from './alert';
import { openSouffleur, souffleurAvailable, souffleurCalls } from './souffleur';

let win: BrowserWindow | null = null;

/** Seuls les liens web et mailto partent vers le système : un lien file:, smb: ou d'un schéma d'application venu d'une page ou d'une réponse du modèle n'est jamais ouvert. */
function openExternalSafe(url: string): void {
  // souffleur: is deliberately absent: it starts a call with audio and screen capture, so it only opens through the
  // dedicated souffleur:open IPC (Souffleur buttons of a job), never from a rendered link (posting, watch finding, model answer).
  if (typeof url === 'string' && /^(https?|mailto):/i.test(url)) void shell.openExternal(url).catch(() => undefined);
}

/** Fichiers que shell.openPath exécuterait au lieu de les afficher : jamais ouverts sur demande de l'interface (les chemins viennent en partie du modèle). */
const EXECUTABLE_EXT = /\.(app|command|tool|terminal|workflow|action|pkg|mpkg|dmg|jar|inetloc|fileloc|exe|bat|cmd)\/*$/i;

/** Écriture atomique (fichier temporaire puis renommage) : un arrêt en plein milieu ne laisse jamais une fiche tronquée. */
function writeFileAtomic(file: string, content: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.applydesk-tmp`);
  let mode: number | undefined;
  try {
    mode = fs.statSync(file).mode;
  } catch {
    /* nouveau fichier */
  }
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode });
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* rien à nettoyer */
    }
    throw e;
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    title: 'ApplyDesk',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    vibrancy: 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // Developer hook: APPLYDESK_CAPTURE=/path/out.png captures the window after load, then quits.
  const capture = process.env.APPLYDESK_CAPTURE;
  if (capture) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const img = await win!.webContents.capturePage();
          fs.writeFileSync(capture, img.toPNG());
        } finally {
          app.quit();
        }
      }, 2500);
    });
  }
  const devUrl = process.env.APPLYDESK_DEV_URL;
  if (devUrl) void win.loadURL(devUrl).catch((e) => console.error('Chargement de l’interface impossible :', e));
  else void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html')).catch((e) => console.error('Chargement de l’interface impossible :', e));
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  // La fenêtre principale expose l'API du preload : elle ne doit jamais naviguer vers une page externe
  // (un lien sans target dans du Markdown rendu suffirait). Les liens web partent dans le navigateur.
  const wc = win.webContents;
  wc.on('will-navigate', (e, url) => {
    let sameApp = false;
    try {
      const target = new URL(url);
      if (devUrl) sameApp = target.origin === new URL(devUrl).origin;
      else sameApp = target.protocol === 'file:' && target.pathname === new URL(wc.getURL()).pathname;
    } catch {
      sameApp = false;
    }
    if (sameApp) return;
    e.preventDefault();
    openExternalSafe(url);
  });
  // sub-frames (iframes of rendered content): never an application scheme such as souffleur:
  wc.on('will-frame-navigate', (e) => {
    if (e.isMainFrame) return;
    if (!/^(https?:|about:blank|data:|blob:|file:)/i.test(e.url)) e.preventDefault();
  });
  win.on('closed', () => {
    win = null;
  });
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: 'À propos de ApplyDesk' },
        { type: 'separator' },
        { label: 'Réglages…', accelerator: 'Cmd+,', click: () => win?.webContents.send('menu', 'settings') },
        { type: 'separator' },
        { role: 'hide', label: 'Masquer ApplyDesk' },
        { role: 'hideOthers', label: 'Masquer les autres' },
        { role: 'unhide', label: 'Tout afficher' },
        { type: 'separator' },
        { role: 'quit', label: 'Quitter ApplyDesk' },
      ],
    },
    {
      label: 'Fichier',
      submenu: [
        { label: 'Nouvelle annonce', accelerator: 'Cmd+N', click: () => win?.webContents.send('menu', 'new') },
        { type: 'separator' },
        { role: 'close', label: 'Fermer la fenêtre' },
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' },
        { role: 'redo', label: 'Rétablir' },
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Présentation',
      submenu: [
        { role: 'reload', label: 'Recharger' },
        { role: 'toggleDevTools', label: 'Outils de développement' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    { label: 'Fenêtre', submenu: [{ role: 'minimize', label: 'Réduire' }, { role: 'zoom', label: 'Zoom' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(): void {
  onJobClosed((job) => void trashJobFolders(getSettings(), job, 'close'));
  ipcMain.handle('state:get', () => loadState());
  ipcMain.handle('alert:test', (_e, s: Settings) => sendTestAlert(s));
  ipcMain.handle('settings:save', (_e, s: Settings) => {
    resetShellEnv();
    return setSettings(s);
  });
  ipcMain.handle('job:create', (_e, input: { posting: string; source_url?: string; title?: string; company?: string }) => {
    const now = new Date().toISOString();
    const job: Job = {
      id: newId(),
      created_at: now,
      updated_at: now,
      status: 'nouveau',
      title: input.title?.trim() ?? '',
      company: input.company?.trim() ?? '',
      source_url: input.source_url?.trim() ?? '',
      posting: input.posting ?? '',
      notes: '',
      evaluations: [],
      generations: [],
      reading_selected: [],
      projects_selected: [],
      interviews: [],
      answers: [],
    };
    return upsertJob(job);
  });
  ipcMain.handle('job:import-url', (_e, id: string, url: string) => importJobFromUrl(win, id, url));
  ipcMain.handle('job:update', (_e, id: string, patch: Partial<Job>) => {
    const job = getJob(id);
    if (!patch || typeof patch !== 'object') throw new Error('Modification invalide.');
    if ('status' in patch && !Object.prototype.hasOwnProperty.call(JOB_STATUS_LABELS, String(patch.status))) throw new Error(`Statut inconnu : ${String(patch.status)}`);
    const allowed: Array<keyof Job> = ['posting', 'source_url', 'title', 'company', 'notes', 'status', 'reading_selected', 'projects_selected', 'answers', 'chat'];
    for (const k of allowed) if (k in patch) (job as unknown as Record<string, unknown>)[k] = (patch as Record<string, unknown>)[k];
    const saved = upsertJob(job);
    if ('status' in patch) {
      try {
        writeTrackingNote(getSettings(), loadState().jobs);
      } catch {
        /* non-blocking */
      }
    }
    return saved;
  });
  ipcMain.handle('job:delete', async (_e, id: string) => {
    cancelJob(id);
    cancelAsk(id);
    const job = loadState().jobs.find((j) => j.id === id);
    if (job) await trashJobFolders(getSettings(), job, 'supprimée');
    removeJob(id);
    try {
      writeTrackingNote(getSettings(), loadState().jobs);
    } catch {
      /* non-blocking */
    }
  });
  ipcMain.handle('job:evaluate', (_e, id: string) => evaluateJob(win, id));
  ipcMain.handle('job:generate', (_e, id: string, lang: 'fr' | 'en', options: { theme?: string; instructions?: string }) => generateDocuments(win, id, lang, options));
  ipcMain.handle('job:interview', (_e, id: string, lang: 'fr' | 'en', notes: string) => prepareInterview(win, id, lang, notes));
  ipcMain.handle('job:ask', (_e, id: string, question: string, options: { web: boolean }) => askJob(win, id, question, options));
  ipcMain.handle('job:ask-cancel', (_e, id: string) => cancelAsk(id));
  ipcMain.handle('job:cancel', (_e, id: string) => cancelJob(id));
  ipcMain.handle('profile:get', (): ProfileInfo => {
    const p = getSettings().profile_path;
    try {
      const st = fs.statSync(p);
      return { path: p, exists: true, mtime: st.mtime.toISOString(), size: st.size, content: fs.readFileSync(p, 'utf8') };
    } catch {
      return { path: p, exists: false, mtime: null, size: 0, content: '' };
    }
  });
  // Mirrors the job's precisions flagged « Dans la fiche » into the Obsidian sheet. Idempotent: called after each save,
  // it adds, rewrites or removes only this job's lines (see precisions.ts). Writes the file only when something changed.
  ipcMain.handle('profile:sync', (_e, jobId: string): ProfileSyncResult => {
    const s = getSettings();
    const job = getJob(jobId);
    if (!fs.existsSync(s.profile_path)) {
      throw new Error(`Fiche Obsidian introuvable (${s.profile_path}). Les précisions restent enregistrées dans ApplyDesk.`);
    }
    const ev = job.evaluations[0]?.evaluation.meta;
    const label = `${ev?.company || job.company || 'annonce'} — ${ev?.title || job.title || ''}`.trim();
    const desired = new Map<string, string>();
    for (const a of job.answers) {
      if (!a.to_profile || !a.answer.trim()) continue;
      desired.set(
        a.id,
        precisionLine({ jobId, answerId: a.id, date: localDay(a.updated_at || a.created_at || new Date().toISOString()), label, question: a.question.trim() || 'Précision libre', answer: a.answer }),
      );
    }
    const before = fs.readFileSync(s.profile_path, 'utf8');
    const r = syncPrecisionSection(before, jobId, desired);
    if (r.text !== before) writeFileAtomic(s.profile_path, r.text);
    const st = fs.statSync(s.profile_path);
    return {
      profile: { path: s.profile_path, exists: true, mtime: st.mtime.toISOString(), size: st.size, content: '' },
      added: r.added,
      updated: r.updated,
      removed: r.removed,
    };
  });
  ipcMain.handle('env:check', () => checkEnv(getSettings()));
  ipcMain.handle('auth:login', () => {
    // Opens the interactive login in Terminal.app: the browser opens on the Anthropic authorisation page, the user clicks
    // "Autoriser", then pastes the code shown back into that Terminal window. Nothing automatic can replace that step.
    const cmd = 'env -u ANTHROPIC_API_KEY -u ANTHROPIC_BASE_URL claude auth login --claudeai';
    const script = `tell application "Terminal"\n activate\n do script "${cmd}"\nend tell`;
    const { spawn } = require('node:child_process') as typeof import('node:child_process');
    spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref();
  });
  // ---- profile sources (no-vault mode)
  ipcMain.handle('profile:composite', () => composeProfile(getSettings()));
  ipcMain.handle('profile:import', async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Documents', extensions: ['docx', 'pdf', 'txt', 'md', 'rtf'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return importProfileDocument(r.filePaths[0]);
  });
  ipcMain.handle('profile:remove-source', (_e, id: string) => {
    const s = getSettings();
    return setSettings({ ...s, profile_sources: s.profile_sources.filter((x) => x.id !== id) });
  });
  ipcMain.handle('profile:toggle-source', (_e, id: string, enabled: boolean) => {
    const s = getSettings();
    return setSettings({ ...s, profile_sources: s.profile_sources.map((x) => (x.id === id ? { ...x, enabled } : x)) });
  });
  ipcMain.handle('profile:questions', (_e, jobId: string | null) => askProfileQuestions(win, jobId));
  ipcMain.handle('profile:questionnaire', (_e, answers: Array<{ question: string; answer: string; topic: string }>) => saveQuestionnaire(answers));
  // ---- watch
  ipcMain.handle('watch:sites', (_e, sites: WatchSite[]) => {
    // the renderer's copy may predate a check in progress: the runtime fields written by main win
    const cur = getWatch();
    const byId = new Map(cur.sites.map((s) => [s.id, s]));
    return setWatch({
      ...cur,
      sites: sites.map((s) => {
        const c = byId.get(s.id);
        return c ? { ...s, last_checked_at: c.last_checked_at, last_error: c.last_error, last_count: c.last_count } : s;
      }),
    });
  });
  ipcMain.handle('watch:criteria', (_e, criteria: WatchCriteria) => {
    const cur = getWatch();
    // switching the automation off also releases what was already scheduled
    const findings = criteria.auto_evaluate ? cur.findings : cur.findings.map((f) => (f.status === 'queued' && !f.job_id ? { ...f, status: 'new' as const } : f));
    return setWatch({ ...cur, criteria, findings });
  });
  ipcMain.handle('watch:run', (_e, siteId: string | null) => runWatch(win, siteId ?? undefined));
  ipcMain.handle('watch:finding-status', (_e, id: string, status: WatchFinding['status']) => {
    const w = getWatch();
    return setWatch({ ...w, findings: w.findings.map((f) => (f.id === id ? { ...f, status } : f)) });
  });
  ipcMain.handle('watch:create-job', (_e, findingId: string) => createJobFromFinding(win, findingId));
  // ---- Souffleur (live-call copilot): availability, validated launch, read-only call history
  ipcMain.handle('souffleur:available', () => souffleurAvailable());
  ipcMain.handle('souffleur:open', (_e, action: unknown, jobId: unknown) => openSouffleur(action, jobId));
  ipcMain.handle('souffleur:calls', (_e, jobId: unknown) => souffleurCalls(jobId));
  ipcMain.handle('shell:open', async (_e, p: string) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('Chemin invalide.');
    if (EXECUTABLE_EXT.test(p)) throw new Error(`Ouverture refusée : ${path.basename(p)} est un fichier exécutable. Affiche-le dans le Finder pour l’ouvrir toi-même.`);
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
  });
  ipcMain.handle('shell:reveal', (_e, p: string) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('Chemin invalide.');
    shell.showItemInFolder(p);
  });
  ipcMain.handle('shell:obsidian', async (_e, p: string) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('Chemin invalide.');
    const s = getSettings();
    const rel = path.relative(s.vault_path, p);
    if (!s.vault_path || rel.startsWith('..') || path.isAbsolute(rel)) {
      if (EXECUTABLE_EXT.test(p)) throw new Error(`Ouverture refusée : ${path.basename(p)} est un fichier exécutable.`);
      const err = await shell.openPath(p);
      if (err) throw new Error(err);
      return;
    }
    const vaultName = path.basename(s.vault_path);
    await shell.openExternal(`obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(rel.replace(/\.md$/, ''))}`);
  });
  ipcMain.handle('dialog:folder', async (_e, current: string) => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { defaultPath: current || undefined, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle('dialog:file', async (_e, current: string) => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { defaultPath: current || undefined, properties: ['openFile', 'showHiddenFiles'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
}

/**
 * The app was called « Boussole » before: its data lived in ~/Library/Application Support/Boussole. On the first launch under
 * the new name, that folder is copied (never moved: the old one stays as a backup) and the absolute paths stored in store.json
 * that point inside it are rewritten. The watch window's cookies follow (partition folder renamed in the copy).
 */
function migrateLegacyData(): void {
  try {
    const target = app.getPath('userData');
    const legacy = path.join(app.getPath('appData'), 'Boussole');
    if (fs.existsSync(path.join(target, 'store.json')) || !fs.existsSync(path.join(legacy, 'store.json'))) return;
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(legacy, target, { recursive: true, force: false, errorOnExist: false });
    const oldPart = path.join(target, 'Partitions', 'boussole-watch');
    const newPart = path.join(target, 'Partitions', 'applydesk-watch');
    if (fs.existsSync(oldPart) && !fs.existsSync(newPart)) fs.renameSync(oldPart, newPart);
    const storeFile = path.join(target, 'store.json');
    const raw = fs.readFileSync(storeFile, 'utf8');
    const esc = (p: string) => JSON.stringify(p).slice(1, -1);
    fs.writeFileSync(storeFile, raw.split(esc(legacy + path.sep)).join(esc(target + path.sep)), 'utf8');
  } catch (e) {
    console.error('Migration des données de Boussole impossible :', e);
  }
}

app.setName('ApplyDesk');
// Developer hook: APPLYDESK_USER_DATA=/tmp/dir runs the app on a separate data folder (tests without touching the real store).
if (process.env.APPLYDESK_USER_DATA) app.setPath('userData', process.env.APPLYDESK_USER_DATA);
// Une seule instance par dossier de données : deux processus qui écrivent le même store.json s'écrasent l'un l'autre.
// (La capture d'écran de développement reste possible pendant que l'application tourne.)
const singleInstance = !!process.env.APPLYDESK_CAPTURE || app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
else startApp();

function startApp(): void {
  migrateLegacyData();
  app.on('second-instance', () => {
    if (!app.isReady()) return;
    if (!win) createWindow();
    else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  // Aucun processus claude ne doit survivre à l'application (évaluation, génération, veille… en cours).
  app.on('before-quit', () => killAllClaude());
  void app.whenReady().then(() => {
    nativeTheme.themeSource = 'system';
    // default session of the main window: an iframe (rendered posting, preview) never hands a link to the OS
    // (souffleur:// starts a call) nor reaches the microphone or the screen
    denyDangerousPermissions(session.defaultSession);
    buildMenu();
    registerIpc();
    createWindow();
    startWatchScheduler(() => win);
    startMailWatch(() => win);
    startExpress(() => win);
    startApplyFeature(() => win);
    app.on('activate', () => {
      // la fenêtre de candidature ou de veille peut rester ouverte seule : c'est la fenêtre principale qui compte
      if (!win) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
