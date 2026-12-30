import { test, expect } from '@playwright/test';

test.describe('StoreSnap responsive shell, sidebar order, and multilingual switching', () => {
  test('renders continuous sidebar without group headings and switches en -> kn -> hi', async ({ page }, testInfo) => {
    await page.goto('/');

    const isDesktop = testInfo.project.name === 'desktop-1440';
    if (isDesktop) {
      const sidebar = page.locator('.desktop-sidebar');
      await expect(sidebar).toBeVisible();
      await expect(page.locator('.bottom-nav')).toBeHidden();
      // Verify section headings are removed and Settings & sync is last
      await expect(sidebar).not.toContainText(/Operations|Retention|Store & account/i);
      const navLinks = sidebar.locator('.sidebar-nav a');
      await expect(navLinks).toHaveCount(10);
      await expect(navLinks.last()).toContainText(/Settings & sync/i);

      await page.locator('.desktop-topbar select').selectOption('kn');
      await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
      await page.locator('.desktop-topbar select').selectOption('hi');
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
      await page.locator('.desktop-topbar select').selectOption('en');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    } else {
      await expect(page.locator('.desktop-sidebar')).toBeHidden();
      await expect(page.locator('.bottom-nav')).toBeVisible();
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      const innerWidth = await page.evaluate(() => window.innerWidth);
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 1);
      await page.locator('.top-bar select').selectOption('kn');
      await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
      await page.locator('.top-bar select').selectOption('hi');
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    }

    await expect(page.locator('body')).not.toContainText(/BIMTECH|Build to Lead/i);
  });
});
