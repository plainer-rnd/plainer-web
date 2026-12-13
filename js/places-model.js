// Places pinned in day plans (no DOM, no network). A pin is an ordinary link to a Google Maps search that
// carries the place ID; the server reads the same shape (PlacePinReader).

const PLACE_ID = /^[A-Za-z0-9_-]{1,255}$/;

// Day colours, checked for colour-blind separation. They repeat, so pins also carry the day number.
export const PIN_COLOURS = ['#2a78d6', '#c4550a', '#0f8a66', '#7b4fc9', '#c43d6b', '#8a6d00', '#007fa8', '#b3362b'];

export function dayColour(dayNumber) {
  return PIN_COLOURS[(dayNumber - 1) % PIN_COLOURS.length];
}

export function pinHref(placeId, name) {
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: name, query_place_id: placeId })}`;
}

export function parsePinHref(href) {
  let url;
  try {
    url = new URL(href);
  } catch (error) {
    return null;
  }
  const isSearch = (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname === 'www.google.com' && url.pathname === '/maps/search/';
  const placeId = url.searchParams.get('query_place_id');
  return isSearch && url.searchParams.get('api') === '1' && PLACE_ID.test(placeId || '') ? placeId : null;
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" };

const decode = (text) => text.replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/g, (entity, name) => ENTITIES[name]);

const LINK = /<a\b[^>]*?\shref=(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;

// The pins of one plan, in text order.
export function readPins(description) {
  const pins = [];
  for (const [, double, single, inner] of String(description || '').matchAll(LINK)) {
    const placeId = parsePinHref(decode(double ?? single ?? ''));
    if (placeId) pins.push({ placeId, name: decode(inner.replace(/<[^>]*>/g, '')).trim() });
  }
  return pins;
}

// Map pins for the given days: one per place, labelled "day·position". With `dayId`, only that day, joined by a
// line in the order of its text. `coords` maps place ID to { latitude, longitude }.
export function dayPlacePins(days, coords, dayId = null) {
  const places = new Map();
  const line = [];
  const missing = new Set();
  days.filter((day) => dayId === null || day.id === dayId).forEach((day) => {
    readPins(day.description).forEach(({ placeId, name }, index) => {
      const at = coords.get(placeId);
      if (!at) {
        missing.add(placeId);
        return;
      }
      if (dayId !== null) line.push([at.latitude, at.longitude]);
      if (!places.has(placeId)) places.set(placeId, { placeId, name, at, visits: new Map() });
      const { visits } = places.get(placeId);
      if (!visits.has(day.id)) visits.set(day.id, { number: day.number, positions: [] });
      visits.get(day.id).positions.push(index + 1);
    });
  });

  const pins = [...places.values()].map(({ placeId, name, at, visits }) => {
    const numbers = [...visits.values()].map((visit) => visit.number);
    const when = `${numbers.length === 1 ? 'Day' : 'Days'} ${numbers.join(', ')}`;
    return {
      id: placeId,
      dayIds: [...visits.keys()],
      label: [...visits.values()].map((visit) => `${visit.number}·${visit.positions.join(',')}`).join(' '),
      title: `${when}: ${name}`,
      heading: name,
      meta: when,
      latitude: at.latitude,
      longitude: at.longitude,
      colour: dayColour(numbers[0]),
      href: pinHref(placeId, name),
    };
  });
  return { pins, line, missing: [...missing] };
}
