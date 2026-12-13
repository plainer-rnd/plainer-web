// The map above the trip lists and its two modes: the route's stops, or the places pinned in the day plans.
import { el } from './dom.js';
import { createTripMap } from './trip-map.js';
import { hasCoordinates, mapPins } from './trip-model.js';
import { dayColour, dayPlacePins } from './places-model.js';

const CITY_ZOOM = 13;

// `pane` holds the whole panel, `canvas` is the map inside it. Only people who can pin are told how to.
export function createMapPanel({ pane, canvas, canPin = () => false }) {
  let groups = [];
  let coords = new Map();
  let mode = 'route';
  let stopKey = null;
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
  const modes = [['route', 'Route'], ['days', 'Days']].map(([value, text]) => [value, toggle(text, () => setMode(value), 'map-mode')]);
  const stopSelect = el('select', { class: 'map-stop', 'aria-label': 'Stop' });
  const chips = el('div', { class: 'map-days', role: 'group', 'aria-label': 'Day' });
  const empty = el('p', { class: 'muted small map-empty', hidden: true });
  const bar = el('div', { class: 'map-bar' }, [el('div', { class: 'map-modes', role: 'group', 'aria-label': 'Map shows' }, modes.map(([, button]) => button))]);
  pane.prepend(bar, chips);
  pane.append(empty);

  stopSelect.addEventListener('change', () => { stopKey = stopSelect.value; dayId = null; draw(); });

  const tripMap = createTripMap({
    section: canvas,
    canvas,
    onUnavailable: () => { unavailable = true; pane.hidden = true; },
  });
  tripMap.onPoint((id) => onPoint(mode === 'route' ? id : null));

  const keyOf = (group) => String(group.stop.id);
  // Every stop on the map can be looked at, with or without days.
  const choosable = () => groups.filter((group) => group.days.length || hasCoordinates(group.stop));
  const groupOfDay = (id) => groups.find((group) => group.days.some((day) => day.id === id));
  const highlight = () => tripMap.highlight(mode === 'route' ? pointedStop : pointedDay);

  function setMode(value) {
    mode = value;
    draw();
  }

  function drawControls(stops, group) {
    stopSelect.replaceChildren(...stops.map((item) => el('option', { value: keyOf(item), text: item.stop.name })));
    stopSelect.value = stopKey ?? '';
    const hadFocus = chips.contains(document.activeElement);
    const days = group ? group.days : [];
    chips.replaceChildren(...[null, ...days].map((day) => {
      const chip = toggle(day ? `Day ${day.number}` : 'All', () => { dayId = day ? day.id : null; draw(); }, 'map-day');
      chip.setAttribute('aria-pressed', String((day ? day.id : null) === dayId));
      if (day) chip.style.setProperty('--pin', dayColour(day.number));
      return chip;
    }));
    if (hadFocus) chips.querySelector('[aria-pressed="true"]')?.focus();
  }

  function draw() {
    const routePins = mapPins(groups);
    const anyPlaces = dayPlacePins(groups.flatMap((group) => group.days), coords).pins.length > 0;
    pane.hidden = unavailable || (!routePins.length && !anyPlaces);
    if (pane.hidden) return;
    modes.forEach(([value, button]) => button.setAttribute('aria-pressed', String(value === mode)));
    // The stop picker exists only while it applies.
    if (mode !== 'days') stopSelect.remove();
    else if (!stopSelect.isConnected) bar.append(stopSelect);
    chips.hidden = mode !== 'days';
    empty.hidden = true;

    if (mode === 'route') {
      tripMap.update(routePins, { line: routePins.map((pin) => [pin.latitude, pin.longitude]) });
    } else {
      const stops = choosable();
      let group = stops.find((item) => keyOf(item) === stopKey);
      if (!group) {
        group = stops.find((item) => dayPlacePins(item.days, coords).pins.length)
          || stops.find((item) => item.days.length) || stops[0];
        stopKey = group ? keyOf(group) : null;
      }
      if (!group?.days.some((day) => day.id === dayId)) dayId = null;
      drawControls(stops, group);
      const { pins, line } = dayPlacePins(group ? group.days : [], coords, dayId);
      empty.hidden = pins.length > 0;
      empty.textContent = canPin() ? 'No places pinned yet. Select text in a day plan and press 📍.' : 'No places pinned yet.';
      const center = group && hasCoordinates(group.stop) ? group.stop : null;
      tripMap.update(pins, { line, center, zoom: CITY_ZOOM });
    }
    highlight();
  }

  return {
    render(next) {
      ({ groups, coords } = next);
      draw();
    },
    // The stop or day being pointed at in the lists; null when nothing is.
    highlightStop(id) {
      pointedStop = id;
      if (mode === 'route') highlight();
    },
    showDay(id) {
      pointedDay = id;
      if (mode !== 'days') return;
      const group = id === null ? null : groupOfDay(id);
      if (group && keyOf(group) !== stopKey) {
        stopKey = keyOf(group);
        dayId = null;
        draw();
      } else highlight();
    },
    // False when there is no map to show the place on.
    showPlace(id, placeId) {
      const group = groupOfDay(id);
      if (!group || unavailable || !coords.has(placeId)) return false;
      mode = 'days';
      stopKey = keyOf(group);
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
