/**
 * Phase 2 "Done when": a made-up file with 400,000 rows imports without running out of memory,
 * the time is reported, the same file is refused, and search answers within 1 second.
 *
 *   pnpm bench:import            (uses the auction_test database, which it empties first)
 *
 * Run it with a small heap to prove memory does not grow with the file:
 *   NODE_OPTIONS=--max-old-space-size=256 pnpm bench:import
 */
import "dotenv/config";
import { createReadStream, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";

const ROWS = Number(process.argv[2] ?? 400_000);
const BAD_EVERY = 1000;

async function main() {
  const swap = (url: string) => {
    const u = new URL(url);
    u.pathname = "/auction_test";
    return u.toString();
  };
  process.env.DATABASE_URL = swap(process.env.DATABASE_URL!);
  process.env.DATABASE_MIGRATE_URL = swap(process.env.DATABASE_MIGRATE_URL!);
  process.env.UPLOAD_DIR = join(process.cwd(), "var", "bench-uploads");
  mkdirSync(process.env.UPLOAD_DIR, { recursive: true });

  const pg = (await import("pg")).default;
  const { runMigrations } = await import("./migrate");
  const c = new pg.Client({ connectionString: process.env.DATABASE_MIGRATE_URL });
  await c.connect();
  await c.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade; create schema public;");
  await c.end();
  await runMigrations(process.env.DATABASE_MIGRATE_URL!, process.env.DATABASE_URL!);

  const { writeSample } = await import("./make-sample");
  const { db, pool } = await import("../src/server/db/client");
  const { roleAssignment, user } = await import("../src/server/db/schema");
  const { loadActor } = await import("../src/server/auth/session");
  const { queueImport, receiveUpload, runImport } = await import("../src/server/services/imports");
  const { searchLots } = await import("../src/server/services/lots");

  const [u] = await db.insert(user).values({ email: "bench@example.test", name: "Bench", twoFactorEnabled: true }).returning();
  await db.insert(roleAssignment).values({ userId: u!.id, role: "owner", officeId: null });
  const actor = (await loadActor(u!.id))!;

  const path = join(process.env.UPLOAD_DIR, "bench.csv");
  await writeSample(path, ROWS, { seed: 3, badEvery: BAD_EVERY });
  const mb = (n: number) => (n / 1024 / 1024).toFixed(0) + " MB";
  console.log(`file: ${ROWS.toLocaleString("en")} rows, ${mb(statSync(path).size)}, 1 bad row in every ${BAD_EVERY}`);

  let peak = 0;
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
  const t0 = Date.now();
  const { id } = await receiveUpload(actor, "bench.csv", Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>);
  const tUpload = Date.now() - t0;
  await queueImport(actor, id);
  const r = await runImport(id);
  clearInterval(timer);
  console.log(`upload and hash: ${(tUpload / 1000).toFixed(1)} s`);
  console.log(`import: ${(r.durationMs / 1000).toFixed(1)} s  (${Math.round(r.rowsTotal / (r.durationMs / 1000)).toLocaleString("en")} rows per second)`);
  console.log(`rows ${r.rowsTotal}, imported ${r.lotsNew + r.lotsUpdated}, bad ${r.rowsBad}, snapshots ${r.snapshots}`);
  console.log(`peak memory of the process: ${mb(peak)}  (heap limit ${mb((await import("node:v8")).getHeapStatistics().heap_size_limit)})`);

  let refused = false;
  try {
    await receiveUpload(actor, "bench-again.csv", Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>);
  } catch (e) {
    refused = (e as { code?: string }).code === "sameFile";
  }
  console.log(`same file a second time: ${refused ? "refused" : "NOT REFUSED"}`);

  await pool.query("analyze lot");
  const searches: [string, Parameters<typeof searchLots>[1]][] = [
    ["no filter (first page)", {}],
    ["make", { make: "TOYOTA" }],
    ["make + model + years", { make: "FORD", model: "MUSTANG", yearFrom: 2018, yearTo: 2022 }],
    ["state + damage + keys", { state: "TX", damage: "hail", keys: "yes" }],
    ["sale dates + price", { saleFrom: "2027-01-10", saleTo: "2027-01-12", priceFrom: 500, priceTo: 900 }],
    ["rare combination", { make: "TESLA", state: "CO", fuel: "ELECTRIC", titleType: "clean", odoTo: 20000 }],
    ["lot number", { q: "40123456" }],
    ["nothing matches", { make: "NOSUCHMAKE" }],
    ["delisted too", { listed: "all", yard: "seattle", runAndDrive: "verified" }],
  ];
  let worst = 0;
  for (const [name, f] of searches) {
    const s = Date.now();
    const res = await searchLots(actor, f);
    const ms = Date.now() - s;
    worst = Math.max(worst, ms);
    console.log(`search ${name.padEnd(26)} ${String(ms).padStart(5)} ms  ${res.rows.length} rows`);
  }
  console.log(`slowest search: ${worst} ms  ${worst < 1000 ? "(within 1 second)" : "(TOO SLOW)"}`);
  await pool.end();
  if (!refused || worst >= 1000 || r.rowsBad < ROWS / BAD_EVERY - 1) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
