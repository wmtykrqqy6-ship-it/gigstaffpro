// Collects JavaScript errors a page throws, so a test can fail when a
// screen crashes. (The app has no error screen: a crash blanks the page.)
import { expect } from '@playwright/test';

export function watchForCrashes(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

// The screen drew something and nothing crashed along the way.
export async function expectScreenOk(page, errors, label) {
  await expect(page.locator('#root'), `${label}: page went blank`).not.toBeEmpty();
  expect(errors, `${label}: JavaScript error`).toEqual([]);
}
