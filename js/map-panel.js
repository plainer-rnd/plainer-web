// The map above the trip lists: the route's stops, or one stop's places pinned in its day plans.
import { el } from './dom.js';
import { createTripMap } from './trip-map.js';
import { hasCoordinates, mapPins } from './trip-model.js';
import { dayColour, dayPlacePins } from './places-model.js';

const CITY_ZOOM = 13;
const STREET_ZOOM = 16; // the closest a day's places are framed: they can be a few doors apart

// `pane` holds the whole panel, `canvas` is the map inside it. Only people who can pin are told how to.
// With `onOpenStop`, a stop's popup on the route map offers to open its days.
export function createMapPanel({ pane, canvas, canPin = () => false, onOpenStop = null }) {
  let groups = [];
  let coords = new Map();
  let stopId = null; // the stop whose days are shown; null draws the route
  let dayId = null; // the chosen day chip; null shows all of the stop's days
  let pointedStop = null;
  let pointedDay = null;
  let unavailable = false;
  let onPoint = () => {};

  const toggle = (text, handler, className) => {
    const button = el('button', { type: 'button', class: className, text });
    button.addEventListener('click', handler);
    return button;
  };
  const chips = el('div', { class: 'map-days', role: 'group', 'aria-label': 'Day' });
  const empty = el('p', { class: 'muted small map-empty', hidden: true });
  pane.prepend(chips);
  pane.append(empty);

  const tripMap = createTripMap({
    section: canvas,
    canvas,
    onUnavailable: () => { unavailable = true; pane.hidden = true; },
  });
  tripMap.onPoint((id) => onPoint(stopId === null ? id : null));

  const groupOfDay = (id) => groups.find((group) => group.days.some((day) => day.id === id));
  const highlight = () => tripMap.highlight(stopId === null ? pointedStop : pointedDay);

  function drawChips(days) {
    const hadFocus = chips.contains(document.activeElement);
    chips.replaceChildren(...[null, ...days].map((day) => {
      const chip = toggle(day ? `Day ${day.number}` : 'All', () => { dayId = day ? day.id : null; draw(); }, 'map-day');
      chip.setAttribute('aria-pressed', String((day ? day.id : null) === dayId));
      if (day) chip.style.setProperty('--pin', dayColour(day.number));
      return chip;
    }));
    if (hadFocus) chips.querySelector('[aria-pressed="true"]')?.focus();
  }

  function routeView() {
    const pins = mapPins(groups);
    const line = pins.map((pin) => [pin.latitude, pin.longitude]);
    if (!onOpenStop) return { pins, line };
    return { pins: pins.map((pin) => ({ ...pin, action: { text: 'Open days', run: () => onOpenStop(pin.stopId) } })), line };
  }

  function stopView() {
    const group = groups.find((item) => item.stop.id === stopId);
    const days = group ? group.days : [];
    if (!days.some((day) => day.id === dayId)) dayId = null;
    drawChips(days);
    const center = group && hasCoordinates(group.stop) ? group.stop : null;
    return { ...dayPlacePins(days, coords, dayId), center, zoom: CITY_ZOOM, maxZoom: STREET_ZOOM };
  }

  function draw() {
    const onStop = stopId !== null;
    const { pins, ...options } = onStop ? stopView() : routeView();
    pane.hidden = unavailable || (!pins.length && !options.center);
    if (pane.hidden) return;
    chips.hidden = !onStop;
    empty.hidden = !onStop || pins.length > 0;
    empty.textContent = canPin() ? 'No places pinned yet. Select text in a day plan and press 📍.' : 'No places pinned yet.';
    tripMap.update(pins, options);
    highlight();
  }

  return {
    render(next) {
      ({ groups, coords } = next);
      const nextStop = next.stopId ?? null;
      if (nextStop !== stopId) { stopId = nextStop; dayId = null; pointedDay = null; }
      draw();
    },
    // The stop or day being pointed at in the lists; null when nothing is.
    highlightStop(id) {
      pointedStop = id;
      if (stopId === null) highlight();
    },
    showDay(id) {
      pointedDay = id;
      if (stopId !== null) highlight();
    },
    // False when there is no map to show the place on.
    showPlace(id, placeId) {
      const group = groupOfDay(id);
      if (!group || group.stop.id !== stopId || unavailable || !coords.has(placeId)) return false;
      dayId = id;
      pointedDay = null;
      draw();
      tripMap.open(placeId);
      pane.scrollIntoView({ block: 'nearest' });
      return true;
    },
    onPoint: (handler) => { onPoint = handler; },
  };
}
