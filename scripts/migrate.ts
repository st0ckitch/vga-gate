/**
 * Applies migrations as the schema owner, then (re)applies the grants for the runtime role.
 * The runtime role gets normal access to every table except action_log, where it can only insert and read.
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { PgBoss } from "pg-boss";
import { BOSS_SCHEMA, QUEUES } from "../src/server/jobs/queues";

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

    // job queue: the schema owner creates the schema and the queues, the runtime user only uses them
    const boss = new PgBoss({ connectionString: migrateUrl, schema: BOSS_SCHEMA, supervise: false, schedule: false });
    boss.on("error", () => {});
    await boss.start();
    for (const q of Object.values(QUEUES)) await boss.createQueue(q);
    await boss.stop({ graceful: false });
    await client.query(`grant usage on schema ${BOSS_SCHEMA} to ${ident}`);
    await client.query(`grant select, insert, update, delete on all tables in schema ${BOSS_SCHEMA} to ${ident}`);
    await client.query(`grant usage, select on all sequences in schema ${BOSS_SCHEMA} to ${ident}`);
    await client.query(`grant execute on all functions in schema ${BOSS_SCHEMA} to ${ident}`);

    // starting customs values of TASK.md 7.3, loaded once and marked unconfirmed
    const { rows } = await client.query("select 1 from customs_profile where country = 'GE' limit 1");
    if (rows.length === 0) {
      const { GEORGIA_STARTING_DATE, GEORGIA_STARTING_RULES } = await import("../src/server/costs/customs");
      const p = await client.query("insert into customs_profile (country, name, currency, starts_on) values ('GE', 'Georgia', 'GEL', $1) returning id", [GEORGIA_STARTING_DATE]);
      for (const [i, rule] of GEORGIA_STARTING_RULES.entries()) {
        await client.query("insert into customs_rule (profile_id, position, rule) values ($1, $2, $3)", [p.rows[0].id, i, JSON.stringify(rule)]);
      }
    }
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
