import { test, expect, setLanguage } from './fixture';

for (const mode of [
  { width: 1280, height: 720, reducedMotion: 'no-preference' as const },
  { width: 390, height: 844, reducedMotion: 'reduce' as const },
]) {
  test(`card dialog preserves keyboard focus and unsaved edits at ${mode.width}px with ${mode.reducedMotion}`, async ({
    page,
  }) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.setViewportSize({ width: mode.width, height: mode.height });
    await page.emulateMedia({ reducedMotion: mode.reducedMotion });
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
    ).toHaveText('Connected');
    const title = `Keyboard review ${crypto.randomUUID().slice(0, 8)}`;
    await page.getByLabel('New card in Backlog').fill(title);
    await page
      .getByRole('region', { name: 'Backlog', exact: true })
      .getByRole('button', { name: 'Add card', exact: true })
      .click();
    const opener = page.getByRole('button', { name: title, exact: true });
    await expect(opener).toBeVisible();
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'CARD DETAILS' });
    const close = dialog.getByRole('button', { name: 'Close card' });
    await expect(dialog).toBeVisible();
    await expect(close).toBeFocused();
    await expect(dialog).toHaveCSS(
      'animation-name',
      mode.reducedMotion === 'reduce' ? 'none' : 'motion-dialog-in',
    );
    await page.keyboard.press('Shift+Tab');
    expect(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    ).toBe(true);
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    for (let index = 0; index < 24; index++) {
      await page.keyboard.press('Tab');
      const focus = await dialog.evaluate((element) => ({
        inside: element.contains(document.activeElement),
        tag: document.activeElement?.tagName,
        label: document.activeElement?.getAttribute('aria-label'),
      }));
      expect(focus.inside, `Tab ${index + 1}: ${JSON.stringify(focus)}`).toBe(
        true,
      );
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(mode.width);
    expect(
      await dialog.evaluate((element) => element.scrollWidth),
    ).toBeLessThanOrEqual(
      await dialog.evaluate((element) => element.clientWidth),
    );
    // Status texts appear while typing; the fields must not move under it.
    const fieldTops = () =>
      dialog.evaluate(async (element) => {
        await Promise.all(element.getAnimations().map((item) => item.finished));
        const content = element.querySelector('.card-detail-content')!;
        return [...content.querySelectorAll('form :is(input, textarea)')].map(
          (field) =>
            Math.round(field.getBoundingClientRect().top + content.scrollTop),
        );
      });
    const tops = await fieldTops();
    await dialog.getByLabel('Title', { exact: true }).fill(`${title} edited`);
    await expect(
      dialog.getByRole('status', { name: 'Draft status' }),
    ).toHaveText('Draft saved on this device.');
    expect(await fieldTops()).toEqual(tops);
    // Chromium does not let a page cancel a second Escape in a row, so the
    // dialog has to come back with the same question. An assertion in between
    // would count as user activation and hide that.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('alert')).toBeFocused();
    await expect(
      dialog.getByRole('button', { name: 'Continue editing' }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Continue editing' }).click();
    await expect(dialog.getByLabel('Title', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue(
      `${title} edited`,
    );
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: 'Discard and close' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue(
      title,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    const activity = page.getByRole('region', { name: 'Recent activity' });
    await expect(
      activity.getByRole('heading', { name: 'Recent activity' }),
    ).toBeFocused();
    await expect(activity).toBeInViewport();
    await expect(activity.getByRole('listitem').first()).toContainText(
      'card · create',
    );
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(activity).not.toBeVisible();
    await opener.focus();
    await page.keyboard.press('Enter');
    // The card gets a new button in its new column, and focus returns to that.
    await dialog
      .getByRole('combobox', { name: 'Move to' })
      .selectOption({ label: 'In Progress' });
    const movements = [dialog, page.getByRole('main')].map((region) =>
      region.getByRole('status', { name: 'Card movement' }),
    );
    // The page has the text already, so closing the card does not repeat it.
    for (const movement of movements)
      await expect(movement).toHaveText(`Moved ${title} to In Progress.`);
    await close.click();
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    for (const movement of movements) await expect(movement).toBeEmpty();
    const archive = dialog.getByRole('button', {
      name: 'Archive card',
      exact: true,
    });
    await archive.click();
    await dialog
      .getByRole('button', { name: 'Confirm archive card' })
      .locator('xpath=..')
      .getByRole('button', { name: 'Cancel' })
      .click();
    await expect(archive).toBeFocused();
    await archive.click();
    await dialog
      .getByRole('button', { name: 'Confirm archive card', exact: true })
      .click();
    await expect(dialog).not.toBeVisible();
    await expect(opener).not.toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Website Launch', exact: true }),
    ).toBeFocused();
    expect(failures).toEqual([]);
  });
}

test('mobile card actions stay available and cancel preserves the draft guard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  await page
    .getByRole('button', { name: 'Map the customer journey', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'CARD DETAILS' });
  const actions = dialog.locator('.card-mobile-actions');
  const save = dialog.getByRole('button', { name: 'Save changes' });
  const cancel = actions.getByRole('button', { name: 'Cancel' });
  await expect(save).toBeInViewport();
  await expect(cancel).toBeInViewport();
  const description = dialog.getByLabel('Description');
  const edit = `Mobile edit ${crypto.randomUUID()}`;
  await description.fill(edit);
  const inputBox = await description.boundingBox();
  const actionsBox = await actions.boundingBox();
  expect(inputBox).not.toBeNull();
  expect(actionsBox).not.toBeNull();
  expect(inputBox!.y + inputBox!.height).toBeLessThanOrEqual(actionsBox!.y);
  await page.setViewportSize({ width: 320, height: 800 });
  const due = dialog.getByLabel('Due date');
  await due.evaluate((field) => {
    for (const name of ['focus', 'focusin'])
      field.addEventListener(
        name,
        () => field.setAttribute(`data-native-${name}`, 'observed'),
        { once: true },
      );
  });
  await due.focus();
  await due.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect
    .poll(() =>
      due.evaluate((field) => {
        const footer = field
          .closest('dialog')!
          .querySelector('.card-mobile-actions')!;
        return (
          field.getBoundingClientRect().bottom <=
          footer.getBoundingClientRect().top
        );
      }),
    )
    .toBe(true)
    .catch(async (error) => {
      console.error(
        'Date focus diagnostics',
        await due.evaluate((field) => ({
          activeTag: document.activeElement?.tagName,
          hostFocused: document.activeElement === field,
          focusWithin: field.matches(':focus-within'),
          nativeFocus: field.getAttribute('data-native-focus'),
          nativeFocusIn: field.getAttribute('data-native-focusin'),
          field: field.getBoundingClientRect().toJSON(),
          content: field
            .closest('.card-detail-content')
            ?.getBoundingClientRect()
            .toJSON(),
        })),
      );
      throw error;
    });
  const dueBox = await due.boundingBox();
  const mobileActions = await actions.boundingBox();
  expect(dueBox).not.toBeNull();
  expect(mobileActions).not.toBeNull();
  expect(dueBox!.y + dueBox!.height).toBeLessThanOrEqual(mobileActions!.y);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await cancel.click();
  const guard = dialog.getByRole('alert');
  await expect(guard).toBeFocused();
  await expect(guard).toBeInViewport();
  await guard.getByRole('button', { name: 'Continue editing' }).click();
  await expect(description).toHaveValue(edit);
  await save.click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  await page
    .getByRole('button', { name: 'Map the customer journey', exact: true })
    .click();
  await expect(page.getByLabel('Description')).toHaveValue(edit);
});

test('card comment indicator reflects the actual comments and locale', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const title = `Comments ${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel('New card in Backlog').fill(title);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('button', { name: 'Add card', exact: true })
    .click();
  const card = page.getByRole('button', { name: title, exact: true });
  const surface = card.locator('xpath=../..');
  const cardBox = await card.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(cardBox!.width).toBeGreaterThanOrEqual(44);
  expect(cardBox!.height).toBeGreaterThanOrEqual(44);
  const handle = page.getByRole('button', { name: `Move ${title}` });
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  expect(handleBox!.width).toBeGreaterThanOrEqual(44);
  expect(handleBox!.height).toBeGreaterThanOrEqual(44);
  await handle.hover();
  await expect(handle).toHaveCSS('transform', 'none');
  await expect(surface.getByRole('img', { name: /comment/ })).toHaveCount(0);
  await card.click();
  await page.getByLabel('Add a comment').fill('First comment');
  await page.getByRole('button', { name: 'Post comment' }).press('Enter');
  await expect(
    page.getByRole('dialog').locator('li').getByText('First comment', {
      exact: true,
    }),
  ).toBeVisible();
  // Posting disables the controls for a moment, which must not lose focus.
  await expect(page.getByLabel('Add a comment')).toBeFocused();
  await page.getByRole('button', { name: 'Close card' }).click();
  await expect(
    surface.getByRole('img', { name: '1 comment(s)' }),
  ).toBeVisible();
  await setLanguage(page, 'zh-TW');
  await expect(surface.getByRole('img', { name: '1 則留言' })).toBeVisible();
});

test('card dialog handles blank text, file picker cancel, long words and moved columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const suffix = crypto.randomUUID().slice(0, 8);
  const columnTitle = `Moved ${suffix}`;
  await page.getByLabel('New column name').fill(columnTitle);
  await page.getByRole('button', { name: '+ Add column' }).click();
  const column = page.getByRole('region', { name: columnTitle, exact: true });
  await column.getByLabel('Column options').click();
  await column.getByRole('button', { name: 'Move left' }).click();
  const boardColumns = () =>
    page
      .getByRole('region', { name: 'Board columns' })
      .getByRole('heading', { level: 2 })
      .allTextContents();
  await expect
    .poll(async () => (await boardColumns()).at(-1))
    .not.toBe(columnTitle);
  const title = `https://example.com/${'details'.repeat(10)}${suffix}`;
  await page.getByLabel('New card in Backlog').fill(title);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('button', { name: 'Add card', exact: true })
    .click();
  await page.getByRole('button', { name: title, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'CARD DETAILS' });
  expect(
    await dialog
      .getByRole('combobox', { name: 'Move to' })
      .getByRole('option')
      .allTextContents(),
  ).toEqual(await boardColumns());

  // Dismissing the system file picker bubbles a cancel event to the dialog.
  await dialog
    .getByLabel('Upload a file')
    .dispatchEvent('cancel', { bubbles: true });
  await expect(dialog).toBeVisible();

  // Spaces pass `required` but are blank to the server.
  const titleField = dialog.getByLabel('Title', { exact: true });
  await titleField.fill('   ');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  expect(
    await titleField.evaluate(
      (field: HTMLInputElement) => field.validity.patternMismatch,
    ),
  ).toBe(true);
  await expect(dialog).toBeVisible();
  await titleField.fill(title);
  const comment = dialog.getByLabel('Add a comment');
  const post = dialog.getByRole('button', { name: 'Post comment' });
  const message = () =>
    comment.evaluate((field: HTMLTextAreaElement) => field.validationMessage);
  await comment.fill('   ');
  await post.click();
  expect(await message()).toBe('Enter some text.');
  await expect(comment).toBeFocused();
  const link = `https://example.com/${'token'.repeat(60)}`;
  await comment.fill(link);
  expect(await message()).toBe('');
  await post.click();
  await expect(
    dialog.getByRole('listitem').getByText(link, { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole('combobox', { name: 'Move to' })
    .selectOption({ label: 'In Progress' });
  await expect(
    dialog.getByRole('status', { name: 'Card movement' }),
  ).toHaveText(`Moved ${title} to In Progress.`);
  const content = dialog.locator('.card-detail-content');
  expect(
    await content.evaluate((element) => element.scrollWidth),
  ).toBeLessThanOrEqual(
    await content.evaluate((element) => element.clientWidth),
  );
  await dialog.getByRole('button', { name: 'Close card' }).click();
  await expect(dialog).not.toBeVisible();
  if (!(await column.getByRole('button', { name: 'Move left' }).isVisible()))
    await column.getByLabel('Column options').click();
  await column.getByRole('button', { name: 'Remove empty column' }).click();
  await expect(column).toHaveCount(0);

  await page.getByRole('button', { name: 'Board settings' }).click();
  await page.getByRole('button', { name: 'Archive board' }).click();
  await expect(
    page.getByRole('button', { name: 'Confirm archive board' }),
  ).toBeFocused();
});

test('controls are at least 24 px in both directions on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const small = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          'a[href], button, select, summary, textarea, input:not([type=checkbox], [type=file], [type=radio])',
        ),
      ]
        .filter((control) => {
          const { width, height } = control.getBoundingClientRect();
          return (
            width > 0 &&
            // Links inside a sentence are exempt, and so is the skip link.
            getComputedStyle(control).display !== 'inline' &&
            !control.matches('.skip-link, .sr-only') &&
            Math.min(width, height) < 24
          );
        })
        .map((control) => control.textContent || control.ariaLabel),
    );
  await page.goto('/');
  await expect(page.getByRole('radio', { name: 'English' })).toBeEnabled();
  expect(await small()).toEqual([]);
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByLabel('Column options')
    .click();
  expect(await small()).toEqual([]);
  await page.getByRole('button', { name: 'Board settings' }).click();
  expect(await small()).toEqual([]);
  await page
    .getByRole('button', { name: 'Map the customer journey', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Add a comment').fill('Tap me');
  await dialog.getByRole('button', { name: 'Post comment' }).click();
  await dialog.getByRole('button', { name: 'Delete comment' }).last().click();
  await dialog.getByRole('button', { name: 'Archive card' }).click();
  expect(await small()).toEqual([]);
  await dialog.getByRole('button', { name: 'Close card' }).click();
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Members', exact: true }),
  ).toBeVisible();
  expect(await small()).toEqual([]);
});

