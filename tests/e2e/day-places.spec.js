const { test, expect } = require('@playwright/test');
const { installFakeFirebase } = require('./fake-firebase');
const { mockApi, signIn, sampleDetails, KNOWN_LINK } = require('./fake-api');

const href = (id, name) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${id}`;
const link = (id, name) => `<a href="${href(id, name).replace(/&/g, '&amp;')}">${name}</a>`;

function withPlan(description, dayId = 101) {
  const details = JSON.parse(JSON.stringify(sampleDetails));
  details[1].days.find((day) => day.id === dayId).description = description;
  return details;
}

const saves = (requests) => requests.filter((r) => r.method === 'PUT' && r.path === '/api/trips/1/days/101');

test.beforeEach(async ({ page }) => {
  await installFakeFirebase(page);
  await signIn(page);
});

async function openTrip(page, options = {}) {
  const requests = [];
  await mockApi(page, { requests, ...options });
  await page.goto('/trip/?id=1&stop=11');
  return requests;
}

async function openEditor(page) {
  await page.getByRole('button', { name: 'Edit plan for day 1' }).click();
  const plan = page.getByRole('textbox', { name: 'plan for day 1' });
  await expect(plan).toBeFocused();
  return plan;
}

// Selects the first `length` characters of the plan, as a mouse drag would.
async function selectFirstWord(page, length) {
  await page.evaluate((count) => {
    const body = document.querySelector('.rich-editor-body [role="textbox"]');
    const text = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(text, 0, text, count);
  }, length);
}

const pinButton = (page) => page.getByRole('button', { name: 'Pin a place' });
const dialog = (page) => page.getByRole('dialog');
const done = (page) => page.getByRole('button', { name: 'Done' }).click();
const pick = (page) => dialog(page).getByRole('button', { name: /^Stavanger/ }).click();
const confirm = (page) => dialog(page).getByRole('button', { name: 'Pin', exact: true }).click();

test('pinning the selected words searches near the stop and links them', async ({ page }) => {
  const requests = await openTrip(page);
  await openEditor(page);
  await selectFirstWord(page, 8);
  await pinButton(page).click();
  await expect(dialog(page).getByRole('searchbox', { name: 'Place' })).toHaveValue('Akershus');
  await pick(page);
  await confirm(page);
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  const html = saves(requests)[0].body.description;
  expect(html).toContain('query=Akershus&amp;query_place_id=g-Stavanger');
  expect(html).toMatch(/>Akershus<\/a> Fortress/);
  expect(requests.find((r) => r.path === '/api/trips/1/locations').search).toContain('routeStopId=11');
  await expect(page.locator('#day-101-plan a.place-chip')).toHaveText('Akershus');
});

test('with nothing selected the place’s name is inserted as a pin, and later typing stays outside it', async ({ page }) => {
  const requests = await openTrip(page, { details: withPlan('') });
  await openEditor(page);
  await pinButton(page).click();
  await dialog(page).getByRole('searchbox', { name: 'Place' }).fill('Stav');
  await pick(page);
  await confirm(page);
  const plan = page.getByRole('textbox', { name: 'plan for day 1' });
  await expect(plan.locator('a')).toHaveText('Stavanger');
  await expect(plan).toBeFocused();
  await page.keyboard.type('by boat');
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toMatch(/>Stavanger<\/a> by boat/);
});

test('typing at the end of an existing pin is not added to it', async ({ page }) => {
  const requests = await openTrip(page, { details: withPlan(`<p>See ${link('g-x', 'Fortress')}</p>`) });
  await openEditor(page);
  await page.keyboard.press('End');
  await page.keyboard.type('walls');
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toMatch(/>Fortress<\/a>walls/);
});

test('a pin can be moved to another place or removed, keeping the words', async ({ page }) => {
  const requests = await openTrip(page, { details: withPlan(`<p>${link('g-x', 'Fortress')} walk</p>`) });
  await openEditor(page);
  await selectFirstWord(page, 3);
  await pinButton(page).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Change place');
  await dialog(page).getByRole('button', { name: 'Remove pin' }).click();
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toBe('<p>Fortress walk</p>');
});

test('cancelling changes nothing and keeps the editor and selection', async ({ page }) => {
  const requests = await openTrip(page);
  const plan = await openEditor(page);
  await selectFirstWord(page, 8);
  await pinButton(page).click();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(plan).toBeFocused();
  await expect.poll(() => page.evaluate(() => String(getSelection()))).toBe('Akershus');
  expect(saves(requests)).toHaveLength(0);
});

test('a place clicked on the small map is chosen', async ({ page }) => {
  await openTrip(page);
  await openEditor(page);
  await pinButton(page).click();
  await expect(dialog(page).locator('.fake-map')).toBeVisible();
  await page.evaluate(() => window.fakeMaps.maps.at(-1).listeners.click[0]({ placeId: 'g-Bergen', stop() {} }));
  await expect(dialog(page).locator('.place-chosen')).toContainText('Bergen');
  await expect(dialog(page).getByRole('button', { name: 'Pin', exact: true })).toBeEnabled();
});

test('the pin button is off for a selection across paragraphs', async ({ page }) => {
  await openTrip(page, { details: withPlan('<p>One</p><p>Two</p>') });
  await openEditor(page);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(pinButton(page)).toBeDisabled();
});

test('search still works when Google Maps cannot load', async ({ page }) => {
  await mockApi(page);
  await page.route('https://maps.googleapis.com/maps/api/js*', (route) => route.abort());
  await page.goto('/trip/?id=1&stop=11');
  await openEditor(page);
  await pinButton(page).click();
  await dialog(page).getByRole('searchbox', { name: 'Place' }).fill('Stav');
  await pick(page);
  await expect(dialog(page).getByRole('button', { name: 'Pin', exact: true })).toBeEnabled();
  await expect(dialog(page).locator('.place-map')).toBeHidden();
});

const pinned = (plans) => {
  const details = JSON.parse(JSON.stringify(sampleDetails));
  Object.entries(plans).forEach(([dayId, description]) => { details[1].days.find((day) => day.id === Number(dayId)).description = description; });
  return details;
};
const threeDays = () => pinned({
  101: `<p>${link('g-Oslo', 'Harbour')} then ${link('g-Lisbon', 'Railway')}</p>`,
  102: `<p>${link('g-Stavanger', 'Cliffs')}</p>`,
  103: `<p>${link('g-Bergen', 'Bryggen')}</p>`,
});

const openStop = (page, name) => page.getByRole('button', { name: `Open days for ${name}` }).click();
const mapLabels = (page) => page.locator('#pane-map .map-pin');
const stopSelect = (page) => page.getByRole('combobox', { name: 'Stop' });
const chip = (page, name) => page.getByRole('group', { name: 'Day', exact: true }).getByRole('button', { name, exact: true });
const lineLengths = (page) => page.evaluate(() => window.fakeMaps.lines.map((line) => line.options.path.length));

test('the trip page maps the route; a stop’s page shows its pins, then one day with its line', async ({ page }) => {
  await mockApi(page, { details: threeDays() });
  await page.goto('/trip/?id=1');
  await expect(mapLabels(page)).toHaveText(['1', '2', '3']);
  await openStop(page, 'Oslo');
  await expect(mapLabels(page)).toHaveText(['1·1', '1·2', '2·1']);
  await expect(chip(page, 'All')).toHaveAttribute('aria-pressed', 'true');
  expect(await lineLengths(page)).toEqual([]);
  await chip(page, 'Day 1').click();
  await expect(mapLabels(page)).toHaveText(['1·1', '1·2']);
  expect(await lineLengths(page)).toEqual([2]);
  await expect(chip(page, 'Day 1')).toBeFocused();
  await page.getByRole('button', { name: '← Route' }).click();
  await expect(mapLabels(page)).toHaveText(['1', '2', '3']);
});

test('pointing at or opening a day lights its pins and fades the others', async ({ page }) => {
  await openTrip(page, { details: threeDays() });
  await expect(mapLabels(page)).toHaveCount(3);
  await page.locator('[data-day-id="102"] .num').hover();
  await expect(page.locator('#pane-map .map-pin-wrap.is-active')).toHaveText('2·1');
  await expect(page.locator('#pane-map .map-pin-wrap.is-dim')).toHaveCount(2);
  await page.mouse.move(0, 0);
  await expect(page.locator('#pane-map .map-pin-wrap.is-dim')).toHaveCount(0);
  // the keyboard: opening a day does the same
  await page.getByRole('button', { name: 'Expand day 2' }).press('Enter');
  await expect(page.locator('#pane-map .map-pin-wrap.is-active')).toHaveText('2·1');
});

test('clicking a chip in a plan shows its day on the map with the place’s popup', async ({ page }) => {
  await openTrip(page, { details: threeDays() });
  await page.locator('#day-101-plan a.place-chip', { hasText: 'Railway' }).click();
  await expect(chip(page, 'Day 1')).toHaveAttribute('aria-pressed', 'true');
  const popup = page.locator('.map-infowindow');
  // the name shares the header row with Google's close button
  await expect(popup.locator('.map-infowindow-header')).toContainText('Railway');
  await expect(popup.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', /query_place_id=g-Lisbon/);
  await expect(page.getByRole('textbox', { name: 'plan for day 1' })).toHaveCount(0);
});

test('a stop with no pins says how to add one', async ({ page }) => {
  await openTrip(page);
  await expect(page.locator('#pane-map')).toContainText('No places pinned yet. Select text in a day plan and press 📍.');
  await expect(page.locator('#trip-map')).toBeVisible();
  await expect(mapLabels(page)).toHaveCount(0);
  await page.getByRole('button', { name: '← Route' }).click();
  await expect(mapLabels(page)).toHaveCount(3);
  await expect(page.locator('#pane-map .map-empty')).toBeHidden();
});

test('a new pin appears on the map without a reload', async ({ page }) => {
  await openTrip(page);
  await openEditor(page);
  await selectFirstWord(page, 8);
  await pinButton(page).click();
  await pick(page);
  await confirm(page);
  await done(page);
  await expect(mapLabels(page)).toHaveText(['1·1']);
});

test('a pasted pin link appears after it is saved', async ({ page }) => {
  const requests = await openTrip(page);
  await openEditor(page);
  await selectFirstWord(page, 8);
  page.once('dialog', (prompt) => prompt.accept(href('g-Bergen', 'x')));
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await done(page);
  await expect(mapLabels(page)).toHaveText(['1·1']);
  expect(requests.filter((r) => r.path === '/api/trips/1/places').length).toBe(1);
});

test('if places can’t be fetched the route map still works and nothing is called missing', async ({ page }) => {
  await mockApi(page, { details: threeDays(), placesStatus: 500 });
  await page.goto('/trip/?id=1');
  await expect(mapLabels(page)).toHaveText(['1', '2', '3']);
  await openStop(page, 'Oslo');
  await expect(page.locator('#day-101-plan a.place-chip').first()).not.toHaveAttribute('title', /.+/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a place Google no longer knows is marked on its chip', async ({ page }) => {
  await openTrip(page, { details: withPlan(`<p>${link('gone', 'Old mill')}</p>`) });
  await expect(page.locator('#day-101-plan a.place-chip')).toHaveAttribute('title', 'Place not found');
});

test('fourteen day chips do not make a phone scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const details = JSON.parse(JSON.stringify(sampleDetails));
  for (let i = 0; i < 12; i += 1) {
    details[1].days.push({ id: 500 + i, tripId: 1, routeStopId: 11, order: 10 + i, title: `More ${i}`, description: '' });
  }
  await openTrip(page, { details });
  await expect(page.getByRole('group', { name: 'Day', exact: true }).getByRole('button')).toHaveCount(15);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('a visitor with a share link sees the route, then a stop’s pins and chips, using only the preview', async ({ page }) => {
  await page.context().clearCookies();
  await page.addInitScript(() => sessionStorage.removeItem('fakeUser'));
  const requests = await (async () => {
    const calls = [];
    await mockApi(page, { requests: calls, details: threeDays() });
    await page.goto(`/join-shared-trip?code=${KNOWN_LINK}`);
    return calls;
  })();
  await expect(mapLabels(page)).toHaveText(['1', '2', '3']);
  await openStop(page, 'Oslo');
  await expect(mapLabels(page)).toHaveText(['1·1', '1·2', '2·1']);
  await page.locator('#day-101-plan a.place-chip', { hasText: 'Railway' }).click();
  await expect(chip(page, 'Day 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(mapLabels(page)).toHaveText(['1·1', '1·2']);
  await expect(page.locator('.map-infowindow')).toContainText('Railway');
  await chip(page, 'All').click();
  await page.locator('[data-day-id="102"] .num').hover();
  await expect(page.locator('#pane-map .map-pin-wrap.is-active')).toHaveText('2·1');
  expect(requests.filter((r) => r.path.startsWith('/api/trips'))).toEqual([]);
});

test('a visitor of a trip without pins is not told how to pin', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.removeItem('fakeUser'));
  await mockApi(page);
  await page.goto(`/join-shared-trip?code=${KNOWN_LINK}`);
  await openStop(page, 'Oslo');
  await expect(page.locator('#pane-map .map-empty')).toHaveText('No places pinned yet.');
});

test('a trip shared with you shows the pins but no way to pin', async ({ page }) => {
  const details = threeDays();
  details[5] = { ...details[1], trip: { ...sampleDetails[1].trip, id: 5, shareId: 50, sharedBy: 'Olena' } };
  await mockApi(page, { details });
  await page.goto('/trip/?id=5&stop=11');
  await expect(mapLabels(page)).toHaveText(['1·1', '1·2', '2·1']);
  await expect(page.locator('#day-101-plan a.place-chip')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Edit plan/ })).toHaveCount(0);
  await expect(pinButton(page)).toHaveCount(0);
});

const zooms = (page) => page.evaluate(() => { const map = window.fakeMaps?.maps[0]; const seen = map?.zooms || []; if (map) map.zooms = []; return seen; });
const maxZoom = (page) => page.evaluate(() => window.fakeMaps.maps[0].options.maxZoom ?? null);

test('switching days zooms straight to the pins, never in and then back out', async ({ page }) => {
  await mockApi(page, { details: threeDays() });
  await page.goto('/trip/?id=1');
  await expect.poll(() => zooms(page)).toEqual([10]); // the route stays at region scale
  await page.evaluate(() => { window.fakeMaps.fitZoom = 18; }); // places a few streets apart
  await openStop(page, 'Oslo');
  await expect.poll(() => zooms(page)).toEqual([16]);
  await chip(page, 'Day 1').click();
  await expect.poll(() => zooms(page)).toEqual([16]);
  // the limit is for framing only: the user can still zoom further
  await expect.poll(() => maxZoom(page)).toBeNull();
});

test('opening a days address directly frames its places no closer than street level', async ({ page }) => {
  await page.addInitScript(() => { window.fakeFitZoom = 22; }); // two places in one building
  await openTrip(page, { details: threeDays() });
  // the stop first, at city scale, until the places' positions arrive
  await expect.poll(() => page.evaluate(() => window.fakeMaps?.maps[0]?.zoom)).toBe(16);
  await expect.poll(() => maxZoom(page)).toBeNull();
});

// ---- review fixes ----

async function caretAt(page, offset) {
  // Opening the editor puts the caret at the end one frame later; setting it earlier would be undone.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await selectFirstWord(page, 0);
  await page.evaluate((at) => {
    const text = document.createTreeWalker(document.querySelector('.rich-editor-body [role="textbox"]'), NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(text, at, text, at);
  }, offset);
  await page.waitForTimeout(100); // the editor reads the caret on the next selection change
}

test('typing in front of a pin that starts a line is not added to it', async ({ page }) => {
  const requests = await openTrip(page, { details: withPlan(`<p>${link('g-x', 'Fortress')} walls</p>`) });
  await openEditor(page);
  await caretAt(page, 0);
  await page.keyboard.type('Old ');
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toMatch(/^<p>Old <a [^>]+>Fortress<\/a> walls<\/p>$/);
});

test('typing inside a pin stays part of it', async ({ page }) => {
  const requests = await openTrip(page, { details: withPlan(`<p>${link('g-x', 'Fortress')}</p>`) });
  await openEditor(page);
  await caretAt(page, 4);
  await page.keyboard.type('X');
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toContain('>FortXress</a>');
});

test('without a map a chip still opens Google Maps', async ({ page }) => {
  await mockApi(page, { details: withPlan(`<p>${link('g-Oslo', 'Harbour')}</p>`) });
  await page.route('https://maps.googleapis.com/maps/api/js*', (route) => route.abort());
  await page.context().route('https://www.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Maps</title>' }));
  await page.goto('/trip/?id=1&stop=11');
  await expect(page.locator('#pane-map')).toBeHidden();
  const opened = page.waitForEvent('popup', { timeout: 3000 });
  await page.locator('#day-101-plan a.place-chip').click();
  expect((await opened).url()).toContain('query_place_id=g-Oslo');
});

test('a key without a map ID hides the map instead of drawing no pins', async ({ page }) => {
  await mockApi(page);
  await page.route('**/js/config.js*', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export const config = { name: 'test', firebase: { apiKey: 'test', authDomain: 'test' }, apiBaseUrl: 'https://api.test' };
export const googleMaps = { apiKey: 'k', mapId: '' };`,
  }));
  await page.goto('/trip/?id=1&stop=11');
  await expect(page.locator('#days-list .day-row').first()).toBeVisible();
  await expect(page.locator('#pane-map')).toBeHidden();
});

