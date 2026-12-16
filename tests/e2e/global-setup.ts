import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { runMigrations } from "../../scripts/migrate";
import { baseURL, e2eAppUrl, e2eMigrateUrl } from "../../playwright.config";
import { OWNER } from "./helpers";

export default async function globalSetup() {
  rmSync(join(process.cwd(), "var", "e2e-secrets.json"), { force: true });
  rmSync(join(process.cwd(), "var", "e2e-uploads"), { recursive: true, force: true });
  const c = new pg.Client({ connectionString: e2eMigrateUrl });
  await c.connect();
  await c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade; create schema public;");
  await c.end();
  await runMigrations(e2eMigrateUrl, e2eAppUrl);
  execFileSync("pnpm", ["-s", "owner:create", OWNER.email, OWNER.name], {
    env: { ...process.env, DATABASE_URL: e2eAppUrl, BETTER_AUTH_URL: baseURL, OWNER_PASSWORD: OWNER.password },
    stdio: "inherit",
  });
}
