import fs from 'node:fs';
import path from 'node:path';
import type { VaultProject } from '@shared/types';

/** Folders of the vault that hold projects worth citing in an application (settings.project_folders overrides). */
export const DEFAULT_PROJECT_FOLDERS = ['Projets'];

/** Sub-folders or notes that are never projects (meeting notes, credentials, to-do lists, raw inbox). */
const SKIP = /^(mdp|réunions|reunions|to do|todo|decks|articles|_|\.)/i;
const SKIP_NOTE = /credentiel|mot de passe|password|secret|clé api|cle api|\bmdp\b|message teams|to do|réunion/i;

function parseFrontmatter(text: string): { data: Record<string, string>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) data[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return { data, body: m[2] };
}

function cleanBody(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, ' ')          // code blocks
    .replace(/<!--[\s\S]*?-->/g, ' ')          // comments
    .replace(/!\[\[[^\]]*\]\]/g, ' ')          // embeds
    .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1') // wikilinks → text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')  // md links
    .replace(/^\s*>\s?\[![^\]]*\][^\n]*$/gm, ' ') // callout titles
    .replace(/^\s*[>#*\-|]+\s?/gm, '')        // quote/heading/bullet/table markers
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function headings(body: string, max = 10): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/^#{1,3}\s+(.+)$/gm)) {
    const h = m[1].replace(/[*_`]/g, '').trim();
    if (h && !out.includes(h)) out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

interface NoteInfo {
  file: string;
  title: string;
  data: Record<string, string>;
  body: string;
  size: number;
  mtime: Date;
}

function readNote(file: string): NoteInfo | null {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const st = fs.statSync(file);
    const { data, body } = parseFrontmatter(text);
    const title = (body.match(/^#\s+(.+)$/m)?.[1] ?? path.basename(file, '.md')).replace(/[*_`]/g, '').trim();
    return { file, title, data, body, size: text.length, mtime: st.mtime };
  } catch {
    return null;
  }
}

function pickHub(notes: NoteInfo[], folderName: string): NoteInfo {
  const lower = folderName.toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '');
  const score = (n: NoteInfo) => {
    const b = path.basename(n.file, '.md').toLowerCase();
    let s = 0;
    if (/^00\b|hub|readme|présentation|vue d'ensemble|index/.test(b)) s += 10;
    if (b.replace(/^[^\p{L}\p{N}]+/u, '').startsWith(lower.slice(0, 6))) s += 5;
    s += Math.min(n.size, 20000) / 20000;
    return s;
  };
  return [...notes].sort((a, b) => score(b) - score(a))[0];
}

function projectFromNotes(folder: string, area: string, name: string, notes: NoteInfo[], vaultPath: string): VaultProject | null {
  const usable = notes.filter((n) => !SKIP_NOTE.test(n.title) && !SKIP_NOTE.test(path.basename(n.file)));
  if (!usable.length) return null;
  const hub = pickHub(usable, name);
  const tags = new Set<string>();
  const statuses = new Set<string>();
  let created: string | null = null;
  let latest = new Date(0);
  for (const n of usable) {
    for (const t of (n.data.tags ?? '').replace(/^\[|\]$/g, '').split(',')) if (t.trim()) tags.add(t.trim());
    if (n.data.statut || n.data.status) statuses.add((n.data.statut || n.data.status).trim());
    const c = n.data.created || n.data.date_création || n.data.date;
    if (c && (!created || c < created)) created = c;
    if (n.mtime > latest) latest = n.mtime;
  }
  const summary = cleanBody(hub.body).slice(0, 700);
  if (summary.length < 60) return null;   // empty or near-empty note: nothing to cite
  const otherTitles = usable.filter((n) => n !== hub).map((n) => n.title).slice(0, 12);
  const folderName = name.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\.md$/, '').trim();
  const hubTitle = hub.title.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  const generic = /^(00\s*-\s*)?(vue d'ensemble|présentation|readme|index|hub|note de reprise)/i.test(hubTitle);
  const displayName = usable.length > 1 && !hubTitle.toLowerCase().includes(folderName.toLowerCase().slice(0, 5))
    ? (generic ? folderName : `${folderName} — ${hubTitle}`)
    : hubTitle || folderName;
  return {
    name: displayName,
    area,
    path: path.relative(vaultPath, folder),
    hub_note: path.relative(vaultPath, hub.file),
    notes_count: usable.length,
    tags: [...tags].slice(0, 10),
    status: [...statuses].join(', '),
    created,
    last_modified: latest.toISOString().slice(0, 10),
    summary,
    headings: headings(hub.body, 8),
    other_notes: otherTitles,
  };
}

