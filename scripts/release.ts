/**
 * Release step on the server, run before each deploy: pnpm release
 *   1. if DATABASE_ADMIN_URL is set: makes sure the two database roles and the database exist
 *   2. runs the migrations
 *   3. if OWNER_EMAIL and OWNER_PASSWORD are set and that address has no account yet: creates an owner with it
 *   4. if SEED_DEMO_PASSWORD is set: loads made-up demo data once (never set this on a system with real data)
 * Every step is safe to repeat.
 */
import { execFileSync } from "node:child_process";

const run = (script: string, ...args: string[]) => execFileSync("pnpm", ["-s", "tsx", script, ...args], { stdio: "inherit" });

if (process.env.DATABASE_ADMIN_URL) run("scripts/db-setup.ts");
run("scripts/migrate.ts");
if (process.env.OWNER_EMAIL) run("scripts/create-owner.ts", "--if-none");
if (process.env.SEED_DEMO_PASSWORD) {
  try {
    run("scripts/seed-demo.ts");
  } catch {
    console.error("demo data: FAILED, the release goes on without it");
  }
}
