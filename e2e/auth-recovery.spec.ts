import { test, expect, setLanguage, pageAlert } from './fixture';

test('recovery is reachable from login and validates both passwords', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/reset-password$/);
  await expect(
    page.getByRole('heading', { name: 'Reset your password' }),
  ).toBeVisible();
  const submit = page.getByRole('button', { name: 'Set new password' });
  await expect(submit).toBeEnabled();
  await page
    .getByLabel('New password', { exact: true })
    .fill('A-long-new-password-2026');
  await page
    .getByLabel('Confirm new password')
    .fill('A-long-new-password-2026');
  await submit.press('Enter');
  await expect(pageAlert(page)).toHaveText(
    'Verify your email with Cloudflare Access first',
  );
  // The request disabled the button, which drops the focus from it.
  await expect(submit).toBeFocused();
  await page
    .getByLabel('Confirm new password')
    .fill('A-different-password-2026');
  await submit.click();
  await expect(pageAlert(page)).toHaveText('Passwords do not match');

  await setLanguage(page, 'zh-TW');
  await expect(page.getByRole('heading', { name: '重設密碼' })).toBeVisible();
  await expect(pageAlert(page)).toHaveText('兩次輸入的密碼不相同');
  await page.getByRole('link', { name: '返回登入' }).click();
  await expect(page).toHaveURL(/\/login$/);
});
