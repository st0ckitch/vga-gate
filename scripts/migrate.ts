/**
 * Applies migrations as the schema owner, then (re)applies the grants for the runtime role.
 * The runtime role gets normal access to every table except action_log, where it can only insert and read.
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

export async function runMigrations(migrateUrl: string, appUrl: string) {
  const appUser = decodeURIComponent(new URL(appUrl).username);
  const ident = '"' + appUser.replace(/"/g, '""') + '"';
  const client = new pg.Client({ connectionString: migrateUrl });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    await client.query(`grant usage on schema public to ${ident}`);
    await client.query(`grant select, insert, update, delete on all tables in schema public to ${ident}`);
    await client.query(`grant usage, select on all sequences in schema public to ${ident}`);
    await client.query(`revoke update, delete, truncate, references, trigger on action_log from ${ident}`);
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  runMigrations(process.env.DATABASE_MIGRATE_URL!, process.env.DATABASE_URL!)
    .then(() => console.log("migrations applied"))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
