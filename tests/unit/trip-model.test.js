import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stopFromDto, dayFromDto, plainLines, stopMeta, buildItinerary, tripDatesLabel, dayDateLabel,
  overviewOf, validationValue, sharedPeople, parseTripId, plural,
  MAX_PLAN_CHARS, visibleLength, planCounter, isHtml, planToHtml,
} from '../../js/trip-model.js';

test('plainLines turns rich text into safe plain lines', () => {
  assert.deepEqual(plainLines('<p>Visit <b>Akershus</b> &amp; the park.</p><p>Lunch</p>'), ['Visit Akershus & the park.', 'Lunch']);
  assert.deepEqual(plainLines('<ul><li>One</li><li>Two</li></ul>'), ['• One', '• Two']);
  assert.deepEqual(plainLines('Line one<br>Line two'), ['Line one', 'Line two']);
  assert.deepEqual(plainLines('<p>&nbsp;</p>'), []);
  assert.deepEqual(plainLines(null), []);
  assert.deepEqual(plainLines('<script>alert(1)</script>Hi'), ['alert(1)Hi']); // tags dropped; the text is only ever shown via textContent
});

test('stopFromDto and dayFromDto fall back gracefully', () => {
  assert.deepEqual(stopFromDto({ id: 1, order: 2, location: { name: 'Oslo' }, transport: 'Train', plannedDays: 3 }), { id: 1, order: 2, name: 'Oslo', plannedDays: 3, transport: 'Train', latitude: 0, longitude: 0 });
  assert.deepEqual(stopFromDto({ id: 2 }), { id: 2, order: 0, name: 'Unnamed stop', plannedDays: 1, transport: null, latitude: 0, longitude: 0 });
  assert.deepEqual([stopFromDto({ id: 3, location: { latitude: 59.9, longitude: 10.7 } }).latitude, stopFromDto({ id: 3, location: { latitude: '59.9', longitude: 'x' } }).longitude], [59.9, 0]);
  assert.deepEqual(dayFromDto({ id: 5, routeStopId: 1, order: 0, title: ' Hi ', description: '<p>x</p>' }), { id: 5, order: 0, stopId: 1, title: 'Hi', description: '<p>x</p>', plan: ['x'] });
});

test('stopMeta reads like the app', () => {
  assert.equal(stopMeta({ plannedDays: 1, transport: 'Train' }, 7), 'Planned: 1 · Actual: 7 · Train');
  assert.equal(stopMeta({ plannedDays: 7, transport: null }, 3), 'Planned: 7 · Actual: 3');
});

test('buildItinerary orders stops and days and numbers days across the trip', () => {
  const stops = [{ id: 2, order: 1, name: 'B' }, { id: 1, order: 0, name: 'A' }];
  const days = [
    { id: 30, stopId: 2, order: 2, plan: [] },
    { id: 10, stopId: 1, order: 0, plan: [] },
    { id: 20, stopId: 1, order: 1, plan: [] },
    { id: 99, stopId: 77, order: 5, plan: [] },
  ];
  const groups = buildItinerary(stops, days);
  assert.deepEqual(groups.map((g) => g.stop.name), ['A', 'B', 'Other days']);
  assert.deepEqual(groups.flatMap((g) => g.days.map((d) => `${d.id}:${d.number}`)), ['10:1', '20:2', '30:3', '99:4']);
});

test('trip dates are a range when the number of days is known', () => {
  const start = new Date(2026, 10, 8);
  assert.equal(tripDatesLabel(start, 14), '8 – 21 Nov 2026');
  assert.equal(tripDatesLabel(new Date(2026, 10, 28), 5), '28 Nov – 2 Dec 2026');
  assert.equal(tripDatesLabel(start, 1), 'Starts 8 Nov 2026');
  assert.equal(tripDatesLabel(null, 5), 'Dates not set');
  assert.equal(tripDatesLabel(new Date(2026, 11, 30), 5), '30 Dec 2026 – 3 Jan 2027');
  assert.equal(dayDateLabel(start, { number: 2 }), 'Mon 9 Nov');
  assert.equal(dayDateLabel(null, { number: 2 }), '');
});

