import { test, expect, isolatedContext, setLanguage } from './fixture';
import type { Page } from '@playwright/test';

test('board access comes before management and remains usable on narrow screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Layout tester');
  await page
    .getByLabel('Email address')
    .fill(`layout-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('A-layout-test-password-2026');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await page
    .getByLabel('New workspace', { exact: true })
    .fill('Layout workspace');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('No boards yet.')).toBeVisible();
  await page.getByLabel('New board', { exact: true }).fill('First board');
  await page.getByRole('button', { name: 'Create board' }).click();
  const board = page.getByRole('link', { name: /First board/ });
  await expect(board).toBeVisible();
  const boardY = (await board.boundingBox())!.y;
  const managementY = (await page
    .getByText('Workspace management', { exact: true })
    .boundingBox())!.y;
  expect(boardY).toBeLessThan(managementY);
  const accountRemoval = page.getByRole('button', {
    name: 'Delete my account',
  });
  await expect(accountRemoval).toBeVisible();
  expect(boardY).toBeLessThan((await accountRemoval.boundingBox())!.y);
  const invitation = page.getByLabel('Invite a registered teammate');
  await invitation.fill('saved@example.com');
  await page.getByText('Workspace management', { exact: true }).click();
  await expect(invitation).toBeHidden();
  await page.getByText('Workspace management', { exact: true }).click();
  await expect(invitation).toHaveValue('saved@example.com');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await setLanguage(page, 'zh-TW');
  await expect(page.getByRole('heading', { name: '你的看板' })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test('long names and emails stay inside a phone-width workspace page', async ({
  page,
  browser,
}, testInfo) => {
  const memberContext = await isolatedContext(browser, testInfo);
  const member = await memberContext.newPage();
  const suffix = crypto.randomUUID().replaceAll('-', '');
  const memberName = 'Wolfeschlegelsteinhausenbergerdorff'.repeat(2);
  const memberEmail = `averylongmailboxname${suffix}@example.com`;
  const workspaceName = 'MarketingOperationsTeam2027'.repeat(2);
  const boardName = 'Website launch and Q3 marketing planning';
  async function register(target: Page, name: string, email: string) {
    await target.goto('/register');
    await target.getByLabel('Your name').fill(name);
    await target.getByLabel('Email address').fill(email);
    await target
      .getByLabel('Password', { exact: true })
      .fill('A-layout-test-password-2026');
    await target
      .getByRole('button', { name: 'Create account', exact: true })
      .click();
    await expect(target).toHaveURL(/\/workspaces$/);
  }
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
  try {
    await register(member, memberName, memberEmail);
    await page.setViewportSize({ width: 390, height: 844 });
    await register(page, 'Layout owner', `long-${suffix}@example.com`);
    await page.getByLabel('New workspace', { exact: true }).fill(workspaceName);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(
      page.getByRole('heading', { name: workspaceName }),
    ).toBeVisible();
    for (const name of [boardName, workspaceName]) {
      await page.getByLabel('New board', { exact: true }).fill(name);
      await page.getByRole('button', { name: 'Create board' }).click();
      await expect(
        page.getByRole('link', { name: new RegExp(name) }),
      ).toBeVisible();
    }
    await page.getByLabel('Invite a registered teammate').fill(memberEmail);
    await page.getByRole('button', { name: 'Add member' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    for (const button of [
      page.getByRole('button', { name: `Confirm remove ${memberName}` }),
      page.getByRole('button', { name: 'Cancel', exact: true }),
    ])
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: 'Capacity and limits' }).click();
    await expect(page.getByRole('heading', { name: boardName })).toBeVisible();
    // iOS Safari zooms the page when a focused control is below 16px.
    await expect(
      page.getByLabel(`Role for ${memberName}`, { exact: true }),
    ).toHaveCSS('font-size', '16px');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await overflow(), `${width}`).toBeLessThanOrEqual(0);
    }
  } finally {
    await memberContext.close();
  }
});
