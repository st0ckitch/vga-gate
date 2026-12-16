import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

/** Playwright opens ONLY our own app on localhost (rule 1). */
const PORT = 3100;
const swapDb = (url: string) => {
  const u = new URL(url);
  u.pathname = "/auction_e2e";
  return u.toString();
};
export const e2eAppUrl = swapDb(process.env.DATABASE_URL!);
export const e2eMigrateUrl = swapDb(process.env.DATABASE_MIGRATE_URL!);
export const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { baseURL, trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testMatch: /\d\d-.*\.spec\.ts/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone\.spec\.ts/, dependencies: ["desktop"] },
  ],
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `${baseURL}/sign-in`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATABASE_URL: e2eAppUrl,
      DATABASE_MIGRATE_URL: e2eMigrateUrl,
      BETTER_AUTH_URL: baseURL,
      AUTH_RATE_LIMIT: "relaxed",
      UPLOAD_DIR: "var/e2e-uploads",
    },
  },
});
