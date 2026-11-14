// Application folders of a job (Word / PDF / notes), moved to the Trash when the job is deleted or closed
// (refused, dropped). Only folders that sit directly inside one of the configured « Candidatures » roots (or the
// CV express iCloud folder) are touched, never the roots themselves, and never a folder another job still uses.
import fs from 'node:fs';
import path from 'node:path';
import { Notification, shell } from 'electron';
import type { Job, JobStatus, Settings } from '@shared/types';
import { applicationFolderName } from './vault';
import { getExpress, loadState } from './store';

export const CLOSED_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>(['refus', 'abandonne']);

function roots(s: Settings): string[] {
  const r = [s.vault_candidatures_path, s.session_candidatures_path];
  try {
    const icloud = getExpress().icloud_dir;
    if (icloud) r.push(icloud);
  } catch {
    /* no express state */
  }
  return r.filter(Boolean).map((p) => path.resolve(p));
}

/** Every folder name the job may have used (generation results, file paths, the evaluation's company / title). */
function candidateFolders(s: Settings, job: Job): Set<string> {
  const rootList = roots(s);
  const names = new Set<string>();
  const dirs = new Set<string>();
  const created = new Date(job.created_at);
  if (job.company || job.title) names.add(applicationFolderName(job.company, job.title, created));
  for (const ev of job.evaluations ?? []) {
    const m = ev.evaluation?.meta;
    if (m) names.add(applicationFolderName(m.company || job.company, m.title || job.title, created));
    if (ev.vault_note_path) dirs.add(path.dirname(ev.vault_note_path));
  }
  for (const g of job.generations ?? []) {
    const r = g.result;
    if (!r) continue;
    if (r.folder) names.add(path.basename(r.folder));
    for (const f of r.files ?? []) {
      if (f.path_vault) dirs.add(path.dirname(f.path_vault));
      if (f.path_session) dirs.add(path.dirname(f.path_session));
    }
    if (r.cover_email?.path_vault) dirs.add(path.dirname(r.cover_email.path_vault));
    if (r.cover_email?.path_session) dirs.add(path.dirname(r.cover_email.path_session));
  }
  try {
    for (const req of getExpress().requests ?? []) if (req.job_id === job.id && req.icloud_dir) dirs.add(req.icloud_dir);
  } catch {
    /* no express state */
  }
  for (const n of names) for (const r of rootList) dirs.add(path.join(r, n));
  // Keep only existing folders that are direct children of a root.
  const out = new Set<string>();
  for (const d of dirs) {
    const abs = path.resolve(d);
    if (!rootList.includes(path.dirname(abs)) || rootList.includes(abs)) continue;
    try {
      if (fs.statSync(abs).isDirectory()) out.add(abs);
    } catch {
      /* missing */
    }
  }
  return out;
}

/** Folders of `job` that no other job (still in the store) points to. */
export function jobFolders(s: Settings, job: Job): string[] {
  const mine = candidateFolders(s, job);
  for (const other of loadState().jobs) {
    if (other.id === job.id) continue;
    for (const d of candidateFolders(s, other)) mine.delete(d);
  }
  return [...mine];
}

/** Moves the job's application folders to the Trash (recoverable). Never throws; returns the folders moved. */
export async function trashJobFolders(s: Settings, job: Job, reason: 'supprimée' | 'close'): Promise<string[]> {
  if (!s.trash_folders_on_close) return [];
  const moved: string[] = [];
  let folders: string[] = [];
  try {
    folders = jobFolders(s, job);
  } catch (e) {
    console.error('[dossier] dossiers de la candidature illisibles', e);
  }
  for (const d of folders) {
    try {
      await shell.trashItem(d);
      moved.push(d);
    } catch (e) {
      console.error('[dossier] corbeille impossible', d, e);
    }
  }
  try {
    if (moved.length && Notification.isSupported()) {
      const what = reason === 'supprimée' ? 'Annonce supprimée' : 'Candidature close';
      new Notification({
        title: `${what} : dossier mis à la corbeille`,
        body: `${job.company ? `${job.company} — ` : ''}${job.title}\n${moved.length} dossier${moved.length > 1 ? 's' : ''} (récupérable${moved.length > 1 ? 's' : ''} dans la Corbeille)`,
      }).show();
    }
  } catch {
    /* la notification est un confort */
  }
  return moved;
}