test('places arriving while a plan is edited leave the caret where it is', async ({ page }) => {
  const details = pinned({ 101: '<p>walls</p>', 102: `<p>${link('g-Oslo', 'Harbour')}</p>` });
  const requests = [];
  await mockApi(page, { requests, details });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/trips/1/places', async (route) => { await gate; await route.fallback(); });
  await page.goto('/trip/?id=1&stop=11');
  await openEditor(page);
  await caretAt(page, 0);
  release();
  await expect.poll(() => requests.filter((r) => r.path === '/api/trips/1/places').length).toBe(1);
  await page.waitForTimeout(300);
  await page.keyboard.type('Old ');
  await done(page);
  await expect.poll(() => saves(requests).length).toBe(1);
  expect(saves(requests)[0].body.description).toBe('<p>Old walls</p>');
});

test('each chip carries the same label as its pin on the map', async ({ page }) => {
  await openTrip(page, { details: pinned({ 102: `<p>${link('g-Oslo', 'A')} ${link('g-Bergen', 'B')}</p><p>${link('g-Oslo', 'C')}</p>` }) });
  await page.getByRole('button', { name: 'Expand day 2' }).click();
  const chips = page.locator('#day-102-plan a.place-chip');
  await expect(chips).toHaveCount(3);
  expect(await chips.evaluateAll((links) => links.map((a) => a.dataset.label))).toEqual(['2·1', '2·2', '2·3']);
});

const view = (page) => page.evaluate(() => { const map = window.fakeMaps.maps[0]; return [map.center, map.zoom]; });

test('a stop with nothing pinned shows the map around that stop, at city scale', async ({ page }) => {
  const details = JSON.parse(JSON.stringify(sampleDetails));
  details[1].days = [];
  await openTrip(page, { details });
  await expect(page.locator('#trip-map')).toBeVisible();
  await expect(stopSelect(page).locator('option')).toHaveText(['Oslo', 'Bergen', 'Flåm']);
  await expect.poll(() => view(page)).toEqual([{ lat: 59.9139, lng: 10.7522 }, 13]);
  await stopSelect(page).selectOption({ label: 'Bergen' });
  await expect.poll(() => view(page)).toEqual([{ lat: 60.3913, lng: 5.3221 }, 13]);
});

test('a day with a single pin is shown at the same city scale', async ({ page }) => {
  await openTrip(page, { details: threeDays() });
  await chip(page, 'Day 2').click();
  await expect.poll(() => view(page)).toEqual([{ lat: 58.97, lng: 5.7331 }, 13]);
});
