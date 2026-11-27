/**
 * Saved-data helpers shared by Settings → Restore backup, the restore link on the first
 * screen, and the move from the old address (move.js).
 */
export const KEY = 'healthpilot:v1'; // kept from the HealthPilot days so existing data loads unchanged
/** The data that was on this device before the last restore or move, so it can be undone. */
export const BEFORE_KEY = 'healthpilot:v1:before-replace';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parse and check backup text; throws an Error with a message fit for the user. */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not a Thaalify backup.'); }
  if (!isObj(data) || !isObj(data.days)) throw new Error('This file is not a Thaalify backup.');
  const damaged = new Error('This backup is damaged, so nothing was changed.');
  for (const k of ['workouts', 'fasting', 'settings', 'gym']) if (k in data && !isObj(data[k])) throw damaged;
  for (const k of ['customFoods', 'favorites', 'recents']) if (k in data && !Array.isArray(data[k])) throw damaged;
  if (data.profile != null && !isObj(data.profile)) throw damaged;
  return data;
}

/** How many logged days a state holds, and the first and last of them (YYYY-MM-DD). */
export function summarize(data) {
  const days = Object.keys((data && isObj(data.days) && data.days) || {}).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  return { count: days.length, first: days[0] || null, last: days[days.length - 1] || null, hasProfile: !!data?.profile };
}

export const prettyDate = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Copy what is on this device now to BEFORE_KEY. Returns false if a copy was needed but could not be saved. */
export function keepCopy() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) { localStorage.removeItem(BEFORE_KEY); return true; }
    const s = summarize(JSON.parse(raw));
    if (!s.hasProfile && !s.count) { localStorage.removeItem(BEFORE_KEY); return true; } // nothing worth keeping (and an older copy would mislead)
    localStorage.setItem(BEFORE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}
