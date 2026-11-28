import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { SouffleurAction, SouffleurCall, SouffleurOpenResult } from '@shared/types';
import { getJob } from './store';

/**
 * Souffleur (live-call copilot) integration.
 * - souffleur: URLs are built here, only for a known action and an existing job: no link rendered in the interface
 *   (posting, model answer, watch finding) can start a call with audio and screen capture.
 * - Call history is read from the index Souffleur publishes in its own data folder. ApplyDesk never writes there.
 */

const ACTIONS: ReadonlySet<SouffleurAction> = new Set<SouffleurAction>(['call', 'prep', 'practice']);
const MAX_INDEX_BYTES = 20 * 1024 * 1024;

export function souffleurAvailable(): boolean {
  try {
    return app.getApplicationNameForProtocol('souffleur://') !== '';
  } catch {
    return false;
  }
}

export async function openSouffleur(action: unknown, jobId: unknown): Promise<SouffleurOpenResult> {
  if (typeof action !== 'string' || !ACTIONS.has(action as SouffleurAction)) return { ok: false, error: 'Action Souffleur inconnue.' };
  if (typeof jobId !== 'string' || !jobId) return { ok: false, error: 'Candidature invalide.' };
  let id: string;
  try {
    id = getJob(jobId).id;
  } catch {
    return { ok: false, error: 'Cette candidature n’existe plus.' };
  }
  if (!souffleurAvailable()) return { ok: false, error: 'Souffleur n’est pas installé : copie-le dans le dossier Applications, puis réessaie.' };
  try {
    await shell.openExternal(`souffleur://${action}?job=${encodeURIComponent(id)}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Impossible d’ouvrir Souffleur : ${(e as Error)?.message || 'erreur inconnue'}` };
  }
}

/** Souffleur's userData folder (same convention as Electron: appData/<productName>). */
function indexFile(): string {
  return path.join(app.getPath('appData'), 'Souffleur', 'reports', 'index.json');
}

/** A sanitized call plus the candidate report files (vault copy first, then Souffleur's local copy). */
interface IndexedCall {
  call: SouffleurCall;
  reports: string[];
}

let cache: { mtimeMs: number; size: number; calls: IndexedCall[] } | null = null;
const warned = new Set<string>();

const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Only an absolute Markdown file is offered to « Ouvrir le compte rendu » (opened with shell.openPath). */
function reportFile(v: unknown): string | null {
  const p = str(v, 4096);
  return p && path.isAbsolute(p) && /\.md$/i.test(p) ? path.normalize(p) : null;
}

function sanitize(raw: unknown): IndexedCall | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const call_id = str(r.call_id, 200);
  const started_at = num(r.started_at);
  if (!call_id || started_at === null) return null;
  // report_path: the vault note (may be renamed or moved in Obsidian); local_report_path: the copy kept in Souffleur's reports/
  const reports = [reportFile(r.report_path), reportFile(r.local_report_path)].filter((p, i, a): p is string => !!p && a.indexOf(p) === i);
  const talk = num(r.talk_me_pct);
  return {
    reports,
    call: {
      call_id,
      job_id: typeof r.job_id === 'string' && r.job_id ? r.job_id : null,
      title: str(r.title, 300),
      call_type: str(r.call_type, 60),
      practice: r.practice === true,
      started_at,
      ended_at: num(r.ended_at),
      duration_s: num(r.duration_s),
      questions: Math.max(0, Math.round(num(r.questions) ?? 0)),
      talk_me_pct: talk === null ? null : Math.min(100, Math.max(0, talk)),
      report_path: reports[0] ?? null,
      summary: str(r.summary, 600).trim(),
      actions: Array.isArray(r.actions) ? r.actions.map((a) => str(a, 500).trim()).filter(Boolean).slice(0, 20) : [],
    },
  };
}

function warnOnce(key: string, msg: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[souffleur] ${msg}`);
}

/**
 * All calls of the index, tolerant of a missing, partial or malformed file (returns [] then). Cached on mtime and size,
 * the negative result too: an unchanged unreadable file is not read and parsed again at each focus.
 */
async function readIndex(): Promise<IndexedCall[]> {
  const file = indexFile();
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(file);
  } catch {
    cache = null;
    return [];
  }
  if (cache && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.calls;
  const empty = (key: string, msg: string): IndexedCall[] => {
    cache = { mtimeMs: st.mtimeMs, size: st.size, calls: [] };
    warnOnce(`${key}:${st.mtimeMs}:${st.size}`, msg);
    return [];
  };
  if (!st.isFile()) return empty('notfile', `${file} n’est pas un fichier : historique des appels ignoré`);
  if (st.size > MAX_INDEX_BYTES) return empty('size', `${file} dépasse ${MAX_INDEX_BYTES / 1024 / 1024} Mo : historique des appels ignoré`);
  try {
    const data = JSON.parse(await fs.promises.readFile(file, 'utf8')) as { version?: unknown; calls?: unknown };
    if (data?.version !== 1 || !Array.isArray(data.calls)) return empty('version', `${file} : version ${String(data?.version)} inconnue, historique des appels ignoré`);
    const calls = data.calls.map(sanitize).filter((c): c is IndexedCall => c !== null);
    calls.sort((a, b) => b.call.started_at - a.call.started_at);
    cache = { mtimeMs: st.mtimeMs, size: st.size, calls };
    return calls;
  } catch (e) {
    // Souffleur writes atomically; a parse error means an unknown or damaged file: show nothing rather than fail.
    return empty('parse', `${file} illisible (${(e as Error)?.message || 'erreur'}) : historique des appels ignoré`);
  }
}

/**
 * Calls of one application. report_path is the first report file that still exists (the vault note, else the local
 * copy, e.g. after the note was renamed or moved in Obsidian), null when none does: checked here, read only.
 */
export async function souffleurCalls(jobId: unknown): Promise<SouffleurCall[]> {
  if (typeof jobId !== 'string' || !jobId) return [];
  const calls = (await readIndex()).filter((c) => c.call.job_id === jobId);
  return calls.map(({ call, reports }) => ({ ...call, report_path: reports.find((p) => fs.existsSync(p)) ?? null }));
}
