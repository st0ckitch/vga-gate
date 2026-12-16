/**
 * Phase 7 "Done when": a backup has been restored into an empty system.
 *   pnpm backup:test [source database, default auction_e2e]
 * Backs up the source, restores it into a brand-new empty database, applies migrations and grants,
 * and then compares every table row for row. Also checks that a wrong key and a damaged file are refused.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const source = process.argv[2] ?? "auction_e2e";
const target = `auction_restore_${Date.now()}`;
const swap = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = "/" + db;
  return u.toString();
};

async function fingerprint(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const tables = (await c.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")).rows.map((r) => r.table_name as string);
  const out: Record<string, string> = {};
  for (const t of tables) {
    if (["import_staging", "rate_limit", "api_rate"].includes(t)) continue; // scratch data, left out of backups on purpose
    const r = await c.query(`select count(*)::int as n, coalesce(md5(string_agg(md5(x::text), '' order by md5(x::text))), '') as h from "${t}" x`);
    out[t] = `${r.rows[0].n}:${r.rows[0].h}`;
  }
  await c.end();
  return out;
}

async function main() {
  process.env.BACKUP_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
  const migrateUrl = process.env.DATABASE_MIGRATE_URL!;
  const appUrl = process.env.DATABASE_URL!;
  const { createBackup, restoreBackup } = await import("../src/server/backup");
  const { runMigrations } = await import("./migrate");
  const dir = join(process.cwd(), "var", "backup-test");
  mkdirSync(dir, { recursive: true });

  const before = await fingerprint(swap(migrateUrl, source));
  const rows = Object.values(before).reduce((s, v) => s + Number(v.split(":")[0]), 0);
  console.log(`source ${source}: ${Object.keys(before).length} tables, ${rows} rows`);

  const t0 = Date.now();
  const { path, bytes } = await createBackup(dir, swap(migrateUrl, source));
  console.log(`backup: ${bytes} bytes in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const raw = readFileSync(path);
  if (raw.includes(Buffer.from("PGDMP")) || raw.includes(Buffer.from("owner@example.test"))) throw new Error("the backup file is not encrypted");
  console.log("backup file is encrypted: no dump header and no data readable in it");

  const admin = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await admin.connect();
  const owner = decodeURIComponent(new URL(migrateUrl).username);
  const make = async (name: string) => {
    await admin.query(`create database "${name}" owner "${owner}"`);
    await admin.query(`grant connect on database "${name}" to "${decodeURIComponent(new URL(appUrl).username)}"`);
  };

  // a wrong key and a damaged file must be refused before anything is restored
  await make(target + "_bad");
  const goodKey = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const wrongKey = await restoreBackup(path, swap(migrateUrl, target + "_bad")).then(() => "RESTORED", (e) => e.message);
  process.env.BACKUP_ENCRYPTION_KEY = goodKey;
  const damaged = path + ".damaged";
  const copy = Buffer.from(raw);
  copy[Math.floor(copy.length / 2)]! ^= 0xff;
  writeFileSync(damaged, copy);
  const badFile = await restoreBackup(damaged, swap(migrateUrl, target + "_bad")).then(() => "RESTORED", (e) => e.message);
  const leftovers = await fingerprint(swap(migrateUrl, target + "_bad"));
  console.log(`wrong key: ${wrongKey}`);
  console.log(`damaged file: ${badFile}`);
  if (wrongKey === "RESTORED" || badFile === "RESTORED" || Object.keys(leftovers).length) throw new Error("a bad backup was not refused cleanly");
  await admin.query(`drop database "${target}_bad"`);

  // the real restore, into an empty system
  await make(target);
  const t1 = Date.now();
  await restoreBackup(path, swap(migrateUrl, target));
  await runMigrations(swap(migrateUrl, target), swap(appUrl, target));
  console.log(`restored into empty database ${target} and migrated in ${((Date.now() - t1) / 1000).toFixed(1)} s`);

  const after = await fingerprint(swap(migrateUrl, target));
  const different = Object.keys(before).filter((t) => before[t] !== after[t]);
  const missing = Object.keys(before).filter((t) => !(t in after));
  console.log(`compared ${Object.keys(before).length} tables row for row: ${different.length} differ, ${missing.length} missing`);

  // the restored system behaves like the original: the runtime user can work, and the action log is still append-only
  const app = new pg.Client({ connectionString: swap(appUrl, target) });
  await app.connect();
  const users = (await app.query('select count(*)::int as n from "user"')).rows[0].n;
  const canAppend = await app.query("insert into action_log (action, entity_type) values ('restore.test', 'test') returning id").then(() => true, () => false);
  const cannotEdit = await app.query("update action_log set action = 'x'").then(() => false, () => true);
  await app.end();
  const mig = new pg.Client({ connectionString: swap(migrateUrl, target) });
  await mig.connect();
  const triggerHolds = await mig.query("delete from action_log").then(() => false, (e) => /append-only/.test(e.message));
  const liveIndex = (await mig.query("select 1 from pg_indexes where indexname = 'bid_request_one_live_per_lot'")).rowCount === 1;
  await mig.end();
  console.log(`restored system: ${users} users readable by the app user, action log insert ${canAppend ? "works" : "FAILS"}, edit ${cannotEdit ? "refused" : "ALLOWED"}, delete by the owner ${triggerHolds ? "refused by the trigger" : "ALLOWED"}, one-live-bid index ${liveIndex ? "present" : "MISSING"}`);

  await admin.query(`drop database "${target}"`);
  await admin.end();
  const ok = different.length === 0 && missing.length === 0 && users > 0 && canAppend && cannotEdit && triggerHolds && liveIndex;
  console.log(ok ? "RESULT: restore verified" : `RESULT: FAILED ${JSON.stringify({ different, missing })}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
