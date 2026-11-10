/**
 * Mirror of the precisions the user gives on an offer into the Obsidian profile sheet.
 *
 * Each precision flagged `to_profile` becomes one line in the section « Précisions apportées via ApplyDesk », tagged with an
 * HTML comment `<!-- applydesk:<jobId>/<answerId> -->` (lines written before the rename carry `boussole:` and are still recognised). The tag makes the sync idempotent: a line is rewritten when its answer
 * changes, removed when the answer is unflagged, emptied or deleted, and never duplicated. Only lines carrying a tag of the
 * job being synced are touched; the rest of the sheet is left byte for byte as it is.
 *
 * Pure functions only (no Electron, no file access) so they can be tested in isolation. The file read/write lives in index.ts.
 */

export const PRECISIONS_HEADER = '## 📝 Précisions apportées via ApplyDesk';
/** Heading used before the app was renamed: found, then rewritten to the current one. */
const LEGACY_HEADER = '## 📝 Précisions apportées via Boussole';
export const PRECISIONS_NOTE =
  '> [!note] Précisions données par le candidat en répondant aux points soulevés par ApplyDesk (évaluation, dossier, entretien). ' +
  'Les lignes marquées `applydesk:` sont gérées par l’application : pour en changer une, modifie la réponse dans ApplyDesk (la ligne est réécrite à l’enregistrement). ' +
  'Les faits durables sont à intégrer dans les sections ci-dessus lors de la prochaine révision de la fiche.';
const HISTORY_HEADING = '## 📝 Historique de la fiche';
const TAG_RE = /<!-- (?:applydesk|boussole):([^\s/]+)\/(\S+) -->/;

export interface SyncCounts {
  added: number;
  updated: number;
  removed: number;
}

export interface SyncResult extends SyncCounts {
  text: string;
}

/** Local calendar day (YYYY-MM-DD) of an ISO timestamp. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Collapses line breaks so that one precision is always one Markdown line. */
function oneLine(s: string): string {
  return s.replace(/\s*\n\s*/g, ' ').trim();
}

/** The line written for one precision. `answerId` must not contain `/` or whitespace (app ids never do). */
export function precisionLine(p: { jobId: string; answerId: string; date: string; label: string; question: string; answer: string }): string {
  return `- ${p.date} · ${oneLine(p.label)} · **${oneLine(p.question)}** → ${oneLine(p.answer)} <!-- applydesk:${p.jobId}/${p.answerId} -->`;
}

/**
 * Reconciles the managed lines of one job with the desired ones.
 * `desired` maps answerId → full line (tag included). Managed lines of this job whose answer is not desired are removed.
 */
export function syncPrecisionSection(text: string, jobId: string, desired: Map<string, string>): SyncResult {
  const counts: SyncCounts = { added: 0, updated: 0, removed: 0 };
  const seen = new Set<string>();
  const out: string[] = [];

  // 1. Update or remove the lines already managed for this job.
  for (const line of text.split('\n')) {
    const m = TAG_RE.exec(line);
    if (!m || m[1] !== jobId) {
      out.push(line);
      continue;
    }
    const answerId = m[2];
    const want = desired.get(answerId);
    if (want === undefined || seen.has(answerId)) {
      counts.removed++;
      continue;
    }
    seen.add(answerId);
    if (want !== line) counts.updated++;
    out.push(want);
  }

  // 2. Add the desired lines that are not in the sheet yet.
  const toAdd = [...desired.entries()].filter(([id]) => !seen.has(id)).map(([, line]) => line);
  counts.added = toAdd.length;
  if (toAdd.length) {
    const hdr = out.findIndex((l) => l.trim() === PRECISIONS_HEADER || l.trim() === LEGACY_HEADER);
    if (hdr >= 0) {
      // Insert after the last non-blank line of the section (it ends at the next level-2 heading or separator).
      let end = out.length;
      for (let i = hdr + 1; i < out.length; i++) {
        if (/^## /.test(out[i]) || out[i].trim() === '---') {
          end = i;
          break;
        }
      }
      let at = end;
      while (at > hdr + 1 && out[at - 1].trim() === '') at--;
      out.splice(at, 0, ...toAdd);
    } else {
      const block = [PRECISIONS_HEADER, '', PRECISIONS_NOTE, '', ...toAdd];
      const hist = out.findIndex((l) => l.trim() === HISTORY_HEADING);
      if (hist >= 0) {
        // Just before the modification history, which stays the last section of the sheet.
        out.splice(hist, 0, ...block, '', '---', '');
      } else {
        while (out.length && out[out.length - 1].trim() === '') out.pop();
        out.push('', '---', '', ...block, '');
      }
    }
  }

  const changed = counts.added + counts.updated + counts.removed > 0;
  if (changed) {
    // a sheet written before the rename: its heading and note take the current name
    const legacy = out.findIndex((l) => l.trim() === LEGACY_HEADER);
    if (legacy >= 0) {
      out[legacy] = PRECISIONS_HEADER;
      for (let i = legacy + 1; i < Math.min(out.length, legacy + 4); i++) if (out[i].startsWith('> [!note] Précisions données par le candidat')) out[i] = PRECISIONS_NOTE;
    }
  }
  return { text: changed ? out.join('\n') : text, ...counts };
}