/**
 * Scans the vault's project folders. Each sub-folder of a project folder is one project (its hub note gives the
 * summary); each stand-alone note of a project folder is a small project on its own.
 */
export function readProjects(vaultPath: string, folders: string[] = DEFAULT_PROJECT_FOLDERS): VaultProject[] {
  const projects: VaultProject[] = [];
  for (const area of folders) {
    const dir = path.join(vaultPath, area.trim());
    if (!area.trim() || !fs.existsSync(dir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const nestedAreas = new Set(folders.map((f) => f.trim().replace(/\/+$/, '')));
    for (const e of entries) {
      if (SKIP.test(e.name)) continue;
      // A sub-folder listed as an area of its own (e.g. "Clients/Projet X") is scanned at its own level.
      if (e.isDirectory() && nestedAreas.has(`${area.trim()}/${e.name}`)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        const files: string[] = [];
        const walk = (d: string, depth: number) => {
          if (depth > 3) return;
          for (const x of fs.readdirSync(d, { withFileTypes: true })) {
            if (SKIP.test(x.name)) continue;
            const p = path.join(d, x.name);
            if (x.isDirectory()) walk(p, depth + 1);
            else if (x.name.endsWith('.md')) files.push(p);
          }
        };
        try {
          walk(full, 0);
        } catch {
          continue;
        }
        const notes = files.map(readNote).filter((n): n is NoteInfo => !!n);
        const pr = projectFromNotes(full, area, e.name, notes, vaultPath);
        if (pr) projects.push(pr);
      } else if (e.name.endsWith('.md')) {
        const n = readNote(full);
        if (!n || n.size < 1500 || SKIP_NOTE.test(n.title)) continue;
        const pr = projectFromNotes(dir, area, n.title, [n], vaultPath);
        if (pr) projects.push({ ...pr, path: path.relative(vaultPath, full) });
      }
    }
  }
  return projects.sort((a, b) => (a.last_modified < b.last_modified ? 1 : -1));
}

/** Compact text block for the evaluation prompt, bounded in size. */
export function projectsForPrompt(projects: VaultProject[], maxChars = 32000): string {
  if (!projects.length) return '(aucun projet trouvé dans les dossiers configurés)';
  const lines: string[] = [];
  let total = 0;
  for (const p of projects) {
    const line =
      `- **${p.name}** (dossier ${p.area} · ${p.path} · ${p.notes_count} note${p.notes_count > 1 ? 's' : ''}` +
      `${p.status ? ' · statut : ' + p.status : ''}${p.created ? ' · créé ' + p.created : ''} · modifié ${p.last_modified}` +
      `${p.tags.length ? ' · tags : ' + p.tags.join(', ') : ''})` +
      `${p.headings.length ? '\n  Sections : ' + p.headings.join(' / ') : ''}` +
      `${p.other_notes.length ? '\n  Autres notes : ' + p.other_notes.join(' ; ') : ''}` +
      `\n  Résumé : ${p.summary}`;
    if (total + line.length > maxChars) {
      lines.push(`- … ${projects.length - lines.length} autre(s) projet(s) non listés faute de place.`);
      break;
    }
    lines.push(line);
    total += line.length;
  }
  return lines.join('\n');
}
