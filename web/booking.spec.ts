import { test, expect } from "@playwright/test";

// Run against a local instance with a fresh demo database.
test("a cancellation promotes the first waiting player and keeps the rest in order", async ({ page }, info) => {
  await page.goto("http://127.0.0.1:8080/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const lineup = page.locator(".person");
  await button("Start demo →").click();
  await expect(lineup).toHaveText(["MayaBooked", "MaxWaitlist #1", "LeoWaitlist #2"]);
  await expect(page.getByRole("status")).toBeHidden({ timeout: 7000 });
  await page.screenshot({ path: info.outputPath("waitlist.png"), fullPage: true });

  await button("Cancel Maya’s booking →").click();
  await expect(lineup).toHaveText(["MaxBooked", "LeoWaitlist #1"]);
  await button("View as Max →").click();
  await expect(page.locator(".entry")).toContainText("Booked · 1 waiting");
  await page.getByLabel("Switch demo player").selectOption("leo");
  await expect(page.locator(".entry")).toContainText("Waitlist · #1");
  await button("Leave").click();
  await expect(lineup).toHaveText(["MaxBooked"]);
  await button("View as Max →").click();
  await button("Cancel").click();
  await expect(page.getByText("This court is open again.")).toBeVisible();
  await expect(page.getByText("18 of 18 slots open", { exact: false })).toBeVisible();
});

test("a mobile player can book, change days and join an occupied court as a second player", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:8080/");
  const slot = "Court 2 · 6:00 PM";
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const account = page.getByLabel("Switch demo player");
  await click("+ Book, " + slot);
  await expect(page.locator(".entry")).toContainText(slot);
  await click("Next week");
  await expect(page.getByText("18 of 18 slots open", { exact: false })).toBeVisible();
  await click("Today");
  await account.selectOption("leo");
  await click("Waitlist, " + slot);
  await expect(page.locator(".entry")).toContainText("Waitlist · #1");
  await expect(page.getByRole("status")).toBeHidden({ timeout: 7000 });
  await page.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await click("Leave");
  await expect(page.locator(".entry")).toHaveCount(0);
  await account.selectOption("maya");
  await click("Cancel");
  await expect(page.getByText("18 of 18 slots open", { exact: false })).toBeVisible();
});
