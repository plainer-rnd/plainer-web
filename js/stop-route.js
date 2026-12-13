// The trip pages have two views: the route, and one stop's days (`?stop=<id>`). This keeps the view and the
// address in step, so Back, reload and bookmarks work.
import { el } from './dom.js';

export function parseStopId(search) {
  const value = new URLSearchParams(search).get('stop');
  return /^[1-9]\d*$/.test(value || '') ? Number(value) : null;
}

// The page's path and query with `stop` set, or removed when null.
export function stopUrl(href, stopId) {
  const url = new URL(href);
  if (stopId === null) url.searchParams.delete('stop');
  else url.searchParams.set('stop', String(stopId));
  return url.pathname + url.search;
}

// onChange runs whenever the view to show changes: a stop opened or left, or Back and Forward.
export function createStopRoute({ onChange }) {
  window.addEventListener('popstate', () => onChange());
  return {
    current: () => parseStopId(location.search),
    open(id) {
      // Switching between stops replaces the entry, so Back still leads to the route.
      const onStop = parseStopId(location.search) !== null;
      history[onStop ? 'replaceState' : 'pushState'](onStop ? history.state : { fromRoute: true }, '', stopUrl(location.href, id));
      onChange();
    },
    // Back to the route: through the history when the route is what's behind, so no extra entry piles up.
    close() {
      if (history.state?.fromRoute) history.back();
      else {
        history.pushState(null, '', stopUrl(location.href, null));
        onChange();
      }
    },
    // The stop in the address no longer exists.
    drop() {
      history.replaceState(null, '', stopUrl(location.href, null));
    },
  };
}

// The top of a Days view: the way back, and a picker to move to another stop.
export function createStopNav({ onBack, onSelect }) {
  const back = el('button', { type: 'button', class: 'back-link stop-back', text: '← Route' });
  const select = el('select', { class: 'map-stop', 'aria-label': 'Stop' });
  back.addEventListener('click', onBack);
  select.addEventListener('change', () => onSelect(Number(select.value)));
  return {
    element: el('div', { class: 'stop-nav' }, [back, select]),
    update(stops, stopId) {
      select.replaceChildren(...stops.map((stop) => el('option', { value: String(stop.id), text: stop.name })));
      select.value = String(stopId);
    },
    focus: () => back.focus(),
  };
}
