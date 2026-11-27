/**
 * Moving to a new address (medreglens.tech → thaalify.com).
 *
 * Everything a user logs lives in this browser's storage, and browsers keep storage
 * per address, so the new address starts empty. The old address now shows
 * public/moved.html, which opens this app with ?move-in and hands over its saved data
 * with postMessage. Only the listed old addresses are accepted, and the data never
 * leaves the device.
 */
export const OLD_ORIGINS = ['https://medreglens.tech', 'https://www.medreglens.tech'];
const KEY = 'healthpilot:v1'; // same storage key as store.jsx, so existing data loads unchanged

/**
 * Call before the app renders (the store would otherwise save its empty state over the
 * moved data). Resolves when the app should render; after a successful move the page
 * reloads instead.
 */
export function receiveMove() {
  if (!new URLSearchParams(location.search).has('move-in')) return Promise.resolve();
  const clean = () => history.replaceState(null, '', location.pathname);
  if (!window.opener) { clean(); return Promise.resolve(); } // opened in the same tab: nothing to receive

  const root = document.getElementById('root');
  if (root) root.textContent = 'Moving your data…';
  return new Promise((resolve) => {
    const finish = () => { window.removeEventListener('message', onMessage); clearTimeout(timer); clean(); if (root) root.textContent = ''; resolve(); };
    const reply = (origin, ok) => {
      try { window.opener.postMessage({ type: 'thaalify-moved', ok }, origin); } catch { /* opener closed */ }
    };
    function onMessage(e) {
      if (!OLD_ORIGINS.includes(e.origin) || e.data?.type !== 'thaalify-move' || typeof e.data.state !== 'string') return;
      let data = null;
      try { data = JSON.parse(e.data.state); } catch { /* not JSON */ }
      if (!data || typeof data !== 'object' || !data.days) { reply(e.origin, false); return finish(); }
      let here = null;
      try { here = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* unreadable */ }
      if (here?.profile && !window.confirm('Replace the data on this device with your data from the old address?')) {
        reply(e.origin, false); return finish();
      }
      try { localStorage.setItem(KEY, e.data.state); } catch { reply(e.origin, false); return finish(); }
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      reply(e.origin, true);
      setTimeout(() => location.replace(location.pathname), 200); // load the app with the moved data
    }
    const timer = setTimeout(finish, 15000); // the old page never answered: just open the app
    window.addEventListener('message', onMessage);
    for (const o of OLD_ORIGINS) {
      try { window.opener.postMessage({ type: 'thaalify-ready' }, o); } catch { /* other origin */ }
    }
  });
}
