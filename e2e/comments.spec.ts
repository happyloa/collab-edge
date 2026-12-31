import { test, expect, isolatedContext } from './fixture';
import type { Page } from '@playwright/test';
import type { Mutation, Snapshot } from '../src/realtime/protocol';

async function openDemo(page: Page, name: 'Alice' | 'Bob') {
  await page.goto('/');
  await page.getByRole('button', { name: `Try as ${name}` }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
}

test('an author edits and deletes a comment while a teammate follows along', async ({
  browser,
}, testInfo) => {
  const aliceContext = await isolatedContext(browser, testInfo);
  const bobContext = await isolatedContext(browser, testInfo);
  const alice = await aliceContext.newPage();
  const bob = await bobContext.newPage();
  const failures: string[] = [];
  for (const page of [alice, bob])
    page.on('pageerror', (error) => failures.push(error.message));
  const suffix = crypto.randomUUID().slice(0, 8);
  const title = `Comment thread ${suffix}`;
  const first = `Frist draft ${suffix}`;
  const fixed = `First draft ${suffix}`;
  const unsent = `Half-finished rewrite ${suffix}`;
  try {
    await openDemo(alice, 'Alice');
    await openDemo(bob, 'Bob');
    await alice.getByLabel('New card in Backlog').fill(title);
    await alice
      .getByRole('region', { name: 'Backlog', exact: true })
      .getByRole('button', { name: 'Add card', exact: true })
      .click();
    for (const page of [alice, bob])
      await page.getByRole('button', { name: title, exact: true }).click();
    const aliceDialog = alice.getByRole('dialog');
    const bobDialog = bob.getByRole('dialog');

    await aliceDialog.getByLabel('Add a comment', { exact: true }).fill(first);
    await aliceDialog.getByRole('button', { name: 'Post comment' }).click();
    await expect(bobDialog.getByText(first, { exact: true })).toBeVisible();
    // Bob is another editor: he can read Alice's comment but not change it.
    await expect(
      bobDialog.getByRole('button', { name: 'Edit comment' }),
    ).toHaveCount(0);
    await expect(
      bobDialog.getByRole('button', { name: 'Delete comment' }),
    ).toHaveCount(0);

    await aliceDialog.getByRole('button', { name: 'Edit comment' }).click();
    const editor = aliceDialog.getByRole('textbox', { name: 'Edit comment' });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(first);
    await editor.fill(fixed);
    await aliceDialog.getByRole('button', { name: 'Save comment' }).click();
    await expect(
      aliceDialog.getByRole('button', { name: 'Edit comment' }),
    ).toBeFocused();
    for (const dialog of [aliceDialog, bobDialog]) {
      await expect(dialog.getByText(fixed, { exact: true })).toBeVisible();
      await expect(dialog.getByText(first, { exact: true })).toHaveCount(0);
      await expect(dialog.getByText('Edited', { exact: true })).toBeVisible();
    }

    // An unfinished edit guards closing and comes back with the card draft.
    await aliceDialog.getByRole('button', { name: 'Edit comment' }).click();
    await editor.fill(unsent);
    await expect(
      alice.getByRole('status', { name: 'Draft status' }),
    ).toHaveText('Draft saved on this device.');
    await alice.keyboard.press('Escape');
    await aliceDialog
      .getByRole('button', { name: 'Keep draft and close' })
      .click();
    await expect(aliceDialog).not.toBeVisible();
    await alice
      .getByRole('button', { name: `Review draft for ${title}`, exact: true })
      .click();
    await expect(editor).toHaveValue(unsent);
    await aliceDialog
      .locator('form', {
        has: alice.getByRole('textbox', { name: 'Edit comment' }),
      })
      .getByRole('button', { name: 'Cancel' })
      .click();
    await expect(aliceDialog.getByText(fixed, { exact: true })).toBeVisible();
    await expect(bobDialog.getByText(fixed, { exact: true })).toBeVisible();

    // Deleting asks once, then removes the comment for everyone.
    // A double-click must not answer its own question.
    const confirm = aliceDialog.getByRole('button', {
      name: 'Confirm delete comment',
    });
    await aliceDialog
      .getByRole('button', { name: 'Delete comment' })
      .dblclick();
    await expect(confirm).toBeEnabled();
    await expect(bobDialog.getByText(fixed, { exact: true })).toBeVisible();
    await confirm.click();
    for (const dialog of [aliceDialog, bobDialog])
      await expect(dialog.getByText(fixed, { exact: true })).toHaveCount(0);
    await expect(
      aliceDialog.getByRole('heading', { name: 'Conversation' }),
    ).toBeFocused();

    const boardId = new URL(alice.url()).pathname.split('/').at(-1)!;
    const { snapshot } = (await (
      await alice.request.get(`/api/boards/${boardId}`)
    ).json()) as { snapshot: Snapshot };
    const card = snapshot.cards.find((item) => item.title === title)!;
    expect(snapshot.comments.filter((item) => item.cardId === card.id)).toEqual(
      [],
    );
    expect(failures).toEqual([]);
  } finally {
    await aliceContext.close();
    await bobContext.close();
  }
});

test('a comment the server refuses stays readable in the open card', async ({
  page,
  context,
}) => {
  const body = `Refused once ${crypto.randomUUID().slice(0, 8)}`;
  let refuse = true;
  await page.routeWebSocket(/\/realtime\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message)) as {
        type: string;
        mutation?: Mutation;
      };
      if (sent.mutation?.command.type !== 'comment.create' || !refuse) {
        server.send(message);
        return;
      }
      refuse = false;
      socket.send(
        JSON.stringify({
          type: 'error',
          clientMutationId: sent.mutation.clientMutationId,
          message: 'Comment limit reached',
        }),
      );
    });
  });
  // On a phone the comment field is far below the notices.
  await page.setViewportSize({ width: 390, height: 844 });
  await openDemo(page, 'Alice');
  const card = page.getByRole('button', {
    name: 'Draft the launch announcement',
    exact: true,
  });
  await card.click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel('Add a comment', { exact: true });
  await field.fill(body);
  await dialog.getByRole('button', { name: 'Post comment' }).click();
  // One notice holds both the reason and the text.
  const refused = dialog.getByRole('alert');
  await expect(refused).toHaveCount(1);
  await expect(refused).toContainText('Could not save');
  await expect(refused).toContainText('Comment limit reached');
  await expect(refused.getByText(body, { exact: true })).toBeInViewport();
  await refused.getByRole('button', { name: 'Retry my draft' }).click();
  await expect(refused).toHaveCount(0);
  await expect(
    dialog.getByRole('listitem').getByText(body, { exact: true }),
  ).toBeVisible();

  // Nor is it silent when a comment cannot be sent in the first place.
  await context.setOffline(true);
  await expect(dialog.getByText('Offline', { exact: true })).toBeAttached();
  await field.fill('Written offline');
  await dialog.getByRole('button', { name: 'Post comment' }).click();
  await expect(field).toBeFocused();
  await expect(refused).toContainText('Reconnect before submitting.');
  await expect(refused).toBeInViewport({ ratio: 1 });
  await expect(field).toHaveValue('Written offline');
});
