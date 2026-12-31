import { test, expect, isolatedContext, pageAlert } from './fixture';
import type { Locator } from '@playwright/test';
import { DEMO } from '../src/db/demo';

test('following authentication links does not report page errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  // Leaving mid-load aborts module imports, which WebKit reports as page errors.
  await expect(
    page.getByRole('button', { name: 'Toggle color theme' }),
  ).toBeEnabled();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email address')).toBeEnabled();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByLabel('Your name')).toBeEnabled();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email address')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('login and registration inputs wait for client initialization', async ({
  browser,
}, testInfo) => {
  const staticContext = await isolatedContext(browser, testInfo, {
    javaScriptEnabled: false,
  });
  try {
    const page = await staticContext.newPage();
    for (const path of ['/login', '/register']) {
      await page.goto(path);
      await expect(page.getByLabel('Email address')).toBeDisabled();
      await expect(page.getByLabel('Password', { exact: true })).toBeDisabled();
      if (path === '/register')
        await expect(page.getByLabel('Your name')).toBeDisabled();
      await expect(
        page.getByRole('button', {
          name: path === '/register' ? 'Create account' : 'Sign in',
          exact: true,
        }),
      ).toBeDisabled();
    }
    await page.goto('/reset-password');
    await expect(
      page.getByLabel('New password', { exact: true }),
    ).toBeDisabled();
    await expect(page.getByLabel('Confirm new password')).toBeDisabled();
  } finally {
    await staticContext.close();
  }
});

test('sign out waits for hydration, prevents duplicate requests and permits retry after failure', async ({
  page,
  context,
  browser,
}, testInfo) => {
  await page.goto('/');
  const demoSession = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/auth/demo' &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  expect((await demoSession).status()).toBe(200);
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected', { timeout: 15000 });
  const withoutScripts = await isolatedContext(browser, testInfo, {
    storageState: await context.storageState(),
    javaScriptEnabled: false,
  });
  try {
    const staticPage = await withoutScripts.newPage();
    await staticPage.goto('/workspaces');
    await expect(
      staticPage.getByRole('button', { name: 'Sign out' }),
    ).toBeDisabled();
  } finally {
    await withoutScripts.close();
  }
  await page.goto('/workspaces');
  let requests = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/auth/logout', async (route) => {
    requests++;
    if (requests === 1) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Service temporarily unavailable' }),
      });
    } else {
      await gate;
      await route.continue();
    }
  });
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut).toBeEnabled();
  await signOut.press('Enter');
  await expect(pageAlert(page)).toBeVisible();
  await expect(signOut).toBeEnabled();
  await expect(signOut).toBeFocused();
  await signOut.click();
  await expect(signOut).toBeDisabled();
  await expect(signOut).toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => requests).toBe(2);
  release();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(2);
});

test('session state keeps guests and signed-in users on the right pages', async ({
  page,
}) => {
  const email = `navigation-${crypto.randomUUID()}@example.com`;
  const password = 'A-navigation-password-2026';

  await page.goto('/workspaces');
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/workspaces');

  await page.goto(`/boards/${DEMO.board}`);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(
    `/boards/${DEMO.board}`,
  );

  await page.goto('/register');
  await page.getByLabel('Your name').fill('Navigation Tester');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByText(email, { exact: true })).toBeVisible();

  await page.goto('/login');
  await expect(page).toHaveURL(/\/workspaces$/);
  await page.goto('/register');
  await expect(page).toHaveURL(/\/workspaces$/);
  // The destination is only checked for shape here; the board decides access.
  for (const path of ['/login', '/register']) {
    await page.goto(
      `${path}?next=${encodeURIComponent(`/boards/${DEMO.board}`)}`,
    );
    await expect(page).toHaveURL(new RegExp(`/boards/${DEMO.board}$`));
    await page.goto(`${path}?next=https%3A%2F%2Fevil.example`);
    await expect(page).toHaveURL(/\/workspaces$/);
  }
  await page.goto('/reset-password');
  await expect(
    page.getByRole('heading', { name: 'Reset your password' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Back to workspaces' }),
  ).toBeVisible();

  await page.goto('/');
  const openWorkspace = page
    .locator('header')
    .getByRole('link', { name: 'Open workspace' });
  await expect(openWorkspace).toBeVisible();
  // The arrow sits beside the text, not on a line of its own.
  const middle = async (locator: Locator) => {
    const { y, height } = (await locator.boundingBox())!;
    return y + height / 2;
  };
  expect(
    Math.abs(
      (await middle(openWorkspace.locator('svg'))) -
        (await middle(openWorkspace)),
    ),
  ).toBeLessThan(4);
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try as Alice' })).toHaveCount(
    0,
  );

  await page.goto('/workspaces');
  await page
    .getByLabel('New workspace', { exact: true })
    .fill('Navigation Team');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByLabel('New board').fill('Return Board');
  await page.getByRole('button', { name: 'Create board' }).click();
  const boardHref = await page
    .locator('a[href^="/boards/"]')
    .filter({ hasText: 'Return Board' })
    .getAttribute('href');
  expect(boardHref).toMatch(/^\/boards\/[0-9a-f-]{36}$/);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(boardHref!);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(boardHref);
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/register\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(boardHref);
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(boardHref);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${boardHref}$`));
  await expect(
    page.getByRole('heading', { name: 'Return Board' }),
  ).toBeVisible();

  await page.goto('/workspaces');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/login?next=https%3A%2F%2Fevil.example');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/workspaces$/);
});

test('pages and API responses carry baseline security headers', async ({
  page,
}) => {
  const document = await page.goto('/login');
  const api = await page.request.get('/api/auth/session');
  for (const headers of [document!.headers(), api.headers()]) {
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-security-policy']).toContain(
      "frame-ancestors 'none'",
    );
  }
  // The page still hydrates under the policy.
  await expect(page.getByLabel('Email')).toBeEnabled();
});
