/**
 * Moving to a new address (medreglens.tech → thaalify.com).
 *
 * Everything a user logs lives in this browser's storage, and browsers keep storage
 * per address, so the new address starts empty. The old address now shows
 * public/moved.html, which opens this app with ?move-in and hands over its saved data
 * with postMessage. Only the listed old addresses are accepted, only until MOVE_UNTIL,
 * the user always confirms what arrives, and whatever was here is kept so Settings can
 * undo it. The data never leaves the device.
 */
import { KEY, keepCopy, parseBackup, prettyDate, summarize } from './backup.js';
import { initialState } from './store.jsx';

export const OLD_ORIGINS = ['https://medreglens.tech', 'https://www.medreglens.tech'];
/** After this, hand-overs are ignored: whoever holds the old domain later must not be able to push data in.
 *  Keep medreglens.tech registered until at least this date. */
export const MOVE_UNTIL = Date.UTC(2027, 5, 30); // 30 June 2027

function question(from, incoming, here) {
  const span = (s) => (s.count ? `${s.count} day${s.count === 1 ? '' : 's'} of logs (${prettyDate(s.first)} to ${prettyDate(s.last)})` : 'your profile and settings');
  let q = `Bring your data from ${from} to this device?\n\nArriving: ${span(incoming)}.`;
  if (here.hasProfile || here.count) {
    q += `\n\nThis replaces what is on this device now: ${span(here)}. A copy is kept: Settings → Undo last restore puts it back.`;
    if (here.last && (!incoming.last || here.last > incoming.last)) q += '\n\nThis device has newer entries than the old address.';
  }
  return q;
}

/**
 * Call before the app renders (the store would otherwise save its empty state over the
 * moved data). Resolves when the app should render; after a successful move the page
 * reloads instead.
 */
export function receiveMove() {
  if (!new URLSearchParams(location.search).has('move-in')) return Promise.resolve();
  const clean = () => history.replaceState(null, '', location.pathname);
  // Opened in the same tab (no opener), or past the cut-off: nothing to receive.
  if (!window.opener || Date.now() > MOVE_UNTIL) { clean(); return Promise.resolve(); }

  const root = document.getElementById('root');
  if (root) root.textContent = 'Moving your data…';
  return new Promise((resolve) => {
    let timer = null;
    const finish = () => { window.removeEventListener('message', onMessage); clearTimeout(timer); clean(); if (root) root.textContent = ''; resolve(); };
    const reply = (origin, ok) => {
      try { window.opener.postMessage({ type: 'thaalify-moved', ok }, origin); } catch { /* opener closed */ }
    };
    function onMessage(e) {
      if (!OLD_ORIGINS.includes(e.origin) || e.source !== window.opener) return;
      if (e.data?.type !== 'thaalify-move' || typeof e.data.state !== 'string') return;
      window.removeEventListener('message', onMessage); // one hand-over per tab
      clearTimeout(timer);
      let data;
      try { data = parseBackup(e.data.state); } catch { reply(e.origin, false); return finish(); }
      let here = null;
      try { here = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* unreadable: treated as empty */ }
      // Already here (e.g. a second move of the same data): change nothing, so the undo copy survives.
      if (here && JSON.stringify({ ...initialState, ...here }) === JSON.stringify({ ...initialState, ...data })) {
        reply(e.origin, true); return finish();
      }
      if (!window.confirm(question(new URL(e.origin).host, summarize(data), summarize(here)))) { reply(e.origin, false); return finish(); }
      if (!keepCopy()) { window.alert('There is not enough space to keep a copy of the data on this device, so nothing was changed.'); reply(e.origin, false); return finish(); }
      try { localStorage.setItem(KEY, e.data.state); } catch { reply(e.origin, false); return finish(); }
      reply(e.origin, true);
      setTimeout(() => location.replace(location.pathname), 200); // load the app with the moved data
    }
    timer = setTimeout(finish, 15000); // the old page never answered: just open the app
    window.addEventListener('message', onMessage);
    for (const o of OLD_ORIGINS) {
      try { window.opener.postMessage({ type: 'thaalify-ready' }, o); } catch { /* other origin */ }
    }
  });
}
