import pg from "pg";
import { runMigrations } from "../scripts/migrate";
import { testAppUrl, testMigrateUrl } from "./env";

/** Empty database, all migrations, grants. Runs once before the test run. */
export default async function setup() {
  const c = new pg.Client({ connectionString: testMigrateUrl });
  await c.connect();
  await c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade; create schema public;");
  await c.end();
  await runMigrations(testMigrateUrl, testAppUrl);
}
