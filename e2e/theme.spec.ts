import { test, expect, isolatedContext } from './fixture';

for (const scheme of ['dark', 'light'] as const) {
  test(`theme follows ${scheme} preference before hydration and toggles once`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Toggle color theme' });
    const target = scheme === 'dark' ? 'light' : 'dark';
    await expect(toggle.locator(`.theme-icon-${target}`)).toBeVisible();
    await toggle.click();
    await expect(page.locator('html')).toHaveCSS('color-scheme', target);
    await expect(toggle.locator(`.theme-icon-${scheme}`)).toBeVisible();
    await page.emulateMedia({ colorScheme: target });
    await expect(page.locator('html')).toHaveCSS('color-scheme', target);
    await toggle.click();
    await expect(page.locator('html')).toHaveCSS('color-scheme', scheme);
  });
}

test('a chosen theme survives reloads and navigation without hydration errors', async ({
  page,
  context,
  baseURL,
}) => {
  const hydration: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /hydrat/i.test(message.text()))
      hydration.push(message.text());
  });
  await page.emulateMedia({ colorScheme: 'light' });
  const html = page.locator('html');
  const toggle = page.getByRole('button', { name: 'Toggle color theme' });
  await page.goto('/');
  await expect(toggle).toBeEnabled();
  await expect(html).not.toHaveAttribute('data-theme');
  await toggle.click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const document = await page.request.get('/');
  expect(await document.text()).toMatch(/<html[^>]* data-theme="dark"/);
  await page.reload();
  await expect(toggle).toBeEnabled();
  await expect(html).toHaveAttribute('data-theme', 'dark');

  // An earlier page rendered under the previous theme must not bring it back.
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email address')).toBeEnabled();
  await toggle.click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByLabel('Your name')).toBeEnabled();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole('button', { name: 'Try as Alice' }),
  ).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(hydration).toEqual([]);

  await context.addCookies([
    { name: 'collabedge_theme', value: 'unsupported', url: baseURL! },
  ]);
  await page.reload();
  await expect(html).not.toHaveAttribute('data-theme');
});

test('system theme changes update icons without JavaScript', async ({
  browser,
}, testInfo) => {
  const context = await isolatedContext(browser, testInfo, {
    javaScriptEnabled: false,
    colorScheme: 'dark',
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('.theme-icon-light')).toBeVisible();
  await expect(page.locator('.theme-icon-dark')).toBeHidden();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.theme-icon-dark')).toBeVisible();
  await expect(page.locator('.theme-icon-light')).toBeHidden();
  await context.close();
});