test('column options close on Escape, on a press or focus elsewhere and when another opens', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try as Alice' }).click();
  await expect(
    page.getByRole('status', { name: 'Connection status' }),
  ).toHaveText('Connected');
  const column = (name: string) =>
    page.getByRole('region', { name, exact: true });
  const opener = (name: string) => column(name).getByLabel('Column options');
  const action = (name: string) =>
    column(name).getByRole('button', { name: 'Move right' });
  await opener('Backlog').click();
  await expect(action('Backlog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(action('Backlog')).toBeHidden();
  await expect(opener('Backlog')).toBeFocused();
  await opener('Backlog').click();
  await expect(action('Backlog')).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(action('Backlog')).toBeHidden();
  await opener('Backlog').press('Enter');
  await expect(action('Backlog')).toBeVisible();
  await opener('In Progress').press('Enter');
  await expect(action('In Progress')).toBeVisible();
  await expect(action('Backlog')).toBeHidden();
  // A press on the padding focuses the page behind, not another control.
  await action('In Progress')
    .locator('xpath=../..')
    .click({ position: { x: 4, y: 4 } });
  await expect(action('In Progress')).toBeVisible();
  // Left open, the menu would cover the card that focus moves to.
  await column('In Progress')
    .getByRole('button', { name: 'Remove empty column' })
    .press('Tab');
  await expect(action('In Progress')).toBeHidden();
});
