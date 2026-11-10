// Fixed-hour schedule of the job watch (local time), shared by the main-process scheduler and the UI.

export const DEFAULT_SCHEDULE_HOURS = [8, 10, 12, 14, 16, 18, 20];

/** Most recent fixed check time at or before `now` (today or an earlier day), or null when no hour is set. */
export function lastScheduledSlot(hours: number[], now = new Date()): Date | null {
  const valid = [...new Set(hours.filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => b - a);
  if (!valid.length) return null;
  for (let dayBack = 0; dayBack < 2; dayBack++) {
    for (const h of valid) {
      const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayBack, h, 0, 0, 0);
      if (slot.getTime() <= now.getTime()) return slot;
    }
  }
  return null;
}

/** Next fixed check time strictly after `now`, or null when no hour is set. */
export function nextScheduledSlot(hours: number[], now = new Date()): Date | null {
  const valid = [...new Set(hours.filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b);
  if (!valid.length) return null;
  for (let dayFwd = 0; dayFwd < 2; dayFwd++) {
    for (const h of valid) {
      const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayFwd, h, 0, 0, 0);
      if (slot.getTime() > now.getTime()) return slot;
    }
  }
  return null;
}

/** « 8 h, 10 h, 12 h » */
export function formatHours(hours: number[]): string {
  return [...new Set(hours)].sort((a, b) => a - b).map((h) => `${h} h`).join(', ');
}
