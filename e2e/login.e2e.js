// The sign-in screens open without errors.
import { test, expect } from '@playwright/test';
import { useFakeBackend } from './support/fakeBackend.js';
import { watchForCrashes, expectScreenOk } from './support/crashWatch.js';

test('login screen offers worker and admin sign-in', async ({ page }) => {
  const errors = watchForCrashes(page);
  await useFakeBackend(page, { role: null });
  await page.goto('/');

  await expect(page.getByText('Select Login Type')).toBeVisible();
  await page.getByRole('button', { name: 'Admin Login' }).click();
  await expect(page.getByRole('heading', { name: 'Admin Login' })).toBeVisible();
  await expectScreenOk(page, errors, 'Admin login');

  await page.goto('/');
  await page.getByRole('button', { name: 'Worker Login' }).click();
  await expect(page.getByRole('heading', { name: 'Worker Login' })).toBeVisible();
  await expectScreenOk(page, errors, 'Worker login');
});
