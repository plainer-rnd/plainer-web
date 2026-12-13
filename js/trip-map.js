// Trip map on Google Maps. It draws whatever pins it is given, plus an optional line through them.
// The library is loaded only when there is something to show, so pages without a map never pay for it.
import { googleMaps } from './config.js';
import { el } from './dom.js';
import { loadGoogleMaps, onMapsFailure } from './google-maps.js';

const MAX_FIT_ZOOM = 10;
const SINGLE_PIN_ZOOM = 8;
const LINE_COLOUR = '#7B6FD6';

// `section` holds the map; `canvas` is the element Google draws into. Both stay hidden until there are pins.
export function createTripMap({ section, canvas, onUnavailable = () => {} }) {
  let maps = null;
  let map = null;
  let popup = null;
  let route = null;
  let points = [];
  let fitPending = false;
  let pointZoom = SINGLE_PIN_ZOOM;
  let fitZoom = MAX_FIT_ZOOM;
  let ready = false; // a brand-new map frames later, once it first comes to rest
  let lastShape = '';
  let version = 0;
  let activeId = null;
  let onPoint = () => {};
  const canHover = Boolean(window.matchMedia && window.matchMedia('(hover: hover)').matches);
  let markers = [];
  let drawing = false;
  let pendingOpen = null;

  const unavailable = () => {
    section.hidden = true;
    onUnavailable();
  };
  onMapsFailure(unavailable);

  // What is being pointed at in the list (a stop, or a day) stands out; the other pins fade back.
  function applyHighlight() {
    const matches = ({ pin }) => pin.stopId === activeId || Boolean(pin.dayIds?.includes(activeId));
    // A day without pins fades nothing.
    const dimming = activeId !== null && markers.some((item) => !item.pin.dayIds || matches(item));
    markers.forEach((item) => {
      const { marker, content } = item;
      const active = activeId !== null && matches(item);
      content.classList.toggle('is-active', active);
      content.classList.toggle('is-dim', dimming && !active);
      marker.zIndex = active ? 1000 : 0;
    });
  }

  function highlight(id) {
    activeId = id;
    applyHighlight();
  }

  // Framing a hidden map (a hidden view) would use a size of zero, so it waits until the map shows.
  function fit() {
    if (!fitPending || !map || canvas.offsetWidth === 0) return;
    fitPending = false;
    if (points.length === 1) {
      map.setCenter(points[0]);
      map.setZoom(pointZoom);
      return;
    }
    const bounds = new maps.LatLngBounds();
    points.forEach((point) => bounds.extend(point));
    // The limit is in place only while framing (correcting the zoom afterwards showed as a jump in and back
    // out), so the user can still zoom further.
    map.setOptions({ maxZoom: fitZoom });
    map.fitBounds(bounds, 32);
    if (ready) map.setOptions({ maxZoom: null });
  }
  new ResizeObserver(fit).observe(canvas);

  // A pin may offer something to do on the page, as a button in its popup.
  function actionFor({ action }) {
    if (!action) return null;
    const button = el('button', { type: 'button', class: 'link-btn', text: action.text });
    button.addEventListener('click', action.run);
    return button;
  }

  function popupFor(pin) {
    return el('div', { class: 'map-popup' }, [
      el('span', { class: 'muted small', text: pin.meta }),
      pin.href ? el('a', { href: pin.href, target: '_blank', rel: 'noopener noreferrer', text: 'Open in Google Maps' }) : null,
      actionFor(pin),
    ]);
  }

  function showPopup(pin, marker) {
    // The name goes in Google's header, on the close button's row. It is user data, so a DOM node, never a string.
    popup.setHeaderContent(el('b', { class: 'map-popup-title', text: pin.heading }));
    popup.setContent(popupFor(pin));
    popup.open({ map, anchor: marker });
  }

  function openPending() {
    const item = markers.find(({ pin }) => pin.id === pendingOpen);
    pendingOpen = null;
    if (item) showPopup(item.pin, item.marker);
  }

  // Opens a pin's popup, waiting for the pins being drawn.
  function open(pinId) {
    pendingOpen = pinId;
    if (!drawing) openPending();
  }

  function addMarker(pin) {
    const content = el('div', { class: 'map-pin-wrap', 'aria-label': pin.title }, [el('span', { class: 'map-pin', text: pin.label })]);
    if (pin.colour) content.style.setProperty('--pin', pin.colour);
    const marker = new maps.marker.AdvancedMarkerElement({
      map, position: { lat: pin.latitude, lng: pin.longitude }, title: pin.title, content, gmpClickable: true,
    });
    marker.addEventListener('gmp-click', () => showPopup(pin, marker));
    // Pointing at a pin (mouse or keyboard focus) tells the page, which highlights that stop in its lists.
    if (canHover) {
      content.addEventListener('mouseenter', () => onPoint(pin.stopId ?? null));
      content.addEventListener('mouseleave', () => onPoint(null));
    }
    marker.addEventListener('focusin', () => onPoint(pin.stopId ?? null));
    marker.addEventListener('focusout', () => onPoint(null));
    markers.push({ marker, content, pin });
  }

  // With no pins the map still shows if there is a `center` ({ latitude, longitude }) to look at.
  // `zoom` is the scale used when there is only one point to frame, `maxZoom` the closest several are framed at.
  async function update(pins, { line = [], center = null, zoom = SINGLE_PIN_ZOOM, maxZoom = MAX_FIT_ZOOM } = {}) {
    const mine = ++version;
    const shown = pins.length > 0 || center !== null;
    section.hidden = !shown;
    drawing = shown;
    if (!shown) return;
    try {
      maps = await loadGoogleMaps();
    } catch (error) {
      unavailable(); // offline, blocked or refused: the lists below say everything the map does
      return;
    }
    if (mine !== version) return;

    const positions = (pins.length ? pins : [center]).map((point) => ({ lat: point.latitude, lng: point.longitude }));
    if (!map) {
      map = new maps.Map(canvas, {
        center: positions[0], zoom, mapId: googleMaps.mapId,
        gestureHandling: 'cooperative', mapTypeControl: false, streetViewControl: false,
      });
      popup = new maps.InfoWindow();
      const first = map.addListener('idle', () => {
        first.remove();
        ready = true;
        map.setOptions({ maxZoom: null });
      });
    }
    // Pins always reflect the latest names and counts; the view only moves when the places themselves change.
    popup.close();
    markers.forEach(({ marker }) => { marker.map = null; });
    markers = [];
    if (route) route.setMap(null);
    route = line.length < 2 ? null : new maps.Polyline({
      map,
      path: line.map(([lat, lng]) => ({ lat, lng })),
      strokeOpacity: 0,
      icons: [{ icon: { path: 'M 0,-1 0,1', strokeColor: LINE_COLOUR, strokeOpacity: 0.7, scale: 3 }, offset: '0', repeat: '12px' }],
    });
    pins.forEach(addMarker);
    drawing = false;
    applyHighlight();
    openPending();

    pointZoom = zoom;
    fitZoom = maxZoom;
    const shape = JSON.stringify([positions, zoom, maxZoom]);
    if (shape !== lastShape) {
      lastShape = shape;
      points = positions;
      fitPending = true;
      fit();
    }
  }

  return { update, highlight, open, onPoint: (handler) => { onPoint = handler; } };
}
