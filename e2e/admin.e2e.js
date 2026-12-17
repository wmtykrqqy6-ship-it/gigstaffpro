// Click through every admin menu group and sub-tab, and every Settings tab.
// Each screen must draw and must not throw a JavaScript error.
import { test, expect } from '@playwright/test';
import { useFakeBackend } from './support/fakeBackend.js';
import { watchForCrashes, expectScreenOk } from './support/crashWatch.js';
import { ADMIN_NAV_GROUPS } from '../src/utils/adminNav.js';
import { SETTINGS_TOPICS } from '../src/utils/settingsTabs.js';

// The admin menu: a row of group buttons, and a row of sub-tabs under it.
// Names can end in a red count badge ("Home 2"), so match the start only.
const menu = (page) => page.locator('div.bg-white.border-b.shadow-sm');
const startsWith = (label) => new RegExp(`^\\s*${label}(?![A-Za-z])`);
const groupButton = (page, label) => menu(page).locator('button.border-b-2').filter({ hasText: startsWith(label) });
const subTab = (page, label) => menu(page).locator('button.rounded-full').filter({ hasText: startsWith(label) });

// Made-up rows (e2e/support/fakeData.js) that should show on these pages,
// proving the page read its data and not just an empty shell.
const SHOWS = {
  events: 'Test Casino Night',
  staff: 'Second Worker',
  clients: 'Test Client Co',
};

test.beforeEach(async ({ page }) => {
  await useFakeBackend(page, { role: 'admin' });
});

for (const group of ADMIN_NAV_GROUPS) {
  test(`admin: ${group.label} pages open`, async ({ page }) => {
    const errors = watchForCrashes(page);
    await page.goto('/');

    await expect(groupButton(page, group.label)).toBeVisible();
    await groupButton(page, group.label).click();
    await expectScreenOk(page, errors, group.label);

    if (group.views.length > 1) {
      for (const view of group.views) {
        await subTab(page, view.label).click();
        // The clicked sub-tab is highlighted once its page is showing.
        await expect(subTab(page, view.label)).toHaveClass(/bg-red-900/);
        await page.waitForLoadState('networkidle');
        if (SHOWS[view.id]) await expect(page.getByText(SHOWS[view.id]).first()).toBeVisible();
        await expectScreenOk(page, errors, `${group.label} > ${view.label}`);
      }
    } else {
      await page.waitForLoadState('networkidle');
      await expectScreenOk(page, errors, group.label);
    }
  });
}

test('admin: every Settings tab opens', async ({ page }) => {
  const errors = watchForCrashes(page);
  await page.goto('/');
  await groupButton(page, 'Settings').click();

  for (const topic of SETTINGS_TOPICS) {
    await page.getByRole('button', { name: topic.label, exact: true }).first().click();
    for (const tab of topic.tabs) {
      const tabButton = page.getByRole('button', { name: tab.label, exact: true });
      // A topic with one tab has no tab row; its page is already open.
      if (await tabButton.count()) await tabButton.first().click();
      await page.waitForLoadState('networkidle');
      await expectScreenOk(page, errors, `Settings > ${topic.label} > ${tab.label}`);
    }
  }
});
