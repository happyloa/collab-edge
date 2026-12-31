import { test, expect } from '@playwright/test';
test('shared illustration keeps its layout and keyboard interaction in the static build', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Skip to main content' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  const story = page.getByRole('region', { name: 'How collaboration works' });
  const cards = story.locator('article');
  const first = await cards.first().boundingBox();
  const second = await cards.nth(1).boundingBox();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(second!.x).toBeGreaterThan(first!.x + first!.width);
  expect(second!.y).toBe(first!.y);
  await story.getByRole('button', { name: 'Keep your draft' }).focus();
  await page.keyboard.press('Space');
  await expect(
    story.getByText('Draft preserved', { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await story.getByRole('button', { name: 'Catch up again' }).click();
  await expect(
    story.getByText('Server revision 42', { exact: true }),
  ).toBeVisible();
});
test('public demo preserves conflicts, restores cards and never calls an API', async ({
  page,
}, testInfo) => {
  const apiRequests: string[] = [];
  const videoRequests: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.webm'))
      videoRequests.push(request.url());
    if (
      ['fetch', 'xhr', 'websocket'].includes(request.resourceType()) ||
      request.url().includes('workers.dev')
    )
      apiRequests.push(request.url());
  });
  page.on('websocket', (socket) => apiRequests.push(socket.url()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');
  await expect(
    page.getByText('Interactive simulation · no account, no live connection'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Watch real two-browser test' }),
  ).toHaveAttribute('href', '#recorded-collaboration');
  await expect(
    page.getByRole('link', { name: 'Two-browser test walkthrough' }),
  ).toHaveAttribute(
    'href',
    'https://github.com/happyloa/collab-edge/blob/main/docs/realtime-walkthrough.md',
  );
  const videos = page.locator('video');
  await expect(videos).toHaveCount(2);
  for (const video of await videos.all()) {
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).not.toHaveAttribute('autoplay');
  }
  await page.waitForLoadState('networkidle');
  expect(videoRequests).toEqual([]);
  const captions = page.locator('video track[kind="captions"]');
  await expect(captions).toHaveCount(4);
  await page.getByRole('button', { name: 'Play both recordings' }).click();
  await captions.evaluateAll((elements) =>
    elements.forEach(
      (element) => ((element as HTMLTrackElement).track.mode = 'hidden'),
    ),
  );
  await expect
    .poll(() =>
      captions.evaluateAll((elements) =>
        elements.map(
          (element) => (element as HTMLTrackElement).track.cues?.length ?? -1,
        ),
      ),
    )
    .toEqual([1, 1, 1, 1]);
  await expect
    .poll(() =>
      videos.evaluateAll((elements) =>
        elements.map((element) => {
          const video = element as HTMLVideoElement;
          return !video.paused && video.currentTime > 0;
        }),
      ),
    )
    .toEqual([true, true]);
  await videos.evaluateAll((elements) =>
    elements.forEach((element) => (element as HTMLVideoElement).pause()),
  );
  await page
    .getByRole('button', { name: 'Write the launch story', exact: true })
    .click();
  await page.getByLabel('Title', { exact: true }).fill('My preserved draft');
  const teammateEdit = page.getByRole('dialog').getByRole('status');
  await expect(teammateEdit).toBeEmpty();
  await page.getByRole('button', { name: 'Simulate teammate edit' }).click();
  await expect(teammateEdit).toContainText(
    'Bob changed the title to “Bob · 1”. Save a different title',
  );
  // A dialog higher than a phone screen is scrolled down to this button.
  await page.setViewportSize({ width: 390, height: 844 });
  const conflict = page.getByRole('alert');
  const save = page.getByRole('button', { name: 'Save changes' });
  for (let attempt = 0; attempt < 2; attempt++) {
    await save.scrollIntoViewIfNeeded();
    await save.click();
    await expect(conflict).toContainText('Your draft is preserved');
    await expect(conflict).toBeInViewport({ ratio: 1 });
  }
  await expect(teammateEdit).toBeEmpty();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
    'My preserved draft',
  );
  await page.getByRole('button', { name: 'Retry my draft' }).click();
  await page
    .getByRole('button', { name: 'My preserved draft', exact: true })
    .click();
  await page.getByRole('button', { name: 'Archive card', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'My preserved draft', exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('Archived cards', { exact: true }).check();
  await page.getByRole('button', { name: 'Restore card' }).click();
  await page.getByLabel('Archived cards', { exact: true }).uncheck();
  await expect(
    page.getByRole('button', { name: 'My preserved draft', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await expect(
    page.getByRole('button', { name: 'Write the launch story', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveTitle('CollabEdge — Interactive demo');
  await page.getByRole('radio', { name: '繁體中文' }).check();
  await expect(page).toHaveTitle('CollabEdge — 互動展示');
  await expect(
    page.getByRole('heading', { name: '網站上線計畫', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '重設展示' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: '雙瀏覽器測試導覽' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '本機即時協作實錄' }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
  await expect(page).toHaveTitle('CollabEdge — 互動展示');
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    // Latin text renders in Instrument Sans, so ask about the glyphs each
    // family actually draws on this page instead of the default space.
    return (
      document.fonts.check('16px "Noto Sans TC"', '重設展示') &&
      document.fonts.check('16px "Instrument Sans"', 'CollabEdge')
    );
  });
  expect(fonts).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('public-demo.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(apiRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('edits to different fields merge without a conflict', async ({ page }) => {
  await page.goto('./');
  await page
    .getByRole('button', { name: 'Write the launch story', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Description', exact: true })
    .fill('Only the description changed');
  await page.getByRole('button', { name: 'Simulate teammate edit' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const card = page
    .getByRole('article')
    .filter({ hasText: 'Only the description changed' });
  await expect(card.getByRole('button', { name: /^Bob · / })).toBeVisible();
  const revision = page.getByText(/^Revision \d+$/);
  await expect(revision).toHaveText('Revision 2');
  await card.getByRole('button', { name: /^Bob · / }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(revision).toHaveText('Revision 2');
});

test('the card dialog shows its own errors and returns focus when it closes', async ({
  page,
}) => {
  await page.goto('./');
  const dialog = page.getByRole('dialog');
  const card = page.getByRole('button', {
    name: 'Write the launch story',
    exact: true,
  });
  await card.focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Title', { exact: true }).fill('   ');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Check the title and date before saving.',
  );
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Close card' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(card).toBeFocused();

  await page.keyboard.press('Enter');
  await page
    .getByRole('textbox', { name: 'Description', exact: true })
    .fill('Saved');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Archive card', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Website Launch', exact: true }),
  ).toBeFocused();
});

test('the chosen color theme survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  const root = page.locator('html');
  await expect(root).not.toHaveAttribute('data-theme');
  await page.getByRole('button', { name: 'Toggle color theme' }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
});
