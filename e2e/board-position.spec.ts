import { test, expect, waitForKeyboardDrag } from './fixture';
import type { Locator, Page } from '@playwright/test';

test('a card can be positioned without dragging and the move persists', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const card = 'Map the customer journey';
  await page.getByRole('button', { name: card, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'CARD DETAILS' });
  await dialog
    .getByRole('combobox', { name: 'Move to' })
    .selectOption({ label: 'In Progress' });
  await dialog
    .getByRole('button', { name: 'Choose position in column' })
    .click();
  await expect(
    dialog
      .getByRole('combobox', { name: 'Position', exact: true })
      .getByRole('option', { name: 'Before Build the new home page' }),
  ).toBeAttached();
  await dialog
    .getByRole('combobox', { name: 'Position', exact: true })
    .selectOption({ label: 'Before Build the new home page' });
  await dialog.getByRole('button', { name: 'Move card', exact: true }).click();
  await expect(
    dialog.getByRole('status', { name: 'Card movement' }),
  ).toHaveText(`Moved ${card} to In Progress.`);
  await dialog.getByRole('button', { name: 'Close card' }).click();
  await page
    .getByRole('button', { name: 'Build the new home page', exact: true })
    .click();
  await expect(
    dialog.getByRole('status', { name: 'Card movement' }),
  ).toBeEmpty();
  await dialog.getByRole('button', { name: 'Close card' }).click();
  const column = page.getByRole('region', { name: 'In Progress', exact: true });
  await expect(
    column.getByRole('button', { name: card, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Export board JSON' }),
  ).toBeEnabled();
  await page.reload();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const titles = await column
    .locator('.sortable-surface > div:first-child > button:first-child')
    .allTextContents();
  expect(titles.slice(0, 2)).toEqual([card, 'Build the new home page']);
  await page.getByLabel('Search cards').fill(card);
  await expect(page.getByText(/Clear filters to drag cards/)).toBeVisible();
  await page.getByRole('button', { name: card, exact: true }).click();
  await expect(
    page
      .getByRole('dialog', { name: 'CARD DETAILS' })
      .getByRole('combobox', { name: 'Move to' }),
  ).toBeVisible();
});

test('a dragged card follows the pointer into another column', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const title = 'Follow the pointer';
  await page.getByLabel('New card in Backlog').fill(title);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('button', { name: 'Add card', exact: true })
    .click();
  const handle = page.getByRole('button', { name: `Move ${title}` });
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  const column = page.getByRole('region', { name: 'In Progress', exact: true });
  const target = (await column.getByRole('heading').boundingBox())!;
  const pointer = { x: target.x + 60, y: from.y + from.height / 2 };
  await page.mouse.move(from.x + from.width / 2, pointer.y);
  await page.mouse.down();
  await page.mouse.move(pointer.x, pointer.y, { steps: 12 });
  const dragged = page.locator('[data-drag-overlay]');
  await expect(dragged).toContainText(title);
  await expect
    .poll(async () => {
      const box = await dragged.boundingBox();
      return (
        !!box &&
        box.x <= pointer.x &&
        box.x + box.width >= pointer.x &&
        box.y <= pointer.y &&
        box.y + box.height >= pointer.y
      );
    })
    .toBe(true);
  await page.mouse.up();
  await expect(dragged).toHaveCount(0);
  await expect(
    column.getByRole('button', { name: title, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('status', { name: 'Card movement' })).toHaveText(
    `Moved ${title} to In Progress.`,
  );
});

test('a tall card can be placed between shorter ones', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Drag Tester');
  await page
    .getByLabel('Email address')
    .fill(`drag-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('Responsive-test-password-2026');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await page.getByLabel('New workspace', { exact: true }).fill('Team');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByLabel('New board', { exact: true }).fill('Heights');
  await page.getByRole('button', { name: 'Create board' }).click();
  await page.getByRole('link', { name: /Heights/ }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const backlog = page.getByRole('region', { name: 'Backlog', exact: true });
  const progress = page.getByRole('region', {
    name: 'In Progress',
    exact: true,
  });
  const tall = `Tall ${'long words here '.repeat(9)}`.trim();
  for (const [column, name, title] of [
    [backlog, 'Backlog', 'A1'],
    [backlog, 'Backlog', tall],
    [progress, 'In Progress', 'B1'],
    [progress, 'In Progress', 'B2'],
    [progress, 'In Progress', 'B3'],
  ] as const) {
    await page.getByLabel(`New card in ${name}`).fill(title);
    await column.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect(
      column.getByRole('button', { name: title, exact: true }),
    ).toBeVisible();
  }
  const announced = page.locator('[id^="DndLiveRegion"]');
  const handle = (title: string) =>
    page.getByRole('button', { name: `Move ${title}`, exact: true });

  // Up and Down stay in the chosen column and visit each position in turn.
  await handle(tall).focus();
  await page.keyboard.press('Space');
  await expect(announced).toContainText('end of Backlog');
  await waitForKeyboardDrag(page);
  await page.keyboard.press('ArrowUp');
  await expect(announced).toContainText('before A1');
  await page.keyboard.press('ArrowRight');
  await expect(announced).toContainText('In Progress');
  // Up stops at the first card, so extra presses are harmless.
  await expect(async () => {
    await page.keyboard.press('ArrowUp');
    await expect(announced).toContainText('before B1', { timeout: 500 });
  }).toPass();
  await page.keyboard.press('ArrowDown');
  await expect(announced).toContainText('before B2');
  await page.keyboard.press('ArrowDown');
  await expect(announced).toContainText('before B3');
  await page.keyboard.press('Escape');
  await expect(announced).toContainText('Drag cancelled.');

  const from = (await handle(tall).boundingBox())!;
  const target = (await handle('B2').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 12 },
  );
  await expect(announced).toContainText('before B2');
  await page.mouse.up();
  await expect(
    progress.locator(
      '.sortable-surface > div:first-child > button:first-child',
    ),
  ).toHaveText(['B1', tall, 'B2', 'B3']);
});

/** Within the document, because reaching a control may scroll the page. */
function columnsTop(page: Page) {
  return page
    .getByRole('region', { name: 'Board columns' })
    .evaluate((element) => element.getBoundingClientRect().top + scrollY);
}

test('the board stays in place while a change waits for confirmation', async ({
  page,
}) => {
  let holding = false;
  const held: (() => void)[] = [];
  await page.routeWebSocket(/\/realtime\//, (socket) => {
    socket.connectToServer().onMessage((message) => {
      if (holding) held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const settled = await columnsTop(page);
  holding = true;
  await page
    .getByLabel('New card in Backlog')
    .fill(`Held ${crypto.randomUUID().slice(0, 8)}`);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('button', { name: 'Add card', exact: true })
    .click();
  // A shift here, or when the answer arrives, moves the drop targets of a drag.
  const waiting = page.getByText('1 change(s) awaiting confirmation.');
  await expect(waiting).toBeVisible();
  const middle = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.y + box.height / 2;
  };
  const link = page.getByRole('link', { name: 'Workspace', exact: true });
  expect(
    Math.abs((await middle(waiting)) - (await middle(link))),
  ).toBeLessThanOrEqual(1);
  expect(await columnsTop(page)).toBe(settled);
  const exporting = page.getByRole('button', { name: 'Export board JSON' });
  await expect(exporting).toBeDisabled();
  await exporting.press('Enter');
  const reason = page
    .getByRole('status')
    .getByText('Connect and finish pending edits before exporting.');
  await expect(reason).toBeInViewport();
  expect(await columnsTop(page)).toBe(settled);
  holding = false;
  for (const deliver of held) deliver();
  await expect(waiting).toHaveCount(0);
  await expect(reason).toHaveCount(0);
  await expect(exporting).toBeEnabled();
  expect(await columnsTop(page)).toBe(settled);
});

test('the board stays in place on a phone while people come and go', async ({
  page,
  context,
}) => {
  let announce = (_people: number) => {};
  await page.routeWebSocket(/\/realtime\//, (socket) => {
    socket.connectToServer().onMessage((message) => socket.send(message));
    announce = (people) =>
      socket.send(
        JSON.stringify({
          type: 'presence',
          users: Array.from({ length: people }, (_, index) => ({
            userId: `00000000-0000-4000-8000-00000000000${index}`,
            displayName: `Person ${index}`,
            status: 'active',
          })),
        }),
      );
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  const connection = page.getByRole('status', { name: 'Connection status' });
  await expect(connection).toHaveText('Connected');
  const avatars = page.getByRole('banner').locator('.avatar');
  await expect(avatars).toHaveCount(1);
  const tops = async () => {
    const result: number[] = [];
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      result.push(await columnsTop(page));
    }
    return result;
  };
  const settled = await tops();
  // Ten is the most members a workspace can have.
  for (const people of [2, 3, 10]) {
    announce(people);
    await expect(avatars).toHaveCount(people);
    expect(await tops(), `${people} people`).toEqual(settled);
  }
  await context.setOffline(true);
  await expect(connection).toHaveText('Offline');
  await expect(avatars).toHaveCount(0);
  expect(await tops()).toEqual(settled);
});

test('a refused change stays reachable from a scrolled board', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  const connection = page.getByRole('status', { name: 'Connection status' });
  await expect(connection).toHaveText('Connected');
  const field = page.getByLabel('New card in Backlog');
  // Enough cards for the form to be a screen away from the notices.
  for (const title of ['Tall 1', 'Tall 2', 'Tall 3', 'Tall 4']) {
    await field.fill(title);
    await field.press('Enter');
    await expect(
      page.getByRole('button', { name: title, exact: true }),
    ).toBeVisible();
  }
  await field.fill('Written offline');
  await field.evaluate((element) => element.scrollIntoView({ block: 'end' }));
  await context.setOffline(true);
  await expect(connection).toHaveText('Offline');
  const fieldTop = async () => (await field.boundingBox())!.y;
  const before = await fieldTop();
  await field.press('Enter');
  const bar = page.locator('[data-notice-bar]');
  await expect(bar).toContainText('Reconnect before submitting.');
  await expect(bar).toBeInViewport({ ratio: 1 });
  // Nothing moved, and the bar leaves the form alone.
  expect(Math.abs((await fieldTop()) - before)).toBeLessThanOrEqual(1);
  await expect(field).toBeFocused();
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(before);
  await bar.getByRole('button', { name: 'View details' }).click();
  const notice = page
    .getByRole('main')
    .getByRole('alert')
    .filter({ hasText: 'Reconnect before submitting.' });
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(notice.locator('xpath=ancestor::*[@tabindex][1]')).toBeFocused();
  await expect(bar).toHaveCount(0);
  await field.evaluate((element) => element.scrollIntoView({ block: 'end' }));
  await expect(bar).toBeVisible();
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .locator('.sortable-surface button')
    .first()
    .press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(bar).toHaveCount(0);
});
