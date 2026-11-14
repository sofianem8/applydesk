import fs from 'node:fs';
import path from 'node:path';
import type { LibraryBook } from '@shared/types';

/** Titles that are not books (Kindle exports, dictionaries, personal notes…). */
const EXCLUDE = /instapaper|my clippings|\b[\w.]+-notes\b|guide d'utilisation kindle|dictionary|dictionnaire|xkcd|open bar|50 nuances|cinquante nuances|joy of sex|come as you are|make her chase|art de la séduction|proof of the honey/i;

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

function normaliseStatus(raw: string): LibraryBook['status'] {
  const s = raw.toLowerCase().trim();
  if (/non commenc|pas commenc|à lire|a lire/.test(s)) return 'non commencé';
  if (/^lu\b|termin|fini/.test(s)) return 'lu';
  if (/en cours|commenc/.test(s)) return 'en cours';
  return 'non commencé';
}

function section(body: string, heading: RegExp): string {
  const lines = body.split(/\r?\n/);
  let on = false;
  const out: string[] = [];
  for (const l of lines) {
    if (/^##\s/.test(l)) {
      if (on) break;
      on = heading.test(l);
      continue;
    }
    if (on && l.trim() && !l.startsWith('<!--')) out.push(l.trim());
  }
  return out.join(' ').slice(0, 320);
}

/**
 * Reads the Obsidian library ("Bibliothèque/Fiches de lecture": one note per book with `auteur`, `statut`, tags and a
 * "Pourquoi le lire" paragraph) into a compact list the evaluation prompt can reason about.
 */
export function readLibrary(vaultPath: string): LibraryBook[] {
  const dir = path.join(vaultPath, 'Bibliothèque', 'Fiches de lecture');
  if (!fs.existsSync(dir)) return [];
  const books: LibraryBook[] = [];
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return []; // dossier illisible : traité comme une bibliothèque absente, l'évaluation continue
  }
  for (const file of files) {
    if (!file.endsWith('.md')) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(text);
    const base = file.replace(/\.md$/, '');
    const [titlePart, authorPart] = base.split(' — ');
    const title = (body.match(/^#\s+(.+)$/m)?.[1] ?? titlePart ?? base).replace(/ — .*$/, '').trim();
    if (EXCLUDE.test(title) || EXCLUDE.test(base)) continue;
    const author = data.auteur || authorPart || '';
    if (/auteur inconnu/i.test(author) && !data.auteur) continue;
    const why = section(body, /pourquoi le lire/i);
    const notes = section(body, /mes notes/i);
    books.push({
      title,
      author,
      status: normaliseStatus(data.statut ?? ''),
      tags: (data.tags ?? '').replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter((t) => t && !['livre', 'lecture'].includes(t)),
      why,
      has_notes: notes.length > 40,
      note_path: path.join(dir, file),
    });
  }
  // Deduplicate near-identical titles (two notes for the same book), keep the most advanced status.
  const rank = { lu: 3, 'en cours': 2, 'non commencé': 1 } as const;
  const byKey = new Map<string, LibraryBook>();
  for (const b of books) {
    const key = b.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 40);
    const prev = byKey.get(key);
    if (!prev || rank[b.status] > rank[prev.status]) byKey.set(key, b);
  }
  return [...byKey.values()].sort((a, b) => rank[b.status] - rank[a.status] || a.title.localeCompare(b.title));
}

/** Compact text block for the prompt: one line per book. */
export function libraryForPrompt(books: LibraryBook[]): string {
  if (!books.length) return '(bibliothèque introuvable ou vide)';
  return books
    .map((b) => `- « ${b.title} » — ${b.author || 'auteur inconnu'} · statut : ${b.status}${b.has_notes ? ' · notes personnelles présentes' : ''}${b.why ? ` · ${b.why}` : ''}`)
    .join('\n');
}