test('overview mirrors the app: progress by days with a plan, validation count or OK', () => {
  const days = [{ plan: ['a'] }, { plan: [] }, { plan: ['b'] }];
  const overview = overviewOf([{}, {}], days, { errorCount: 1, warningCount: 2 });
  assert.equal(overview.progressPercent, 67);
  assert.equal(overview.progressLabel, '2 of 3 days have a plan');
  assert.equal(validationValue(overview), '3');
  assert.equal(validationValue(overviewOf([], [], { errorCount: 0, warningCount: 0 })), 'OK');
  assert.equal(validationValue(overviewOf([], [], null)), '–');
  assert.equal(overviewOf([], [], null).progressLabel, 'No days planned yet');
});

test('sharedPeople, parseTripId and plural', () => {
  assert.deepEqual(sharedPeople([{ sharedWith: 'olena@x.co' }, { sharedWith: null }]).map((p) => p.initial), ['O']);
  assert.equal(parseTripId('?id=42'), '42');
  assert.equal(parseTripId('?id=abc'), null);
  assert.equal(parseTripId(''), null);
  assert.equal(plural(1, 'day'), '1 day');
  assert.equal(plural(2, 'validation issue'), '2 validation issues');
});

import { insertIndexForStop, dayMoveIndex, stopMoveIds, duplicateDayBody, newTripBody } from '../../js/trip-model.js';

test('structure helpers: insertion index, day moves, stop moves', () => {
  const stops = [{ id: 1, order: 0, name: 'A' }, { id: 2, order: 1, name: 'B' }, { id: 3, order: 2, name: 'C' }];
  const days = [
    { id: 10, stopId: 1, order: 0, plan: [] }, { id: 11, stopId: 1, order: 1, plan: [] },
    { id: 20, stopId: 2, order: 2, plan: [] },
  ];
  const groups = buildItinerary(stops, days);
  assert.equal(insertIndexForStop(groups, 1), 2);
  assert.equal(insertIndexForStop(groups, 2), 3);
  assert.equal(insertIndexForStop(groups, 3), 3); // a stop with no days: after everything before it

  assert.equal(dayMoveIndex(groups, groups[0].days[0], 1), 1);
  assert.equal(dayMoveIndex(groups, groups[0].days[1], -1), 0);
  assert.equal(dayMoveIndex(groups, groups[0].days[0], -1), null);
  assert.equal(dayMoveIndex(groups, groups[0].days[1], 1), null); // does not cross into the next stop

  assert.deepEqual(stopMoveIds(stops, 2, -1), [2, 1, 3]);
  assert.deepEqual(stopMoveIds(stops, 2, 1), [1, 3, 2]);
  assert.equal(stopMoveIds(stops, 1, -1), null);
  assert.equal(stopMoveIds(stops, 3, 1), null);
});

test('duplicateDayBody and newTripBody', () => {
  assert.deepEqual(duplicateDayBody({ stopId: 4, title: 'T', description: '<p><b>a</b> &amp; b</p>' }, 7), { routeStopId: 4, order: 7, title: 'T', description: '<p><b>a</b> &amp; b</p>' });
  assert.deepEqual(duplicateDayBody({ stopId: 4, title: '', description: '' }, 0), { routeStopId: 4, order: 0, title: null, description: '' });
  assert.deepEqual(newTripBody('Rome', new Date(2026, 4, 1)), { name: 'Rome', startDate: '2026-05-01T00:00:00Z', description: null, isDraft: true });
});

import { moveItem, stopDropIds, dayDropOrder } from '../../js/trip-model.js';

