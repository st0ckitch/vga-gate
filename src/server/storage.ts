import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AppError } from "@/lib/errors";

/**
 * Private file storage. Two adapters with the same behaviour:
 *   s3     when S3_BUCKET is set (Railway bucket or any S3-compatible store)
 *   local  a folder on disk, for local work and tests
 * Files are never public. A download link works for 10 minutes.
 */
export const LINK_SECONDS = 600;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** What may be uploaded, recognised by the first bytes of the file and not by its name. */
const TYPES: { type: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { type: "application/pdf", ext: "pdf", test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { type: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

export function checkFile(bytes: Buffer, allow: "any" | "image" = "any"): { contentType: string; ext: string } {
  if (bytes.length === 0) throw new AppError("fileEmpty");
  if (bytes.length > MAX_FILE_BYTES) throw new AppError("fileTooBig");
  const kind = TYPES.find((t) => t.test(bytes));
  if (!kind || (allow === "image" && !kind.type.startsWith("image/"))) throw new AppError("fileType");
  return { contentType: kind.type, ext: kind.ext };
}

const s3 = () => {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) return null;
  const client = new S3Client({
    region: process.env.S3_REGION ?? "auto",
    endpoint: process.env.S3_ENDPOINT || undefined,
    // path style suits most self-hosted stores; S3_PATH_STYLE=0 for stores that put the bucket in the host name (Railway buckets)
    forcePathStyle: !!process.env.S3_ENDPOINT && process.env.S3_PATH_STYLE !== "0",
    credentials: process.env.S3_ACCESS_KEY_ID ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "" } : undefined,
  });
  return { client, bucket };
};
const localDir = () => join(process.env.UPLOAD_DIR ?? join(process.cwd(), "var", "uploads"), "files");

export async function putFile(bytes: Buffer, contentType: string, ext: string): Promise<{ storageKey: string; sha256: string }> {
  const storageKey = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const remote = s3();
  if (remote) await remote.client.send(new PutObjectCommand({ Bucket: remote.bucket, Key: storageKey, Body: bytes, ContentType: contentType }));
  else {
    const path = join(localDir(), storageKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  return { storageKey, sha256 };
}

export async function readFileBytes(storageKey: string): Promise<Buffer> {
  if (!/^[\w./-]+$/.test(storageKey) || storageKey.includes("..")) throw new Error("bad storage key");
  const remote = s3();
  if (!remote) return readFile(join(localDir(), storageKey));
  const res = await remote.client.send(new GetObjectCommand({ Bucket: remote.bucket, Key: storageKey }));
  return Buffer.from(await res.Body!.transformToByteArray());
}

function signingKey(): string {
  const k = process.env.BETTER_AUTH_SECRET;
  if (!k || k.length < 16) throw new Error("BETTER_AUTH_SECRET is not set");
  return "files:" + k;
}
const sign = (id: string, exp: number) => createHmac("sha256", signingKey()).update(`${id}.${exp}`).digest("base64url");

/** A link to /api/files/<id> that stops working after 10 minutes. */
export function signedPath(documentId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + LINK_SECONDS;
  return `/api/files/${documentId}?exp=${exp}&sig=${sign(documentId, exp)}`;
}

export function verifySignedPath(documentId: string, exp: string | null, sig: string | null, now = Date.now()): boolean {
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) * 1000 < now) return false;
  const expected = Buffer.from(sign(documentId, Number(exp)));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** With S3 the browser is sent to a presigned address that also expires after 10 minutes. */
export async function remoteDownloadUrl(storageKey: string, fileName: string): Promise<string | null> {
  const remote = s3();
  if (!remote) return null;
  return getSignedUrl(remote.client, new GetObjectCommand({ Bucket: remote.bucket, Key: storageKey, ResponseContentDisposition: `attachment; filename="${fileName.replace(/[^\w.\- ]/g, "_")}"` }), { expiresIn: LINK_SECONDS });
}
