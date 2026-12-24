import { test, expect, setLanguage } from './fixture';
import type { Page } from '@playwright/test';
import { translate, type Locale } from '../src/i18n/messages';

async function expectNamedControls(page: Page) {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = await session.send('Accessibility.getFullAXTree');
    const interactive = new Set([
      'button',
      'link',
      'textbox',
      'searchbox',
      'combobox',
      'checkbox',
      'radio',
      'switch',
      'slider',
      'spinbutton',
    ]);
    const missing = nodes
      .filter(
        (node) =>
          !node.ignored &&
          interactive.has(String(node.role?.value)) &&
          !String(node.name?.value ?? '').trim(),
      )
      .map((node) => ({
        role: node.role?.value,
        backendNode: node.backendDOMNodeId,
      }));
    expect(missing).toEqual([]);
  } finally {
    await session.detach();
  }
}

test('account screens fit the requested widths in both languages and themes', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [320, 375, 390, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const route of ['/login', '/register', '/reset-password']) {
      await page.goto(route);
      await expect(page.getByRole('radio', { name: 'English' })).toBeEnabled();
      for (const locale of ['en', 'zh-TW']) {
        await setLanguage(page, locale);
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
          }, theme);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
            `${route}/${width}/${locale}/${theme}`,
          ).toBeLessThanOrEqual(width);
          if (width === 1280) {
            if (theme === 'light') await expectNamedControls(page);
            await page.evaluate(() => {
              document.documentElement.style.zoom = '200%';
            });
            const firstField = page.locator('main input').first();
            await firstField.scrollIntoViewIfNeeded();
            await expect(firstField).toBeInViewport();
            const dimensions = await page.evaluate(() => ({
              scroll: document.documentElement.scrollWidth,
              client: document.documentElement.clientWidth,
            }));
            expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
            await page.evaluate(() => {
              document.documentElement.style.removeProperty('zoom');
            });
          }
        }
      }
    }
  }
});

test('workspace and board fit the requested widths in both languages and themes', async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Responsive tester');
  await page
    .getByLabel('Email address')
    .fill(`responsive-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('Responsive-test-password-2026');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await page
    .getByLabel('New workspace', { exact: true })
    .fill('Responsive team');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByLabel('New board', { exact: true }).fill('Responsive board');
  await page.getByRole('button', { name: 'Create board' }).click();
  const boardLink = page.getByRole('link', { name: /Responsive board/ });
  await expect(boardLink).toBeVisible();
  const boardPath = await boardLink.getAttribute('href');
  expect(boardPath).toMatch(/^\/boards\/[0-9a-f-]+$/);
  const board = await context.newPage();
  try {
    await board.goto(boardPath!);
    await expect(
      board.getByRole('status', { name: 'Connection status' }),
    ).toHaveText('Connected');
    for (const width of [320, 375, 390, 768, 1024, 1280, 1440, 1920]) {
      for (const target of [page, board])
        await target.setViewportSize({ width, height: 800 });
      for (const locale of ['en', 'zh-TW'] as Locale[]) {
        for (const target of [page, board]) await setLanguage(target, locale);
        for (const theme of ['light', 'dark']) {
          for (const target of [page, board]) {
            await target.evaluate((value) => {
              document.documentElement.dataset.theme = value;
            }, theme);
            await expect(
              target.getByRole('heading', { level: 1 }),
            ).toBeVisible();
            expect(
              await target.evaluate(() => document.documentElement.scrollWidth),
              `${target === page ? 'workspace' : 'board'}/${width}/${locale}/${theme}`,
            ).toBeLessThanOrEqual(width);
            if (width === 1280) {
              if (theme === 'light') await expectNamedControls(target);
              await target.evaluate(() => {
                document.documentElement.style.zoom = '200%';
              });
              const primary =
                target === page
                  ? target.getByRole('link', { name: /Responsive board/ })
                  : target.getByLabel(translate(locale, 'Search cards'));
              await primary.scrollIntoViewIfNeeded();
              await expect(primary).toBeInViewport();
              const dimensions = await target.evaluate(() => ({
                scroll: document.documentElement.scrollWidth,
                client: document.documentElement.clientWidth,
              }));
              expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
              await target.evaluate(() => {
                document.documentElement.style.removeProperty('zoom');
              });
            }
          }
          await expect(
            board.getByRole('region', {
              name: translate(locale, 'Board columns'),
            }),
          ).toBeVisible();
        }
      }
    }
  } finally {
    await board.close();
  }
});

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('long names stay inside the page and a finger can drag a card by its handle', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/register');
    await page.getByLabel('Your name').fill('W'.repeat(80));
    await page
      .getByLabel('Email address')
      .fill(`touch-${crypto.randomUUID()}@example.com`);
    await page
      .getByLabel('Password', { exact: true })
      .fill('Responsive-test-password-2026');
    await page
      .getByRole('button', { name: 'Create account', exact: true })
      .click();
    await page.getByLabel('New workspace', { exact: true }).fill('Touch team');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.getByLabel('New board', { exact: true }).fill('Touch board');
    await page.getByRole('button', { name: 'Create board' }).click();
    await page.getByRole('link', { name: /Touch board/ }).click();
    await expect(
      page.getByRole('status', { name: 'Connection status' }),
    ).toHaveText('Connected');

    const longName = 'M'.repeat(160);
    await page.getByRole('button', { name: 'Board settings' }).click();
    await page.getByLabel('Board name', { exact: true }).fill(longName);
    await page.getByRole('button', { name: 'Save board name' }).click();
    await expect(
      page.getByRole('heading', { name: longName, exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(page.getByLabel('Filter by assignee')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);

    const column = page.getByRole('region', { name: 'Backlog', exact: true });
    const input = page.getByLabel('New card in Backlog');
    await expect(input).toHaveCSS('font-size', '16px');
    for (const title of ['First card', 'Second card', longName]) {
      await input.fill(title);
      await column
        .getByRole('button', { name: 'Add card', exact: true })
        .click();
      await expect(
        column.getByRole('button', { name: title, exact: true }),
      ).toBeVisible();
    }
    const longHandle = page.getByRole('button', { name: `Move ${longName}` });
    const [longCard, longGrip] = await Promise.all([
      column.locator('.sortable-surface').last().boundingBox(),
      longHandle.boundingBox(),
    ]);
    expect(longGrip!.x + longGrip!.width).toBeLessThanOrEqual(
      longCard!.x + longCard!.width,
    );

    const handle = page.getByRole('button', { name: 'Move First card' });
    await expect(handle).toHaveCSS('touch-action', 'none');
    // Keep the gesture away from the edges, where dragging scrolls the page.
    await handle.evaluate((element) =>
      element.scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    const from = (await handle.boundingBox())!;
    const to = (await page
      .getByRole('button', { name: 'Move Second card' })
      .boundingBox())!;
    const x = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    const endY = to.y + to.height / 2 + 4;
    // Real touch input, so the browser may claim the gesture for scrolling.
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y: startY }],
    });
    for (let step = 1; step <= 12; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: startY + ((endY - startY) * step) / 12 }],
      });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
    }
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await session.detach();
    await expect(
      page.getByRole('status', { name: 'Card movement' }),
    ).toHaveText('Moved First card to Backlog.');
    expect(
      await column
        .locator('.sortable-surface > div:first-child > button:first-child')
        .allTextContents(),
    ).toEqual(['Second card', 'First card', longName]);
  });
});
