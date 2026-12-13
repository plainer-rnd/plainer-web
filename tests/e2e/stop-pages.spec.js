const { test, expect } = require('@playwright/test');
const { installFakeFirebase } = require('./fake-firebase');
const { mockApi, signIn, sampleDetails, KNOWN_LINK } = require('./fake-api');

const clone = () => JSON.parse(JSON.stringify(sampleDetails));
const openDays = (page, name) => page.getByRole('button', { name: `Open days for ${name}` });
const picker = (page) => page.getByRole('combobox', { name: 'Stop' });
const backToRoute = (page) => page.getByRole('button', { name: '← Route' });
const stopParam = (page) => new URL(page.url()).searchParams.get('stop');

test.beforeEach(async ({ page }) => {
  await installFakeFirebase(page);
  await signIn(page);
});

async function open(page, path = '/trip/?id=1', options = {}) {
  const requests = [];
  await mockApi(page, { requests, ...options });
  await page.goto(path);
  return requests;
}

async function expectRoutePage(page) {
  await expect(page.locator('#pane-stops')).toBeVisible();
  await expect(page.locator('#pane-overview')).toBeVisible();
  await expect(page.locator('#pane-days')).toBeHidden();
  await expect(picker(page)).toBeHidden();
  await expect(page.locator('.map-pin')).toHaveText(['1', '2', '3']);
}

async function expectDaysPage(page, name) {
  await expect(page.locator('#pane-days')).toBeVisible();
  await expect(page.locator('#pane-stops')).toBeHidden();
  await expect(page.locator('#pane-overview')).toBeHidden();
  await expect(page.locator('.group')).toHaveCount(1);
  await expect(page.locator('.ghead b')).toContainText(name);
}

test('the trip page shows the route and no days', async ({ page }) => {
  await open(page);
  await expectRoutePage(page);
  await expect(page.getByRole('button', { name: 'Days', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveCount(0);
});

test('a stop row opens its days, and Back returns', async ({ page }) => {
  await open(page);
  await openDays(page, 'Bergen').click();
  await expectDaysPage(page, 'Bergen');
  expect(stopParam(page)).toBe('12');
  await expect(backToRoute(page)).toBeFocused();
  await expect(page.locator('.day-plan')).toHaveCount(1);
  await page.goBack();
  await expectRoutePage(page);
  expect(stopParam(page)).toBeNull();
  await expect(openDays(page, 'Bergen')).toBeFocused();
});

test('the popup link on the route map opens the days', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Stop 1: Oslo' }).click();
  await page.locator('.map-popup').getByRole('button', { name: 'Open days' }).click();
  await expectDaysPage(page, 'Oslo');
  expect(stopParam(page)).toBe('11');
});

test('the stop picker switches stops, and Back still leads to the route', async ({ page }) => {
  await open(page);
  await openDays(page, 'Oslo').click();
  await picker(page).selectOption({ label: 'Flåm' });
  await expectDaysPage(page, 'Flåm');
  expect(stopParam(page)).toBe('13');
  await page.goBack();
  await expectRoutePage(page);
});

test('arriving on a days address, Route leads to the trip page', async ({ page }) => {
  await open(page, '/trip/?id=1&stop=12');
  await expectDaysPage(page, 'Bergen');
  await backToRoute(page).click();
  await expectRoutePage(page);
  expect(new URL(page.url()).search).toBe('?id=1');
});

test('an unknown stop shows the trip page', async ({ page }) => {
  await open(page, '/trip/?id=1&stop=999');
  await expectRoutePage(page);
  expect(stopParam(page)).toBeNull();
});

test('removing the open stop elsewhere returns to the trip page', async ({ page }) => {
  const details = clone();
  await open(page, '/trip/?id=1&stop=12', { details });
  await expectDaysPage(page, 'Bergen');
  details[1].stops = details[1].stops.filter((stop) => stop.id !== 12);
  details[1].days = details[1].days.filter((day) => day.routeStopId !== 12);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#pane-stops')).toBeVisible();
  await expect(openDays(page, 'Bergen')).toHaveCount(0);
  expect(stopParam(page)).toBeNull();
});

test('Back saves a plan being typed', async ({ page }) => {
  const requests = await open(page);
  await openDays(page, 'Oslo').click();
  await page.getByRole('button', { name: 'Edit plan for day 1' }).click();
  await expect(page.getByRole('textbox', { name: 'plan for day 1' })).toBeFocused();
  await page.keyboard.type(' Then dinner.');
  await page.goBack();
  await expect.poll(() => requests.find((r) => r.method === 'PUT' && r.path === '/api/trips/1/days/101')?.body.description).toContain('Then dinner.');
  await expectRoutePage(page);
  await expect(openDays(page, 'Oslo')).toBeFocused();
});

test('Back saves a day title being typed', async ({ page }) => {
  const requests = await open(page);
  await openDays(page, 'Oslo').click();
  await page.getByRole('button', { name: /^Edit title of day 1/ }).click();
  await page.getByRole('textbox', { name: 'title of day 1' }).fill('Fjord morning');
  await page.goBack();
  await expect.poll(() => requests.find((r) => r.method === 'PUT' && r.path === '/api/trips/1/days/101')?.body.title).toBe('Fjord morning');
  await expectRoutePage(page);
  await expect(openDays(page, 'Oslo')).toBeFocused();
});

test('a plan too long to save is reported when left, kept, and named if another is opened', async ({ page }) => {
  const requests = await open(page);
  await openDays(page, 'Oslo').click();
  await page.getByRole('button', { name: 'Edit plan for day 1' }).click();
  const plan = page.getByRole('textbox', { name: 'plan for day 1' });
  await expect(plan).toBeFocused();
  await plan.fill('x'.repeat(4097));
  await page.goBack();
  await expectRoutePage(page);
  await expect(page.locator('#save-status')).toContainText('Day 1’s plan is too long and isn’t saved');
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);

  await openDays(page, 'Bergen').click();
  await page.getByRole('button', { name: 'Edit plan for day 3' }).click();
  await expect(page.locator('#save-status')).toContainText('Day 1’s plan is too long and isn’t saved');
  await picker(page).selectOption({ label: 'Oslo' });
  await expect(plan).toContainText('xxxx');
  expect(requests.filter((r) => r.method === 'PUT')).toHaveLength(0);
});

test('the pencil edits and does not open the days', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Edit stop Oslo' }).click();
  await expect(page.getByRole('group', { name: 'Editing Oslo' })).toBeVisible();
  await expect(page.locator('#pane-days')).toBeHidden();
  expect(stopParam(page)).toBeNull();
});

