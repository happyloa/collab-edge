import {
  test,
  expect,
  isolatedContext,
  setLanguage,
  pageAlert,
} from './fixture';
import type { Page } from '@playwright/test';
import { translate, type Locale } from '../src/i18n/messages';

const password = 'Portfolio-transfer-password-2026';

test('owner and recipient confirm an ownership transfer from separate accounts', async ({
  browser,
}, testInfo) => {
  const ownerContext = await isolatedContext(browser, testInfo);
  const recipientContext = await isolatedContext(browser, testInfo);
  const owner = await ownerContext.newPage();
  const recipient = await recipientContext.newPage();
  const suffix = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `owner-${suffix}@example.com`;
  const recipientEmail = `recipient-${suffix}@example.com`;

  async function register(page: Page, name: string, email: string) {
    await page.goto('/register');
    await page.getByLabel('Your name').fill(name);
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    const submit = page.getByRole('button', { name: 'Create account' });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page).toHaveURL(/\/workspaces$/);
  }

  try {
    await register(owner, 'Transfer Owner', ownerEmail);
    await register(recipient, 'Transfer Recipient', recipientEmail);

    await owner
      .getByLabel('New workspace', { exact: true })
      .fill('Transfer Team');
    await owner
      .getByRole('button', { name: 'Create workspace', exact: true })
      .click();
    await expect(
      owner.getByRole('heading', { name: 'Transfer Team' }),
    ).toBeVisible();
    await owner.getByLabel('Invite a registered teammate').fill(recipientEmail);
    await owner.getByRole('button', { name: 'Add member' }).click();
    await expect(
      owner.getByText(recipientEmail, { exact: true }),
    ).toBeVisible();

    for (const width of [320, 390]) {
      await owner.setViewportSize({ width, height: 844 });
      for (const locale of ['en', 'zh-TW'] as Locale[]) {
        await setLanguage(owner, locale);
        for (const label of [
          'Invite a registered teammate',
          'Transfer to',
          'Confirm with your password',
        ]) {
          const field =
            label === 'Transfer to'
              ? owner.getByRole('combobox', {
                  name: translate(locale, label),
                  exact: true,
                })
              : owner.getByLabel(translate(locale, label), { exact: true });
          await expect(field).toBeVisible();
          expect(
            (await field.boundingBox())?.width,
            `${width}/${locale}/${label}`,
          ).toBeGreaterThanOrEqual(160);
        }
        expect(
          await owner.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      }
    }
    await setLanguage(owner, 'en');

    await recipient.reload();
    await expect(
      recipient.getByRole('heading', { name: 'Transfer Team' }),
    ).toBeVisible();
    await expect(
      recipient.getByRole('button', { name: 'Accept ownership' }),
    ).toHaveCount(0);

    await owner
      .getByLabel('Transfer to')
      .selectOption({ label: 'Transfer Recipient' });
    await owner.getByLabel('Confirm with your password').fill('incorrect');
    await owner.getByRole('button', { name: 'Request transfer' }).click();
    await expect(pageAlert(owner)).toContainText('Incorrect password');
    await owner.getByLabel('Confirm with your password').fill(password);
    await owner.getByRole('button', { name: 'Request transfer' }).click();
    await expect(
      owner.getByRole('button', { name: 'Cancel transfer' }),
    ).toBeVisible();

    await recipient.reload();
    await expect(
      recipient.getByRole('button', { name: 'Accept ownership' }),
    ).toBeVisible();
    await recipient.getByLabel('Confirm with your password').fill('incorrect');
    await recipient.getByRole('button', { name: 'Accept ownership' }).click();
    await expect(pageAlert(recipient)).toContainText('Incorrect password');
    await recipient.getByLabel('Confirm with your password').fill(password);
    await recipient.getByRole('button', { name: 'Accept ownership' }).click();
    await expect(
      recipient.locator('[data-workspace-role]', { hasText: 'OWNER' }),
    ).toBeVisible();
    await expect(
      recipient.getByRole('button', { name: 'Accept ownership' }),
    ).toHaveCount(0);

    await owner.reload();
    await expect(
      owner.locator('[data-workspace-role]', { hasText: 'EDITOR' }),
    ).toBeVisible();
    await expect(
      owner.getByRole('button', { name: 'Request transfer' }),
    ).toHaveCount(0);
    let changes = 0;
    for (const page of [owner, recipient])
      page.on('request', (request) => {
        if (request.method() === 'PATCH') changes++;
      });
    const members = recipient.getByRole('listitem').filter({
      hasText: ownerEmail,
    });
    const remove = members.getByRole('button', { name: 'Remove', exact: true });
    const confirmRemove = members.getByRole('button', {
      name: 'Confirm remove Transfer Owner',
    });
    await remove.click();
    await expect(confirmRemove).toBeVisible();
    await members.getByRole('button', { name: 'Cancel' }).click();
    await expect(remove).toBeFocused();
    await remove.click();
    await expect(confirmRemove).toBeVisible();
    expect(changes).toBe(0);
    await confirmRemove.click();
    await expect(members).toHaveCount(0);
    expect(changes).toBe(1);
    await recipient.getByLabel('Invite a registered teammate').fill(ownerEmail);
    await recipient.getByRole('button', { name: 'Add member' }).click();
    await expect(remove).toBeVisible();

    await owner.reload();
    const leave = owner.getByRole('button', {
      name: 'Leave workspace',
      exact: true,
    });
    await leave.click();
    await owner.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(leave).toBeFocused();
    await leave.click();
    const confirmLeave = owner.getByRole('button', {
      name: 'Confirm leave workspace',
    });
    await expect(confirmLeave).toBeVisible();
    await expect(
      owner.getByRole('heading', { name: 'Transfer Team' }),
    ).toBeVisible();
    expect(changes).toBe(2);
    await confirmLeave.click();
    await expect(
      owner.getByRole('heading', { name: 'No workspaces yet' }),
    ).toBeVisible();
    expect(changes).toBe(3);
  } finally {
    await ownerContext.close();
    await recipientContext.close();
  }
});
