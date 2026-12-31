import { test, expect, isolatedContext } from './fixture';
import type { Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { Snapshot } from '../src/realtime/protocol';
test('two people synchronize, resolve conflicts, reconnect, and share private files', async ({
  browser,
}, testInfo) => {
  const captureDemo = process.env.COLLABEDGE_CAPTURE_DEMO === '1';
  const videoOptions = captureDemo
    ? {
        recordVideo: {
          dir: 'test-results/collaboration-video',
          size: { width: 1280, height: 720 },
        },
      }
    : {};
  const aliceContext = await isolatedContext(browser, testInfo, videoOptions);
  const bobContext = await isolatedContext(browser, testInfo, videoOptions);
  const alice = await aliceContext.newPage();
  const bob = await bobContext.newPage();
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = (name: string) => `${name.toLowerCase()}-${suffix}@example.com`;
  const failures: string[] = [];
  let alicePoster: Buffer | undefined;
  let bobPoster: Buffer | undefined;
  let passed = false;
  async function waitForKeyboardDrag(page: Page) {
    // dnd-kit measures droppables in the frames after keyboard activation.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  }
  for (const page of [alice, bob])
    page.on('pageerror', (error) => failures.push(error.message));
  async function register(page: Page, name: string) {
    await page.goto('/register');
    await page.getByLabel('Your name').fill(name);
    await page.getByLabel('Email address').fill(email(name));
    await page
      .getByLabel('Password', { exact: true })
      .fill('Portfolio-test-password-2026');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/workspaces/);
  }
  try {
    await register(alice, 'Alice');
    await register(bob, 'Bob');
    await alice
      .getByLabel('New workspace', { exact: true })
      .fill('Acme Product Team');
    await alice
      .getByRole('button', { name: 'Create workspace', exact: true })
      .click();
    await alice.getByLabel('New board', { exact: true }).fill('Website Launch');
    await alice
      .getByRole('button', { name: 'Create board', exact: true })
      .click();
    await alice.getByLabel('Invite a registered teammate').fill(email('Bob'));
    await alice.getByRole('button', { name: 'Add member' }).click();
    await expect(alice.getByText(email('Bob'), { exact: true })).toBeVisible();
    await alice.getByRole('link', { name: /Website Launch/ }).click();
    await expect(alice).toHaveURL(/\/boards\//);
    await expect(alice).toHaveTitle('Website Launch · CollabEdge');
    const boardUrl = alice.url();
    await bob.goto(boardUrl);
    for (const page of [alice, bob])
      await expect(
        page.getByRole('status', { name: 'Connection status' }),
      ).toHaveText('Connected');
    await alice.getByLabel('New card in Backlog').fill('Plan our launch');
    await alice
      .getByRole('region', { name: 'Backlog', exact: true })
      .getByRole('button', { name: 'Add card', exact: true })
      .click();
    await expect(
      bob.getByRole('button', { name: 'Plan our launch', exact: true }),
    ).toBeVisible();
    await alice
      .getByRole('button', { name: 'Plan our launch', exact: true })
      .click();
    await expect(
      bob.getByRole('img', { name: 'Alice · Viewing Plan our launch' }),
    ).toBeVisible();
    await alice
      .getByRole('combobox', { name: 'Move to', exact: true })
      .selectOption({ label: 'In Progress' });
    await alice.getByRole('button', { name: 'Close card' }).click();
    await expect(
      bob.getByRole('img', { name: 'Alice · Active' }),
    ).toBeVisible();
    await expect(
      bob
        .getByRole('region', { name: 'In Progress', exact: true })
        .getByRole('button', { name: 'Plan our launch', exact: true }),
    ).toBeVisible();
    const dragHandle = alice.getByRole('button', {
      name: 'Move Plan our launch',
    });
    await dragHandle.focus();
    await dragHandle.press('Space');
    await expect(dragHandle).toHaveAttribute('aria-pressed', 'true');
    await waitForKeyboardDrag(alice);
    await expect(
      alice.getByRole('region', { name: 'In Progress', exact: true }),
    ).toHaveCSS('transform', 'none');
    await dragHandle.press('ArrowRight');
    await expect(
      alice.getByRole('region', { name: 'Review', exact: true }),
    ).toHaveClass(/bg-surface-subtle/);
    await dragHandle.press('Space');
    for (const page of [alice, bob])
      await expect(
        page
          .getByRole('region', { name: 'Review', exact: true })
          .getByRole('button', { name: 'Plan our launch', exact: true }),
      ).toBeVisible();
    await expect(
      alice.getByRole('status', { name: 'Card movement' }),
    ).toHaveText('Moved Plan our launch to Review.');
    await expect(dragHandle).not.toHaveAttribute('aria-pressed');
    await expect(dragHandle.locator('xpath=../..')).toHaveCSS(
      'transform',
      'none',
    );
    await expect(dragHandle).toBeFocused();
    await dragHandle.press('Space');
    await expect(dragHandle).toHaveAttribute('aria-pressed', 'true');
    await waitForKeyboardDrag(alice);
    await dragHandle.press('ArrowLeft');
    await expect(
      alice.getByRole('region', { name: 'In Progress', exact: true }),
    ).toHaveClass(/bg-surface-subtle/);
    await dragHandle.press('Space');
    for (const page of [alice, bob])
      await expect(
        page
          .getByRole('region', { name: 'In Progress', exact: true })
          .getByRole('button', { name: 'Plan our launch', exact: true }),
      ).toBeVisible();
    await alice.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(bob.getByRole('img', { name: 'Alice · Idle' })).toBeVisible();
    await alice.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(
      bob.getByRole('img', { name: 'Alice · Active' }),
    ).toBeVisible();
    await bob
      .getByRole('button', { name: 'Plan our launch', exact: true })
      .click();
    await bob.getByLabel('Title', { exact: true }).fill('Launch checklist');
    await bob
      .getByLabel('Assignee', { exact: true })
      .selectOption({ label: 'Bob' });
    await bob.getByLabel('Due date', { exact: true }).fill('2027-01-15');
    await bob.getByRole('button', { name: 'Save changes' }).click();
    await expect(
      alice.getByRole('button', { name: 'Launch checklist', exact: true }),
    ).toBeVisible();
    await alice
      .getByLabel('Search cards', { exact: true })
      .fill('no matching task');
    await expect(
      alice.getByRole('button', { name: 'Launch checklist', exact: true }),
    ).toHaveCount(0);
    await alice
      .getByRole('button', { name: 'Clear filters', exact: true })
      .click();
    for (const page of [alice, bob])
      await page
        .getByRole('button', { name: 'Launch checklist', exact: true })
        .click();
    await expect(alice.getByLabel('Due date', { exact: true })).toHaveValue(
      '2027-01-15',
    );
    await expect(
      alice.getByLabel('Assignee', { exact: true }).locator('option:checked'),
    ).toHaveText('Bob');
    await alice.getByLabel('Title', { exact: true }).fill('Alice proposal');
    await bob.getByLabel('Title', { exact: true }).fill('Bob proposal');
    await bob.getByRole('button', { name: 'Save changes' }).click();
    await expect(
      bob.getByRole('button', { name: 'Bob proposal', exact: true }),
    ).toBeVisible();
    await alice.getByRole('button', { name: 'Save changes' }).click();
    await expect(alice.getByRole('dialog')).not.toBeVisible();
    const conflict = alice
      .getByRole('alert')
      .filter({ hasText: 'Edit conflict' });
    await expect(conflict).toContainText('Alice proposal');
    await expect(conflict.getByText('Title', { exact: true })).toBeVisible();
    await expect(
      conflict.getByText('Edit card', { exact: true }),
    ).toBeVisible();
    await expect(conflict.locator('pre')).toHaveCount(0);
    await conflict.getByRole('button', { name: 'Review draft' }).click();
    const dialog = alice.getByRole('dialog');
    const dialogConflict = dialog.getByRole('alert');
    await expect(dialogConflict).toContainText('Alice proposal');
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue(
      'Bob proposal',
    );
    await expect(
      dialog.getByLabel('Title', { exact: true }),
    ).toHaveAccessibleDescription(
      'Conflicting submission. Review your attempted value.',
    );
    await dialogConflict
      .getByRole('button', { name: 'Retry my draft' })
      .click();
    await expect(
      dialog.getByRole('button', { name: 'Close card' }),
    ).toBeFocused();
    await expect(
      bob.getByRole('button', { name: 'Alice proposal', exact: true }),
    ).toBeVisible();
    // The open form goes on from the accepted retry.
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue(
      'Alice proposal',
    );
    await expect(
      dialog.getByLabel('Title', { exact: true }),
    ).toHaveAccessibleDescription('Server-confirmed value.');
    await dialog.getByRole('button', { name: 'Close card' }).click();
    await bobContext.setOffline(true);
    await expect(
      bob.getByRole('status', { name: 'Connection status' }),
    ).not.toHaveText('Connected', { timeout: 45000 });
    await alice
      .getByRole('button', { name: 'Alice proposal', exact: true })
      .click();
    await alice.getByLabel('Title', { exact: true }).fill('Ready for launch');
    await alice.getByRole('button', { name: 'Save changes' }).click();
    await bobContext.setOffline(false);
    await expect(
      bob.getByRole('status', { name: 'Connection status' }),
    ).toHaveText('Connected', { timeout: 45000 });
    await expect(
      bob.getByRole('button', { name: 'Ready for launch', exact: true }),
    ).toBeVisible();
    await alice
      .getByRole('button', { name: 'Ready for launch', exact: true })
      .click();
    await alice
      .getByLabel('Add a comment', { exact: true })
      .fill('The team is ready.');
    await alice.getByRole('button', { name: 'Post comment' }).click();
    await alice.getByLabel('Upload a file').setInputFiles({
      name: 'launch-notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Launch notes, shared privately.'),
    });
    await expect(
      alice.getByRole('link', { name: 'launch-notes.txt' }),
    ).toBeVisible();
    await bob
      .getByRole('button', { name: 'Ready for launch', exact: true })
      .click();
    await expect(
      bob.getByText('The team is ready.', { exact: true }),
    ).toBeVisible();
    const download = bob.getByRole('link', { name: 'launch-notes.txt' });
    await expect(download).toBeVisible();
    const fileUrl = await download.getAttribute('href');
    const anonymous = await isolatedContext(browser, testInfo);
    const denied = await anonymous.request.get(
      new URL(fileUrl!, boardUrl).href,
    );
    expect(denied.status()).toBe(401);
    await anonymous.close();
    await alice.getByRole('button', { name: 'Close card' }).click();
    const exportButton = alice.getByRole('button', {
      name: 'Export board JSON',
    });
    await expect(exportButton).toBeEnabled();
    const [boardDownload] = await Promise.all([
      alice.waitForEvent('download'),
      exportButton.click(),
    ]);
    expect(boardDownload.suggestedFilename()).toMatch(
      /^collabedge-board-[0-9a-f-]{36}\.json$/,
    );
    const exportedBoard = JSON.parse(
      await readFile(await boardDownload.path(), 'utf8'),
    ) as {
      format: string;
      checksum: { algorithm: string; value: string };
      snapshot: Snapshot;
      attachmentContentsIncluded: boolean;
    };
    expect(exportedBoard.format).toBe('collabedge.board.v2');
    expect(exportedBoard.checksum.algorithm).toBe('SHA-256');
    expect(exportedBoard.checksum.value).toMatch(/^[a-f0-9]{64}$/);
    expect(exportedBoard.snapshot.cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 'Ready for launch' }),
      ]),
    );
    expect(exportedBoard.snapshot.comments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ body: 'The team is ready.' }),
      ]),
    );
    expect(exportedBoard.snapshot.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ filename: 'launch-notes.txt' }),
      ]),
    );
    expect(exportedBoard.attachmentContentsIncluded).toBe(false);
    expect(exportedBoard.snapshot.attachments[0]).not.toHaveProperty(
      'objectKey',
    );
    await alice.screenshot({
      path: testInfo.outputPath('board.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await bob.getByRole('button', { name: 'Close card' }).click();
    if (captureDemo) {
      [alicePoster, bobPoster] = await Promise.all([
        alice.screenshot(),
        bob.screenshot(),
      ]);
    }
    await alice
      .getByRole('button', { name: 'Ready for launch', exact: true })
      .click();
    await alice
      .getByRole('button', { name: 'Archive card', exact: true })
      .click();
    await alice
      .getByRole('button', { name: 'Confirm archive card', exact: true })
      .click();
    await expect(
      bob.getByRole('button', { name: 'Ready for launch', exact: true }),
    ).toHaveCount(0);
    await alice
      .getByRole('button', { name: 'Archived cards', exact: true })
      .click();
    await alice
      .getByRole('button', { name: 'Restore Ready for launch', exact: true })
      .click();
    await expect(
      bob.getByRole('button', { name: 'Ready for launch', exact: true }),
    ).toBeVisible();
    await alice.getByRole('button', { name: 'Board settings' }).click();
    await alice
      .getByLabel('Board name', { exact: true })
      .fill('Launch shipped');
    await alice.getByRole('button', { name: 'Save board name' }).click();
    await expect(
      alice.getByRole('button', { name: 'Board settings' }),
    ).toBeFocused();
    await expect(alice).toHaveTitle('Launch shipped · CollabEdge');
    await expect(
      bob.getByRole('heading', { name: 'Launch shipped', exact: true }),
    ).toBeVisible();
    await alice.getByRole('button', { name: 'Board settings' }).click();
    await alice
      .getByRole('button', { name: 'Archive board', exact: true })
      .click();
    await alice.getByRole('button', { name: 'Confirm archive board' }).click();
    await expect(
      alice.getByRole('heading', { name: 'Launch shipped', exact: true }),
    ).toBeFocused();
    for (const page of [alice, bob]) {
      await expect(
        page.getByText('This board is archived.', { exact: false }),
      ).toBeVisible();
      await expect(page.getByLabel('New card in Backlog')).toHaveCount(0);
    }
    await alice.goto('/workspaces');
    await expect(
      alice.getByRole('link', { name: /Launch shipped/ }),
    ).toHaveCount(0);
    await alice.getByLabel('Show archived boards').check();
    await alice.getByRole('link', { name: /Launch shipped/ }).click();
    const restoreBoard = alice.getByRole('button', {
      name: 'Restore board',
      exact: true,
    });
    await expect(restoreBoard).toBeEnabled();
    await restoreBoard.click();
    await expect(alice.getByLabel('New card in Backlog')).toBeVisible();
    await expect(bob.getByLabel('New card in Backlog')).toBeVisible();
    expect(failures).toEqual([]);
    passed = true;
  } finally {
    await aliceContext.close();
    await bobContext.close();
    if (captureDemo && passed && alicePoster && bobPoster) {
      await mkdir('showcase/media', { recursive: true });
      await Promise.all([
        writeFile('showcase/media/alice.png', alicePoster),
        writeFile('showcase/media/bob.png', bobPoster),
        alice.video()!.saveAs('showcase/media/alice.webm'),
        bob.video()!.saveAs('showcase/media/bob.webm'),
      ]);
    }
  }
});

