import { el } from './dom.js';
import { openDialog } from './dialogs.js';
import { googleMaps } from './config.js';
import { loadGoogleMaps } from './google-maps.js';

const SEARCH_DELAY_MS = 300;
const CHOSEN_ZOOM = 14;
const NEAR_ZOOM = 11;

// Asks which place the words mean. Resolves to { placeId, name }, { remove: true } or null (cancelled).
// `near` ({ latitude, longitude }, optional) is where the small map starts.
export function openPlaceDialog({ api, tripId, stopId, near, query = '', current = null }) {
  return new Promise((resolve) => {
    let result = null;
    let chosen = null;
    let sessionToken = null;
    let sequence = 0;
    let choice = 0;
    let timer = null;
    let map = null;
    let marker = null;
    let maps = null;

    const input = el('input', { type: 'search', class: 'picker-input', placeholder: 'Search for a place', 'aria-label': 'Place', autocomplete: 'off' });
    const status = el('p', { class: 'muted small', role: 'status', 'aria-live': 'polite' });
    const list = el('ul', { class: 'picker-list' });
    const canvas = el('div', { class: 'place-map', hidden: true });
    const picked = el('p', { class: 'place-chosen small', 'aria-live': 'polite' });
    const remove = current ? el('button', { type: 'button', class: 'btn btn-outline place-remove', text: 'Remove pin' }) : null;
    const cancel = el('button', { type: 'button', class: 'btn btn-outline', text: 'Cancel' });
    const pin = el('button', { type: 'button', class: 'btn btn-primary', text: 'Pin', disabled: true });
    const { dialog, close } = openDialog({
      title: current ? 'Change place' : 'Pin a place',
      content: [input, status, list, canvas, picked, el('div', { class: 'dialog-actions' }, [remove, cancel, pin])],
    });
    cancel.addEventListener('click', close);
    pin.addEventListener('click', () => { result = chosen; close(); });
    remove?.addEventListener('click', () => { result = { remove: true }; close(); });
    dialog.addEventListener('close', () => { clearTimeout(timer); resolve(result); });

    function show(details) {
      Object.assign(chosen, { latitude: details.latitude, longitude: details.longitude });
      if (!map) return;
      const position = { lat: details.latitude, lng: details.longitude };
      if (marker) marker.map = null;
      marker = new maps.marker.AdvancedMarkerElement({ map, position, title: details.name });
      map.setCenter(position);
      map.setZoom(CHOSEN_ZOOM);
    }

    function choose(placeId, name) {
      chosen = { placeId, name };
      pin.disabled = false;
      picked.textContent = `Selected: ${name}`;
    }

    const detailsOf = (placeId) => api.get(`trips/${tripId}/locations/${encodeURIComponent(placeId)}`);

    async function chooseFromList(place) {
      const mine = ++choice;
      choose(place.id, place.mainText);
      if (!map) return;
      try {
        const details = await detailsOf(place.id);
        if (mine === choice) show(details);
      } catch (error) {
        // The place is still chosen; only its preview on the map is missing.
      }
    }

    async function chooseFromMap(placeId) {
      const mine = ++choice;
      try {
        const details = await detailsOf(placeId);
        if (mine !== choice) return;
        choose(placeId, details.name);
        show(details);
      } catch (error) {
        if (mine === choice) status.textContent = 'Couldn’t load that place. Try again.';
      }
    }

    async function search() {
      const description = input.value.trim();
      const mine = ++sequence;
      if (description.length < 2) { list.replaceChildren(); status.textContent = ''; return; }
      status.textContent = 'Searching…';
      try {
        const params = { description };
        if (sessionToken) params.sessionToken = sessionToken;
        if (stopId) params.routeStopId = stopId;
        const found = await api.get(`trips/${tripId}/locations`, params);
        if (mine !== sequence) return;
        sessionToken = found.sessionToken || sessionToken;
        const places = found.locations || [];
        status.textContent = places.length ? '' : 'No places found. Try another spelling.';
        list.replaceChildren(...places.map((place) => {
          const button = el('button', { type: 'button', class: 'picker-item' }, [
            el('span', { class: 'day-title', text: place.mainText }),
            el('span', { class: 'muted small', text: place.secondaryText || '' }),
          ]);
          button.addEventListener('click', () => chooseFromList(place));
          return el('li', {}, button);
        }));
      } catch (error) {
        if (mine === sequence) status.textContent = 'Couldn’t search right now. Try again.';
      }
    }

    async function drawMap() {
      try {
        maps = await loadGoogleMaps();
      } catch (error) {
        return; // search works without a map
      }
      if (!dialog.open) return;
      canvas.hidden = false;
      map = new maps.Map(canvas, {
        center: near ? { lat: near.latitude, lng: near.longitude } : { lat: 0, lng: 0 },
        zoom: near ? NEAR_ZOOM : 1,
        mapId: googleMaps.mapId, mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
      });
      // Clicking one of Google's own places chooses it; stop() keeps Google's popup from opening.
      map.addListener('click', (event) => {
        if (!event.placeId) return;
        event.stop();
        chooseFromMap(event.placeId);
      });
    }

    input.value = query;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, SEARCH_DELAY_MS); });
    input.focus();
    search();
    drawMap();
  });
}
