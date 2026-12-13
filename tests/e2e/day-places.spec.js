const { test, expect } = require('@playwright/test');
const { installFakeFirebase } = require('./fake-firebase');
const { mockApi, signIn, sampleDetails } = require('./fake-api');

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
  await page.goto('/trip/?id=1');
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
  await page.evaluate(() => window.fakeMaps.maps.at(-1).listeners.click({ placeId: 'g-Bergen', stop() {} }));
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
  await page.goto('/trip/?id=1');
  await openEditor(page);
  await pinButton(page).click();
  await dialog(page).getByRole('searchbox', { name: 'Place' }).fill('Stav');
  await pick(page);
  await expect(dialog(page).getByRole('button', { name: 'Pin', exact: true })).toBeEnabled();
  await expect(dialog(page).locator('.place-map')).toBeHidden();
});
