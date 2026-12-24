import { test, expect, isolatedContext, setLanguage } from './fixture';

test('language persists across routes and reloads without losing drafts or reconnecting the board', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await setLanguage(page, 'zh-TW');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '多人即時看板',
  );
  await page.getByRole('link', { name: '註冊帳號' }).click();
  await page.getByLabel('你的姓名').fill('測試 User');
  await page.getByLabel('電子郵件').fill('example@example.com');
  await page.getByLabel('密碼', { exact: true }).fill('short');
  await page.getByRole('button', { name: '建立帳號', exact: true }).click();
  await expect(page.getByText('請使用至少 12 個字元')).toBeVisible();
  await setLanguage(page, 'en');
  await expect(page.getByLabel('Your name')).toHaveValue('測試 User');
  await expect(page.getByText('Use at least 12 characters')).toBeVisible();
  await setLanguage(page, 'zh-TW');
  await page.reload();
  await expect(page.getByRole('heading', { name: '註冊帳號' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: '以 Alice 體驗' }).click();
  const status = page.getByRole('status', { name: '連線狀態' });
  await expect(status).toHaveText('已連線');
  await expect(
    page.getByRole('heading', { name: 'Website Launch', exact: true }),
  ).toBeVisible();
  await page.getByLabel('在 Backlog 新增卡片').fill('保留這份草稿 unchanged');
  let sockets = 0;
  page.on('websocket', () => sockets++);
  await setLanguage(page, 'en');
  await expect(page.getByLabel('New card in Backlog')).toHaveValue(
    '保留這份草稿 unchanged',
  );
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  await setLanguage(page, 'zh-TW');
  await page.getByRole('button', { name: '活動紀錄', exact: true }).click();
  await expect(page.getByRole('heading', { name: '最近的活動' })).toBeVisible();
  expect(sockets).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('board-zh.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.goto('/workspaces');
  await expect(page.getByText('你的工作區', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('saved locale renders on the server and invalid cookies fall back to English', async ({
  browser,
  baseURL,
}, testInfo) => {
  if (!baseURL) throw new Error('Missing E2E base URL');
  const context = await isolatedContext(browser, testInfo, {
    javaScriptEnabled: false,
  });
  await context.addCookies([
    { name: 'collabedge_locale', value: 'zh-TW', url: baseURL },
  ]);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page.getByRole('link', { name: '註冊帳號' })).toBeVisible();
  await expect(page).toHaveTitle(
    'CollabEdge：在 Cloudflare Workers 上運作的多人即時看板',
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'CollabEdge：在 Cloudflare Workers 上運作的多人即時看板',
  );
  await page.goto('/login');
  await expect(page).toHaveTitle('登入 · CollabEdge');
  await context.addCookies([
    {
      name: 'collabedge_locale',
      value: 'unsupported',
      url: baseURL,
    },
  ]);
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page).toHaveTitle('Sign in · CollabEdge');
  await context.close();
});

test('unknown addresses return a translated 404 page with a way back', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: 'collabedge_locale', value: 'zh-TW', url: baseURL! },
  ]);
  for (const path of ['/board/abc', '/boards']) {
    const response = await page.goto(path);
    expect(response!.status(), path).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
    await expect(
      page.getByRole('heading', { name: '找不到頁面' }),
    ).toBeVisible();
    await expect(page).toHaveTitle('找不到頁面 · CollabEdge');
  }
  await setLanguage(page, 'en');
  await expect(
    page.getByRole('heading', { name: 'Page not found' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Go to workspaces' }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fworkspaces$/);
});
