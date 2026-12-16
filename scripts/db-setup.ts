/**
 * Local helper: creates the two database roles and the database.
 * On Railway the same statements are run once by hand (see PLAN.md).
 */
import "dotenv/config";
import pg from "pg";

function parts(url: string) {
  const u = new URL(url);
  return { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1) };
}

async function main() {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const app = parts(process.env.DATABASE_URL!);
  const mig = parts(process.env.DATABASE_MIGRATE_URL!);
  if (!adminUrl) throw new Error("DATABASE_ADMIN_URL is not set");
  const ident = (s: string) => '"' + s.replace(/"/g, '""') + '"';
  const lit = (s: string) => "'" + s.replace(/'/g, "''") + "'";

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  for (const r of [mig, app]) {
    const exists = await admin.query("select 1 from pg_roles where rolname = $1", [r.user]);
    if (exists.rowCount === 0) await admin.query(`create role ${ident(r.user)} login password ${lit(r.password)}`);
    else await admin.query(`alter role ${ident(r.user)} login password ${lit(r.password)}`);
  }
  const dbs = process.argv.slice(2).length ? process.argv.slice(2) : [mig.database];
  for (const db of dbs) {
    const exists = await admin.query("select 1 from pg_database where datname = $1", [db]);
    if (exists.rowCount === 0) await admin.query(`create database ${ident(db)} owner ${ident(mig.user)}`);
    await admin.query(`grant connect on database ${ident(db)} to ${ident(app.user)}`);
    console.log(`database ${db} ready`);
  }
  await admin.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
