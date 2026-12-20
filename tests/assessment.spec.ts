import { expect, test } from '@playwright/test';

const signInConfigured = process.env.CLICKFIELD_AUTH_TEST === '1';

test('the app requires real configuration or an authenticated session', async ({ page }) => {
  await page.goto('/');
  const heading = signInConfigured ? 'Sign in to ClickfieldAI' : 'ClickfieldAI setup required';
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toHaveCount(0);
  await expect(page.getByText('Demo GPS')).toHaveCount(0);
  await expect(page.getByText('Switch demo account')).toHaveCount(0);
  if (signInConfigured) {
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  } else {
    await expect(page.getByText(/Set NEXT_PUBLIC_SUPABASE_URL/)).toBeVisible();
  }
});
