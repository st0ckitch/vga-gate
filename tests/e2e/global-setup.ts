import { execFileSync } from "node:child_process";
import pg from "pg";
import { runMigrations } from "../../scripts/migrate";
import { baseURL, e2eAppUrl, e2eMigrateUrl } from "../../playwright.config";
import { OWNER } from "./helpers";

export default async function globalSetup() {
  const c = new pg.Client({ connectionString: e2eMigrateUrl });
  await c.connect();
  await c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await c.end();
  await runMigrations(e2eMigrateUrl, e2eAppUrl);
  execFileSync("pnpm", ["-s", "owner:create", OWNER.email, OWNER.name], {
    env: { ...process.env, DATABASE_URL: e2eAppUrl, BETTER_AUTH_URL: baseURL, OWNER_PASSWORD: OWNER.password },
    stdio: "inherit",
  });
}
