import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

/**
 * Daily encrypted backups.
 *
 * File format: "ADBK1" + 12-byte IV + AES-256-GCM ciphertext of a pg_dump (custom format) + 16-byte tag.
 * The key is BACKUP_ENCRYPTION_KEY (32 bytes, base64). It is NOT the key that encrypts buyer numbers:
 * to read buyer numbers after a restore you also need DATA_ENCRYPTION_KEY. Keep both outside the database.
 */
const MAGIC = Buffer.from("ADBK1");
const TAG = 16;

function key(): Buffer {
  const k = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY ?? "", "base64");
  if (k.length !== 32) throw new Error("BACKUP_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return k;
}

const pgEnv = (url: string) => {
  const u = new URL(url);
  // the password goes through the environment, never on the command line where other processes could read it
  return { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) };
};

function run(cmd: string, args: string[], env: Record<string, string>, io: { stdout?: NodeJS.WritableStream }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: { ...env, PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += String(d).slice(0, 2000)));
    if (io.stdout) child.stdout.pipe(io.stdout);
    else child.stdout.resume();
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}: ${err.trim().split("\n").slice(-3).join(" | ")}`))));
  });
}

/** Scratch data that a restore does not need: job queue rows, import staging, rate counters. */
const EXCLUDE = ["--exclude-schema=pgboss", "--exclude-table-data=import_staging", "--exclude-table-data=rate_limit", "--exclude-table-data=api_rate"];

/** Prefers BACKUP_DATABASE_URL (a read-only role), so the worker does not need the schema owner's password. */
export const backupSourceUrl = () => process.env.BACKUP_DATABASE_URL || process.env.DATABASE_MIGRATE_URL || "";

export async function createBackup(dir: string, dbUrl = backupSourceUrl()): Promise<{ path: string; bytes: number }> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `auction-desk-${new Date().toISOString().replace(/[:.]/g, "-")}.dump.enc`);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const out = createWriteStream(path, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, iv]));
  const dump = run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", ...EXCLUDE], pgEnv(dbUrl), { stdout: cipher });
  const written = pipeline(cipher, out, { end: false });
  try {
    await Promise.all([dump, written]);
    await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), (e?: Error | null) => (e ? reject(e) : resolve())));
  } catch (e) {
    out.destroy();
    await rm(path, { force: true });
    throw e;
  }
  return { path, bytes: (await stat(path)).size };
}

/** Decrypts and checks the file, then restores it into a database that must be empty. */
export async function restoreBackup(path: string, dbUrl: string): Promise<void> {
  const size = (await stat(path)).size;
  const fh = await open(path, "r");
  const head = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(TAG);
  await fh.read(head, 0, head.length, 0);
  await fh.read(tag, 0, TAG, size - TAG);
  await fh.close();
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This is not an Auction Desk backup file");
  const decipher = createDecipheriv("aes-256-gcm", key(), head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  // first pass: decrypt to a temporary file, so that a wrong key or a damaged file is noticed BEFORE anything is restored
  const plain = path + ".plain";
  try {
    await pipeline(createReadStream(path, { start: head.length, end: size - TAG - 1 }), decipher, createWriteStream(plain, { mode: 0o600 }));
  } catch {
    await rm(plain, { force: true });
    throw new Error("The backup could not be decrypted: wrong key, or the file is damaged");
  }
  try {
    await run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", "--dbname", new URL(dbUrl).pathname.slice(1), plain], pgEnv(dbUrl), {});
  } finally {
    await rm(plain, { force: true });
  }
}

/** Copies the encrypted file to the private bucket when one is configured. */
export async function uploadBackup(path: string): Promise<string | null> {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) return null;
  const client = new S3Client({
    region: process.env.S3_REGION ?? "auto",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: !!process.env.S3_ENDPOINT,
    credentials: process.env.S3_ACCESS_KEY_ID ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "" } : undefined,
  });
  const keyName = `backups/${path.split("/").pop()}`;
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: keyName, Body: createReadStream(path), ContentLength: (await stat(path)).size }));
  return keyName;
}

/** Keeps the newest `keep` local files. */
export async function pruneBackups(dir: string, keep = 14): Promise<number> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".dump.enc")).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) await rm(join(dir, f), { force: true });
  return old.length;
}

/** The daily job. Does nothing, and says so, when no backup key is set. */
export async function dailyBackup(): Promise<string> {
  if (!process.env.BACKUP_ENCRYPTION_KEY) return "skipped: BACKUP_ENCRYPTION_KEY is not set";
  if (!backupSourceUrl()) return "skipped: BACKUP_DATABASE_URL is not set";
  const dir = process.env.BACKUP_DIR ?? join(process.cwd(), "var", "backups");
  const { path, bytes } = await createBackup(dir);
  const remote = await uploadBackup(path);
  await pruneBackups(dir);
  return `backup written: ${path.split("/").pop()} (${bytes} bytes)${remote ? `, copied to the bucket as ${remote}` : ""}`;
}

