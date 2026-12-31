import { test, expect, setLanguage } from './fixture';

test('motion follows user preference without shifting draggable cards', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const hero = page.getByRole('heading', { name: /Realtime kanban/ });
  await expect(hero).toBeVisible();

  // Hover changes colour, never position, so controls stay where they are.
  const action = page
    .getByRole('link', { name: 'Explore the public playground' })
    .first();
  await action.hover();
  await expect(action).toHaveCSS('transform', 'none');
  expect(
    await action.evaluate((element) =>
      parseFloat(getComputedStyle(element).transitionDuration),
    ),
  ).toBeGreaterThan(0);
  const previewRegion = page.getByRole('region', { name: 'Product preview' });
  await previewRegion.scrollIntoViewIfNeeded();
  await expect(previewRegion).toBeVisible();
  const preview = previewRegion.locator('.interactive-surface').first();
  await preview.hover();
  await expect(preview).toHaveCSS('transform', 'none');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(hero).toBeVisible();
  await expect(action).toHaveCSS('transform', 'none');
  expect(
    await action.evaluate((element) =>
      parseFloat(getComputedStyle(element).transitionDuration),
    ),
  ).toBeLessThan(0.001);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  const card = page.getByRole('button', {
    name: 'Map the customer journey',
    exact: true,
  });
  const sortable = card.locator(
    'xpath=ancestor::div[contains(@class, "sortable-surface")]',
  );
  await sortable.hover();
  await expect(sortable).toHaveCSS('transform', 'none');
});

test('scroll reveals finish and home fits a narrow viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');

  const preview = page.getByRole('region', { name: 'Product preview' });
  await preview.scrollIntoViewIfNeeded();
  await expect(preview).toHaveCSS('transform', 'none');
  await page.locator('[data-features]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-feature]').first()).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

test('the landing page prints in full and in light colors', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await page.goto('/');
  // GSAP hides what is further down until someone scrolls to it.
  await expect(page.locator('[data-feature][style*="opacity"]')).toHaveCount(4);
  await page.getByRole('button', { name: 'Toggle color theme' }).click();
  const root = page.locator('html');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ media: 'print' });
  await expect(root).toHaveCSS('color-scheme', 'light');
  for (const element of await page
    .locator('[data-flow-step], [data-preview], [data-feature]')
    .all())
    await expect(element).toHaveCSS('opacity', '1');
  await expect(
    page.getByRole('link', { name: 'Skip to main content' }),
  ).toBeHidden();
});

test('nothing on the landing page fades while it is on screen', async ({
  page,
}) => {
  // Tall enough that the steps below the hero are on screen from the start.
  await page.setViewportSize({ width: 1280, height: 1500 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  type Watch = { frames: number; faded: string[] };
  await page.addInitScript(() => {
    const watch: Watch = { frames: 0, faded: [] };
    const last = new WeakMap<Element, number>();
    const sample = () => {
      watch.frames++;
      for (const element of document.querySelectorAll(
        'h1 > span, [data-story-card], [data-flow-step], [data-preview], [data-feature]',
      )) {
        const { top, bottom } = element.getBoundingClientRect();
        const opacity = Number(getComputedStyle(element).opacity);
        if (
          opacity < (last.get(element) ?? 0) &&
          top < innerHeight &&
          bottom > 0
        )
          watch.faded.push(element.textContent ?? '');
        last.set(element, opacity);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    Object.assign(window, { watch });
  });
  const watched = () =>
    page.evaluate(() => (window as unknown as { watch: Watch }).watch);
  await page.goto('/');
  await expect(page.getByRole('radio', { name: 'English' })).toBeEnabled();
  // GSAP hides what is further down and clears its inline styles at the end.
  const waiting = page.locator('[data-feature][style*="opacity"]');
  await expect(waiting).not.toHaveCount(0);

  await setLanguage(page, 'zh-TW');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '多人即時看板',
  );
  const { frames } = await watched();
  await expect
    .poll(async () => (await watched()).frames)
    .toBeGreaterThan(frames + 10);
  await page.locator('[data-features]').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 5000);
  await expect(waiting).toHaveCount(0);
  await expect(page.locator('[data-preview]')).toHaveCSS('opacity', '1');
  expect((await watched()).faded).toEqual([]);
});

test('reduced motion is respected on first paint and after switching language', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('[data-flow-step]').first()).toHaveCSS(
    'transform',
    'none',
  );
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Product preview' }),
  ).toBeVisible();

  await setLanguage(page, 'zh-TW');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-flow-step]').first()).toHaveCSS(
    'transform',
    'none',
  );
});

test('collaboration illustration is keyboard operable, bilingual and stays local', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const requests: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'websocket'].includes(request.resourceType()))
      requests.push(request.url());
  });
  let story = page.getByRole('region', { name: 'How collaboration works' });
  await expect(
    story.getByRole('button', { name: 'Stay in sync' }),
  ).toHaveAttribute('aria-pressed', 'true');
  const conflict = story.getByRole('button', { name: 'Keep your draft' });
  await expect(conflict).toBeEnabled();
  await conflict.focus();
  await page.keyboard.press('Enter');
  await expect(conflict).toHaveAttribute('aria-pressed', 'true');
  await expect(
    story.getByText('Draft preserved', { exact: true }),
  ).toBeVisible();
  await setLanguage(page, 'zh-TW');
  story = page.getByRole('region', { name: '協作如何運作' });
  await expect(story.getByRole('button', { name: '保留草稿' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await story.getByRole('button', { name: '重新連線' }).click();
  await expect(story.getByText('伺服器版本 42', { exact: true })).toBeVisible();
  await expect(story.getByText('草稿已保留', { exact: true })).toHaveCount(0);
  await expect(story.locator('[data-story-card]').first()).toHaveCSS(
    'transform',
    'none',
  );
  expect(requests).toEqual([]);
});
