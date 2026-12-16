/**
 * Restores a backup into an EMPTY database: pnpm backup:restore <file.dump.enc> <postgres url of the schema owner>
 * Afterwards run `pnpm db:migrate` against that database: it applies any newer migrations and the grants.
 */
import "dotenv/config";
import pg from "pg";

async function main() {
  const [file, url] = process.argv.slice(2);
  if (!file || !url) throw new Error("Usage: pnpm backup:restore <file.dump.enc> <postgres url>");
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const { rows } = await c.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'");
  await c.end();
  if (rows[0].n > 0) throw new Error("The target database is not empty. A restore never overwrites data: use a new, empty database.");
  const { restoreBackup } = await import("../src/server/backup");
  await restoreBackup(file, url);
  console.log("restored. Now run: DATABASE_MIGRATE_URL=<that url> DATABASE_URL=<app url> pnpm db:migrate");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
