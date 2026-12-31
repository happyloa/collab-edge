import { test, expect } from './fixture';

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
  const top = async () =>
    (await page.getByRole('region', { name: 'Board columns' }).boundingBox())!
      .y;
  const settled = await top();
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
  expect(await top()).toBe(settled);
  holding = false;
  for (const deliver of held) deliver();
  await expect(waiting).toHaveCount(0);
  expect(await top()).toBe(settled);
});