test('drag and drop helpers', () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(moveItem(items, 1, 3, true).map((i) => i.id), [2, 3, 1]);
  assert.deepEqual(moveItem(items, 3, 1, false).map((i) => i.id), [3, 1, 2]);
  assert.equal(moveItem(items, 9, 1, false), items);

  const stops = [{ id: 1, order: 0 }, { id: 2, order: 1 }, { id: 3, order: 2 }];
  assert.deepEqual(stopDropIds(stops, 1, 3, true), [2, 3, 1]);
  assert.equal(stopDropIds(stops, 2, 1, true), null); // dropped where it already is
  assert.equal(stopDropIds(stops, 2, 3, false), null);

  const groups = buildItinerary(
    [{ id: 1, order: 0, name: 'A' }, { id: 2, order: 1, name: 'B' }],
    [{ id: 10, stopId: 1, order: 0, plan: [] }, { id: 11, stopId: 1, order: 1, plan: [] }, { id: 12, stopId: 1, order: 2, plan: [] }, { id: 20, stopId: 2, order: 3, plan: [] }],
  );
  const [a, b, c] = groups[0].days;
  assert.equal(dayDropOrder(groups, a, c, true), 2);
  assert.equal(dayDropOrder(groups, c, a, false), 0);
  assert.equal(dayDropOrder(groups, a, b, false), null);
  assert.equal(dayDropOrder(groups, a, groups[1].days[0], false), null); // other stop
  const second = groups[1].days[0];
  assert.equal(dayDropOrder(groups, second, second, true), null);
});

import { shareErrorMessage, pdfFileName } from '../../js/trip-model.js';

test('share error messages and pdf file names', () => {
  assert.match(shareErrorMessage(404, 'a@x.co'), /a@x\.co doesn’t have a Plainer account/);
  assert.match(shareErrorMessage(0, 'a@x.co'), /internet/);
  assert.match(shareErrorMessage(500, 'a@x.co'), /Couldn’t share/);
  assert.equal(pdfFileName('2 weeks in Norway'), 'Plainer – 2 weeks in Norway.pdf');
  assert.equal(pdfFileName('a/b:c*?"<>|d'), 'Plainer – a b c d.pdf');
  assert.equal(pdfFileName('   '), 'Plainer – Trip.pdf');
});

test('importFileProblem checks presence, size and type', async () => {
  const { importFileProblem } = await import('../../js/trip-model.js');
  assert.equal(importFileProblem(null), 'Choose a PDF file first.');
  assert.equal(importFileProblem({ name: 'a.pdf', size: 0 }), 'That file is empty.');
  assert.equal(importFileProblem({ name: 'a.pdf', size: 3 * 1024 * 1024 + 1 }), 'That file is larger than 3 MB.');
  assert.equal(importFileProblem({ name: 'a.docx', size: 10, type: '' }), 'Choose a PDF file.');
  assert.equal(importFileProblem({ name: 'plan.PDF', size: 10, type: '' }), null);
  assert.equal(importFileProblem({ name: 'plan', size: 10, type: 'application/pdf' }), null);
});

test('importOutcome separates rejected, clean and partial imports', async () => {
  const { importOutcome } = await import('../../js/trip-model.js');
  assert.deepEqual(importOutcome({ rejectionReason: 'Not a trip.', tripId: null }), { created: false, reason: 'Not a trip.' });
  assert.equal(importOutcome({ tripId: null }).created, false);
  const clean = importOutcome({ tripId: 9, tripName: 'Rome', routeStopCount: 2, dayCount: 5, routeStops: [{ name: 'Rome', daysMissing: false }], unresolvedStopNames: [] });
  assert.equal(clean.needsReview, false);
  assert.equal(clean.dayCount, 5);
  const partial = importOutcome({ tripId: 9, tripName: 'Rome', routeStopCount: 2, dayCount: 5, routeStops: [{ name: 'Rome', daysMissing: true }], unresolvedStopNames: ['Atlantis'] });
  assert.deepEqual([partial.needsReview, partial.partial, partial.unresolved], [true, ['Rome'], ['Atlantis']]);
});

test('importErrorMessage', async () => {
  const { importErrorMessage } = await import('../../js/trip-model.js');
  assert.match(importErrorMessage(0), /internet/);
  assert.equal(importErrorMessage(400, 'The file is not a PDF.'), 'The file is not a PDF.');
  assert.equal(importErrorMessage(400, 'Request failed with status 400'), 'That file can’t be imported.');
  assert.match(importErrorMessage(500, 'x'), /Couldn’t import/);
});

