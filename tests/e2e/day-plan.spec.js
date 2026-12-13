const { test, expect } = require('@playwright/test');
const { installFakeFirebase } = require('./fake-firebase');
const { mockApi, signIn, sampleDetails, KNOWN_LINK } = require('./fake-api');

// Day plans are rich text (TipTap HTML), the same format the iPhone app writes.

const writes = (requests) => requests.filter((r) => r.method !== 'GET');
const planWrites = (requests) => writes(requests).filter((r) => r.path === '/api/trips/1/days/101');

function withDayOnePlan(description) {
  const details = JSON.parse(JSON.stringify(sampleDetails));
  details[1].days.find((day) => day.id === 101).description = description;
  return details;
}

async function openEditor(page) {
  await page.getByRole('button', { name: 'Edit plan for day 1' }).click();
  const plan = page.getByRole('textbox', { name: 'plan for day 1' });
  await expect(plan).toBeFocused();
  return plan;
}

test.describe('on the trip page', () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFirebase(page);
    await signIn(page);
    await page.route('**/login/*', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Login</title>' }));
  });

  test('shows the formatting made in the app', async ({ page }) => {
    await mockApi(page, {
      details: withDayOnePlan('<h2>Morning</h2><p><em>Fortress</em> and <span style="color: #2563EB">harbour</span> <mark data-color="#FEF08A">walk</mark>. '
        + '<a href="https://example.com">Tickets</a></p><ol><li><p>Ferry</p></li></ol>'
        + '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked><span></span></label><div><p>Passport</p></div></li></ul>'
        + '<blockquote><p>Bring a jacket</p></blockquote>'),
    });
    await page.goto('/trip/?id=1&stop=11');

    const plan = page.locator('#day-101-plan');
    await expect(plan.locator('h2')).toHaveText('Morning');
    await expect(plan.locator('em')).toHaveText('Fortress');
    await expect(plan.locator('span[style*="color"]')).toHaveText('harbour');
    await expect(plan.locator('mark')).toHaveText('walk');
    await expect(plan.locator('a')).toHaveAttribute('href', 'https://example.com');
    await expect(plan.locator('a')).toHaveAttribute('target', '_blank');
    await expect(plan.locator('ol li')).toHaveText('Ferry');
    await expect(plan.locator('li[data-type="taskItem"] input')).toBeChecked();
    await expect(plan.locator('li[data-type="taskItem"] input')).toBeDisabled();
    await expect(plan.locator('blockquote')).toHaveText('Bring a jacket');
  });

  test('never runs or shows unsafe markup from a plan', async ({ page }) => {
    await mockApi(page, {
      details: withDayOnePlan('<p onclick="window.hacked=1">Safe <img src="x" onerror="window.hacked=1">'
        + '<a href="javascript:window.hacked=1">bad link</a></p><script>window.hacked=1</script><iframe src="https://evil.example"></iframe>'),
    });
    await page.goto('/trip/?id=1&stop=11');

    const plan = page.locator('#day-101-plan');
    await expect(plan).toContainText('Safe');
    await expect(plan.locator('img, script, iframe, [onclick], a[href^="javascript"]')).toHaveCount(0);
    await plan.getByText('bad link').click();
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
  });

  test('older plans in plain text show one paragraph per line', async ({ page }) => {
    await mockApi(page, { details: withDayOnePlan('Fortress walk\nHarbour & fish market') });
    await page.goto('/trip/?id=1&stop=11');

    await expect(page.locator('#day-101-plan .rich-text p')).toHaveText(['Fortress walk', 'Harbour & fish market']);
  });

  test('the toolbar formats the plan and Done saves its HTML', async ({ page }) => {
    const requests = [];
    await mockApi(page, { requests, details: withDayOnePlan('') });
    await page.goto('/trip/?id=1&stop=11');
    await page.getByRole('button', { name: 'Edit plan for day 1' }).click();
    const plan = page.getByRole('textbox', { name: 'plan for day 1' });
    const tool = (name) => page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name, exact: true });

    await tool('Heading').click();
    await plan.pressSequentially('Day one');
    await plan.press('Enter');
    await tool('Bulleted list').click();
    await plan.pressSequentially('Fortress');
    await plan.press('Enter');
    await plan.press('Enter');
    await tool('Checklist').click();
    await plan.pressSequentially('Tickets');
    await plan.press('Enter');
    await plan.press('Enter');
    await tool('Text color').click();
    await tool('Text color: Blue').click();
    await plan.pressSequentially('blue');
    await tool('Text color').click();
    await tool('Text color: Default').click();
    await tool('Highlight').click();
    await tool('Highlight: Yellow').click();
    await plan.pressSequentially(' marked');
    page.once('dialog', (dialog) => dialog.accept('https://example.com'));
    await tool('Link').click();
    await expect(tool('Bold')).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Done' }).click();

    await expect(page.locator('#save-status')).toContainText('All changes saved');
    const [saved] = planWrites(requests);
    expect(saved.body.description).toContain('<h2>Day one</h2>');
    expect(saved.body.description).toContain('<ul><li><p>Fortress</p></li></ul>');
    expect(saved.body.description).toContain('data-type="taskList"');
    expect(saved.body.description).toContain('<span style="color: rgb(37, 99, 235);">blue</span>');
    expect(saved.body.description).toMatch(/<mark data-color="#FEF08A"[^>]*> marked<\/mark>/);
    expect(saved.body.description).toContain('href="https://example.com"');
    await expect(page.getByRole('button', { name: 'Edit plan for day 1' })).toBeFocused();
    await expect(page.locator('#day-101-plan h2')).toHaveText('Day one');
  });

  test('Esc puts the old plan back without saving', async ({ page }) => {
    const requests = [];
    await mockApi(page, { requests });
    await page.goto('/trip/?id=1&stop=11');
    const plan = await openEditor(page);
    await plan.pressSequentially(' Changed my mind.');
    await plan.press('Escape');

    await expect(page.locator('#day-101-plan')).toHaveText(/Akershus Fortress\.\s*Edit plan$/);
    expect(planWrites(requests)).toHaveLength(0);
  });

  test('clicking elsewhere saves the plan; opening it without changes saves nothing', async ({ page }) => {
    const requests = [];
    await mockApi(page, { requests });
    await page.goto('/trip/?id=1&stop=11');
    await openEditor(page);
    await page.locator('#days-sub').click();
    await expect(page.getByRole('textbox', { name: 'plan for day 1' })).toHaveCount(0);
    expect(planWrites(requests)).toHaveLength(0);

    const plan = await openEditor(page);
    await plan.pressSequentially(' And the harbour.');
    await page.locator('#days-sub').click();
    await expect(page.locator('#save-status')).toContainText('All changes saved');
    expect(planWrites(requests).map((r) => r.body)).toEqual([{ description: '<p>Akershus Fortress. And the harbour.</p>' }]);
  });

  test('a plan over 4096 characters says so and is not saved', async ({ page }) => {
    const requests = [];
    await mockApi(page, { requests, details: withDayOnePlan(`<p>${'a'.repeat(4090)}</p>`) });
    await page.goto('/trip/?id=1&stop=11');
    const plan = await openEditor(page);
    await plan.pressSequentially('bcdef');
    await expect(page.locator('.plan-counter')).toHaveText('4095 / 4096 characters');

    await plan.pressSequentially('gh');
    await expect(page.locator('.plan-counter')).toHaveText('Day plan is too long: 4097 / 4096 characters');
    await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled();
    await plan.press('Control+Enter');
    await page.locator('#days-sub').click();
    await expect(plan).toBeVisible();
    expect(planWrites(requests)).toHaveLength(0);

    await plan.press('Backspace');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('#save-status')).toContainText('All changes saved');
    expect(planWrites(requests)).toHaveLength(1);
  });

  test('formatting a long plan does not count toward the limit', async ({ page }) => {
    await mockApi(page, { details: withDayOnePlan(`<p><strong><em><u>${'a'.repeat(4000)}</u></em></strong></p>`) });
    await page.goto('/trip/?id=1&stop=11');
    await openEditor(page);
    await expect(page.locator('.plan-counter')).toHaveText('4000 / 4096 characters');
    await expect(page.getByRole('button', { name: 'Done' })).toBeEnabled();
  });
});

test('the shared trip page shows plans formatted and read-only', async ({ page }) => {
  await installFakeFirebase(page);
  await mockApi(page, { details: withDayOnePlan('<p><strong>Fortress</strong> walk</p><ul><li><p>Harbour</p></li></ul>') });
  await page.goto(`/join-shared-trip?code=${KNOWN_LINK}&stop=11`);

  const plan = page.locator('#day-101-plan');
  await expect(plan.locator('strong')).toHaveText('Fortress');
  await expect(plan.locator('ul li')).toHaveText('Harbour');
  await expect(plan.locator('[contenteditable], .rich-toolbar')).toHaveCount(0);
});