test('a day added just before switching stays with its stop', async ({ page }) => {
  await open(page);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(/\/api\/trips\/1\/days\?style=Insert/, async (route) => { await gate; await route.fallback(); });
  await openDays(page, 'Oslo').click();
  await expect(page.locator('.day-row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Add a day to Oslo' }).click();
  await picker(page).selectOption({ label: 'Bergen' });
  release();
  await expect(page.locator('#save-status')).toContainText('All changes saved');
  await expectDaysPage(page, 'Bergen');
  await expect(page.locator('.day-row')).toHaveCount(1);
  await picker(page).selectOption({ label: 'Oslo' });
  await expect(page.locator('.day-row')).toHaveCount(3);
});

const boxes = async (page) => [await page.locator('#pane-map').boundingBox(), await page.locator('#pane-days:visible, #pane-stops:visible').boundingBox()];

for (const [name, path] of [['trip', '/trip/?id=1'], ['shared', `/join-shared-trip?code=${KNOWN_LINK}`]]) {
  test(`on a wide screen the ${name} page has the route beside the map, and days below it`, async ({ page }) => {
    await open(page, path);
    await expect(page.locator('.map-pin')).toHaveCount(3);
    let [map, list] = await boxes(page);
    expect(map.x + map.width).toBeLessThanOrEqual(list.x);
    await openDays(page, 'Oslo').click();
    [map, list] = await boxes(page);
    expect(map.y + map.height).toBeLessThanOrEqual(list.y);
    expect(Math.abs(map.width - list.width)).toBeLessThan(2);
  });
}

test('on a phone the route is below the map', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  await expect(page.locator('.map-pin')).toHaveCount(3);
  const [map, list] = await boxes(page);
  expect(map.y + map.height).toBeLessThanOrEqual(list.y);
  expect(Math.abs(map.width - list.width)).toBeLessThan(2);
});

test('with no map the route takes the whole width', async ({ page }) => {
  const details = clone();
  details[1].stops.forEach((stop) => { stop.location = { ...stop.location, latitude: 0, longitude: 0 }; });
  await open(page, '/trip/?id=1', { details });
  await expect(page.locator('#pane-map')).toBeHidden();
  const list = await page.locator('#pane-stops').boundingBox();
  const header = await page.locator('#pane-overview').boundingBox();
  expect(Math.abs(list.width - header.width)).toBeLessThan(2);
});