test('a teammate who joins later is named, and a rejected change leaves no board error', async ({
  browser,
}, testInfo) => {
  const ownerContext = await isolatedContext(browser, testInfo);
  const carolContext = await isolatedContext(browser, testInfo);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = (name: string) => `${name.toLowerCase()}-${suffix}@example.com`;
  try {
    const owner = await ownerContext.newPage();
    const carol = await carolContext.newPage();
    for (const [page, name] of [
      [owner, 'Olivia'],
      [carol, 'Carol'],
    ] as const) {
      await page.goto('/register');
      await page.getByLabel('Your name').fill(name);
      await page.getByLabel('Email address').fill(email(name));
      await page
        .getByLabel('Password', { exact: true })
        .fill('Portfolio-test-password-2026');
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(page).toHaveURL(/workspaces/);
    }
    await owner.getByLabel('New workspace', { exact: true }).fill('Late team');
    await owner
      .getByRole('button', { name: 'Create workspace', exact: true })
      .click();
    await owner.getByLabel('New board', { exact: true }).fill('Late joiners');
    await owner
      .getByRole('button', { name: 'Create board', exact: true })
      .click();
    const boardPath = await owner
      .getByRole('link', { name: /Late joiners/ })
      .getAttribute('href');
    const board = await ownerContext.newPage();
    await board.goto(boardPath!);
    await expect(
      board.getByRole('status', { name: 'Connection status' }),
    ).toHaveText('Connected');
    await board.getByLabel('New card in Backlog').fill('Greet Carol');
    await board
      .getByRole('region', { name: 'Backlog', exact: true })
      .getByRole('button', { name: 'Add card', exact: true })
      .click();
    const assignees = board.getByLabel('Filter by assignee');
    await expect(assignees.getByRole('option', { name: 'Carol' })).toHaveCount(
      0,
    );

    await owner.getByLabel('Invite a registered teammate').fill(email('Carol'));
    await owner.getByRole('button', { name: 'Add member' }).click();
    await expect(
      owner.getByText(email('Carol'), { exact: true }),
    ).toBeVisible();
    await carol.goto(boardPath!);
    await expect(assignees.getByRole('option', { name: 'Carol' })).toHaveCount(
      1,
    );
    await carol
      .getByRole('button', { name: 'Greet Carol', exact: true })
      .click();
    await carol
      .getByLabel('Assignee', { exact: true })
      .selectOption({ label: 'Carol' });
    await carol.getByRole('button', { name: 'Save changes' }).click();
    const backlog = board.getByRole('region', {
      name: 'Backlog',
      exact: true,
    });
    await expect(backlog.getByText('Carol', { exact: true })).toBeVisible();
    await expect(board.getByText('Former member')).toHaveCount(0);

    await board.getByLabel('New card in Backlog').fill('Half typed');
    await backlog.getByLabel('Column options').click();
    await backlog.getByRole('button', { name: 'Remove empty column' }).click();
    const rejected = board
      .getByRole('alert')
      .filter({ hasText: 'Could not save' });
    await expect(rejected).toBeVisible();
    // The column never left the page, so nothing typed in it is lost.
    await expect(board.getByLabel('New card in Backlog')).toHaveValue(
      'Half typed',
    );
    await expect(
      board.getByRole('button', { name: 'Reconnect board' }),
    ).toHaveCount(0);
    await rejected.getByRole('button', { name: 'Discard draft' }).click();
    await expect(rejected).toHaveCount(0);
    await expect(
      board.getByRole('button', { name: 'Reconnect board' }),
    ).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await carolContext.close();
  }
});
