// Open each page of the worker portal from the menu.
import { test, expect } from '@playwright/test';
import { useFakeBackend } from './support/fakeBackend.js';
import { watchForCrashes, expectScreenOk } from './support/crashWatch.js';

const WORKER_PAGES = ['Dashboard', 'My Events', 'Profile', 'History'];

test('worker portal pages open', async ({ page }) => {
  const errors = watchForCrashes(page);
  await useFakeBackend(page, { role: 'worker' });
  await page.goto('/');

  // The worker's name shows once they're signed in.
  await expect(page.getByText('Test Worker').first()).toBeVisible();
  await expectScreenOk(page, errors, 'Worker home');

  for (const label of WORKER_PAGES) {
    await page.locator('button:has(svg.lucide-menu)').click();
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.waitForLoadState('networkidle');
    if (label === 'My Events') await expect(page.getByText('Test Casino Night').first()).toBeVisible();
    await expectScreenOk(page, errors, `Worker > ${label}`);
  }
});
