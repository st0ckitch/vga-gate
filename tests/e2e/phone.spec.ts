import { expect, test } from "@playwright/test";
import { PASSWORD } from "./helpers";

/** Runs after the desktop project, with the people it created. A client needs no authenticator. */
test("phone: sign in and move around without sideways scrolling", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("client-a@example.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/);
  for (const path of ["/dashboard", "/profile"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My details" }).click();
  await expect(page.getByLabel("Company")).toBeVisible();
});