test('AI helpers', async () => {
  const m = await import('../../js/trip-model.js');
  assert.equal(m.expressProblem('  '), 'Describe your trip first.');
  assert.equal(m.expressProblem('x'.repeat(501)), 'Please keep it under 500 characters.');
  assert.equal(m.expressProblem('Rome'), null);
  assert.match(m.aiErrorMessage(0), /didn’t get an answer/);
  assert.match(m.aiErrorMessage(429, 'Request failed with status 429'), /Too many/);
  assert.equal(m.aiErrorMessage(400, 'Instructions are required.'), 'Instructions are required.');
  assert.equal(m.aiErrorMessage(500, 'The AI service is busy.'), 'The AI service is busy.');
  assert.match(m.aiErrorMessage(500, 'Request failed with status 500'), /Couldn’t plan that right now/);
  const groups = [{ stop: { id: 1 }, days: [{}, {}] }, { stop: { id: 2 }, days: [{}] }, { stop: { id: 3 }, days: [] }];
  assert.equal(m.daysBeforeStop(groups, 1), 0);
  assert.equal(m.daysBeforeStop(groups, 2), 2);
  assert.equal(m.daysBeforeStop(groups, 3), 3);
  assert.deepEqual(m.generatedDaysBody(2, 2, [{ name: 'A', description: '<p>x</p>' }, { name: '', description: null }]),
    { routeStopId: 2, order: 2, days: [{ title: 'A', description: '<p>x</p>' }, { title: null, description: '' }] });
  assert.equal(m.importOutcome({ tripId: null }, 'custom').reason, 'custom');
});

test('mapPins numbers stops like the route list and leaves out places without coordinates', async () => {
  const { mapPins } = await import('../../js/trip-model.js');
  const stop = (id, name, latitude, longitude) => ({ id, name, latitude, longitude, plannedDays: 2, transport: null });
  const groups = [
    { stop: stop(1, 'Oslo', 59.9, 10.7), days: [{}, {}] },
    { stop: stop(2, 'Nowhere', 0, 0), days: [] },
    { stop: stop(3, 'Bad', 123, 10), days: [] },
    { stop: stop(4, 'Bergen', 60.4, 5.3), days: [{}] },
    { stop: { id: null, name: 'Other days', latitude: 1, longitude: 1 }, days: [{}] },
  ];
  const pins = mapPins(groups);
  assert.deepEqual(pins.map((p) => [p.label, p.title]), [['1', 'Stop 1: Oslo'], ['4', 'Stop 4: Bergen']]);
  assert.deepEqual([pins[0].stopId, pins[0].heading], [1, '1. Oslo']);
  assert.equal(pins[0].meta, 'Planned: 2 · Actual: 2');
  assert.deepEqual(mapPins([]), []);
});

test('visibleLength counts like the server: whitespace runs once, ends trimmed', () => {
  assert.equal(visibleLength(''), 0);
  assert.equal(visibleLength(null), 0);
  assert.equal(visibleLength('  Plain \n\n text  '), 10);
  assert.equal(visibleLength('a\u00A0b'), 3);
});

test('planCounter shows only near the limit and flags going over it', () => {
  assert.equal(planCounter(100), null);
  assert.deepEqual(planCounter(3600), { over: false, text: `3600 / ${MAX_PLAN_CHARS} characters` });
  assert.deepEqual(planCounter(MAX_PLAN_CHARS), { over: false, text: `${MAX_PLAN_CHARS} / ${MAX_PLAN_CHARS} characters` });
  assert.deepEqual(planCounter(MAX_PLAN_CHARS + 1), { over: true, text: `Day plan is too long: ${MAX_PLAN_CHARS + 1} / ${MAX_PLAN_CHARS} characters` });
});

test('planToHtml keeps HTML and turns plain text into escaped paragraphs', () => {
  assert.equal(isHtml('<p>x</p>'), true);
  assert.equal(isHtml('a < b'), false);
  assert.equal(planToHtml('<p><b>x</b></p>'), '<p><b>x</b></p>');
  assert.equal(planToHtml('Fish & chips\n\n  then 1 < 2 walks '), '<p>Fish &amp; chips</p><p>then 1 &lt; 2 walks</p>');
  assert.equal(planToHtml(''), '');
});
