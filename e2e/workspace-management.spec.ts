import { test, expect, pageAlert } from './fixture';

test('workspace forms serialize submissions, retain failed inputs and reset context-bound drafts', async ({
  page,
}) => {
  const duplicateKeys: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('same key'))
      duplicateKeys.push(message.text());
  });
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Workspace tester');
  await page
    .getByLabel('Email address')
    .fill(`workspace-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('A-workspace-test-password-2026');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await expect(page).toHaveURL(/\/workspaces$/);
  let requests = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/workspaces', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    requests++;
    await held;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'Service temporarily unavailable',
        code: 'SERVICE_UNAVAILABLE',
      }),
    });
  });
  const name = page.getByLabel('New workspace', { exact: true });
  await name.fill('Workspace A');
  const create = page.getByRole('button', {
    name: 'Create workspace',
    exact: true,
  });
  await name.press('Enter');
  await expect(create).toBeDisabled();
  await create.evaluate((button) => {
    (button as HTMLButtonElement).form!.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeDisabled();
  release();
  await expect(pageAlert(page)).toContainText(
    'Service temporarily unavailable',
  );
  await expect(name).toHaveValue('Workspace A');
  await expect(create).toBeEnabled();
  // Disabling the page during the request took focus from the field.
  await expect(name).toBeFocused();
  await page.unroute('**/api/workspaces');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Workspace A', exact: true }),
  ).toBeVisible();
  await expect(name).toBeFocused();
  await name.fill('Workspace B');
  await create.click();
  await expect(
    page.getByRole('heading', { name: 'Workspace B', exact: true }),
  ).toBeVisible();
  await page
    .getByLabel('Invite a registered teammate')
    .fill('draft-invitation@example.com');
  await page
    .getByLabel('New board', { exact: true })
    .fill('A context-specific board');
  await page.getByRole('button', { name: 'Workspace A', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Workspace A', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Invite a registered teammate')).toHaveValue('');
  await expect(page.getByLabel('New board', { exact: true })).toHaveValue('');
  await page.getByLabel('Show archived boards').check();
  await page.getByLabel('New board', { exact: true }).fill('New active board');
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await expect(page.getByLabel('Show archived boards')).not.toBeChecked();
  await expect(
    page.getByRole('link', { name: /New active board/ }),
  ).toBeVisible();
  expect(duplicateKeys).toEqual([]);
});

test('returning from a board shows its own workspace, new name and archived state', async ({
  page,
}) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Returning tester');
  await page
    .getByLabel('Email address')
    .fill(`returning-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('A-workspace-test-password-2026');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await expect(page).toHaveURL(/\/workspaces$/);
  const workspace = page.getByRole('main').getByRole('heading', { level: 1 });
  for (const name of ['First workspace', 'Returning workspace']) {
    await page.getByLabel('New workspace', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(workspace).toHaveText(name);
  }
  await page.getByLabel('New board', { exact: true }).fill('Before');
  await page.getByRole('button', { name: 'Create board' }).click();
  await page.getByRole('link', { name: /Before/ }).click();
  await page.getByRole('button', { name: 'Board settings' }).click();
  await page.getByLabel('Board name').fill('Renamed');
  await page.getByRole('button', { name: 'Save board name' }).click();
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible();
  // Client navigation keeps the query cache; page.goto would hide stale data.
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await page.getByRole('link', { name: /Renamed/ }).click();
  await page.getByRole('button', { name: 'Board settings' }).click();
  await page
    .getByRole('button', { name: 'Archive board', exact: true })
    .click();
  await page.getByRole('button', { name: 'Confirm archive board' }).click();
  await expect(page.getByText('This board is archived.')).toBeVisible();
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await expect(page.getByText('No boards yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Renamed/ })).toHaveCount(0);
  await expect(workspace).toHaveText('Returning workspace');
  await page.getByRole('button', { name: 'First workspace' }).click();
  await page.reload();
  await expect(workspace).toHaveText('First workspace');
  // Back restores the page as the server sent it, for the first workspace.
  await page.getByRole('button', { name: 'Returning workspace' }).click();
  await page.getByLabel('Show archived boards').check();
  await page.getByRole('link', { name: /Renamed/ }).click();
  await expect(page.getByText('This board is archived.')).toBeVisible();
  await page.goBack();
  await expect(workspace).toHaveText('Returning workspace');
});

test('a workspace created before the list first loads still appears', async ({
  page,
}) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Early creator');
  await page
    .getByLabel('Email address')
    .fill(`early-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('A-workspace-test-password-2026');
  let created = false;
  await page.route('**/api/workspaces', async (route) => {
    if (route.request().method() === 'POST') created = true;
    // A list requested before the workspace exists is still on its way.
    if (created) await route.continue();
  });
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  const name = page.getByLabel('New workspace', { exact: true });
  await name.fill('   ');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  expect(
    await name.evaluate(
      (field: HTMLInputElement) => field.validity.patternMismatch,
    ),
  ).toBe(true);
  expect(created).toBe(false);
  await name.fill('Early workspace');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(
    page.getByRole('heading', { name: 'Early workspace', exact: true }),
  ).toBeVisible();
});
