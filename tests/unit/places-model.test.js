const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../../js/places-model.js');

const link = (m, id, name) => `<a target="_blank" href="${m.pinHref(id, name).replace(/&/g, '&amp;')}">${name}</a>`;
const coords = new Map([['a', { latitude: 1, longitude: 2 }], ['b', { latitude: 3, longitude: 4 }]]);

test('a pin link round-trips its place ID', async () => {
  const m = await load();
  const href = m.pinHref('abc_-1', 'A & B');
  assert.equal(href, 'https://www.google.com/maps/search/?api=1&query=A+%26+B&query_place_id=abc_-1');
  assert.equal(m.parsePinHref(href), 'abc_-1');
});

test('other links are not pins', async () => {
  const { parsePinHref } = await load();
  for (const href of [
    'https://evil.com/maps/search/?api=1&query_place_id=a',
    'https://www.google.com/maps/place/?api=1&query_place_id=a',
    'https://www.google.com/maps/search/?query_place_id=a',
    'https://www.google.com/maps/search/?api=1&query_place_id=',
    'https://www.google.com/maps/search/?api=1&query_place_id=..%2Fx%3Fy%3D1',
    'https://www.google.com/maps/search/?api=1&query_place_id=a%0A',
    'mailto:a@b.c', 'not a url', '', null,
  ]) assert.equal(parsePinHref(href), null, String(href));
});

test('readPins returns the pinned words in text order, as plain text', async () => {
  const m = await load();
  const html = `<p>${link(m, 'b', '<strong>Trevi</strong> &amp; more')} then <a href="https://x.co">x</a> ${link(m, 'a', 'Forum')}</p>`;
  assert.deepEqual(m.readPins(html), [{ placeId: 'b', name: 'Trevi & more' }, { placeId: 'a', name: 'Forum' }]);
  assert.deepEqual(m.readPins('plain https://www.google.com/maps/search/?api=1&query_place_id=a'), []);
  assert.deepEqual(m.readPins(null), []);
});

test('day colours repeat after eight', async () => {
  const { dayColour, PIN_COLOURS } = await load();
  assert.equal(PIN_COLOURS.length, 8);
  assert.equal(dayColour(1), dayColour(9));
  assert.notEqual(dayColour(1), dayColour(2));
});

test('one day: a repeated place is one pin with both positions, and the line follows the text', async () => {
  const m = await load();
  const day = { id: 40, number: 4, description: `<p>${link(m, 'a', 'Forum')} ${link(m, 'b', 'Trevi')} ${link(m, 'a', 'Forum')}</p>` };
  const { pins, line, missing } = m.dayPlacePins([day], coords, 40);
  assert.deepEqual(pins.map((p) => [p.id, p.label]), [['a', '4·1,3'], ['b', '4·2']]);
  assert.deepEqual(line, [[1, 2], [3, 4], [1, 2]]);
  assert.deepEqual(missing, []);
  assert.deepEqual(
    [pins[0].title, pins[0].heading, pins[0].meta, pins[0].href, pins[0].colour, pins[0].dayIds],
    ['Day 4: Forum', 'Forum', 'Day 4', m.pinHref('a', 'Forum'), m.dayColour(4), [40]],
  );
});

test('all days: no line, and a place on two days is one pin listing both', async () => {
  const m = await load();
  const days = [
    { id: 40, number: 4, description: link(m, 'a', 'Forum') },
    { id: 50, number: 5, description: link(m, 'a', 'Forum again') },
    { id: 60, number: 6, description: link(m, 'b', 'Trevi') },
  ];
  const { pins, line } = m.dayPlacePins(days, coords);
  assert.deepEqual(line, []);
  assert.deepEqual(pins.map((p) => p.label), ['4·1 5·1', '6·1']);
  assert.deepEqual([pins[0].colour, pins[0].dayIds, pins[0].title, pins[0].meta], [m.dayColour(4), [40, 50], 'Days 4, 5: Forum', 'Days 4, 5']);
});

test('a place without coordinates is reported, has no pin, and keeps its number', async () => {
  const m = await load();
  const day = { id: 40, number: 4, description: `${link(m, 'gone', 'Old')} <p>${link(m, 'b', 'Trevi')}</p>` };
  const { pins, missing, line } = m.dayPlacePins([day], coords, 40);
  assert.deepEqual(pins.map((p) => p.label), ['4·2']);
  assert.deepEqual(missing, ['gone']);
  assert.deepEqual(line, [[3, 4]]);
});
