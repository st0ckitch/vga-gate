import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D } from "@/lib/money";
import { db } from "../db/client";
import { damageCall, damageReport } from "../db/schema";
import { type Actor, policy } from "../policy";
import { checkFile } from "../storage";
import { uuid } from "./common";
import { today } from "./cost-tables";
import { storeUpload } from "./documents";
import { getSettings } from "./settings";

export const MAX_PHOTOS = 10;
/** the API accepts images up to 5 MB each */
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MODEL = "claude-sonnet-5-5";

/** USD per million tokens, used only to keep the daily cap. An unknown model is counted at the highest price. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40 },
};
const HIGHEST = { input: 10, output: 50 };

/** The answer must have exactly this shape: the API is asked for it, and it is checked again here. */
export const damageSchema = z.object({
  parts: z.array(
    z.object({
      part: z.string(),
      severity: z.enum(["minor", "moderate", "severe"]),
      action: z.enum(["repair", "replace"]),
      costLowUsd: z.number(),
      costHighUsd: z.number(),
    }),
  ),
  totalLowUsd: z.number(),
  totalHighUsd: z.number(),
  confidence: z.enum(["low", "medium", "high"]),
  /** what the photos do not show */
  cannotSee: z.array(z.string()),
  summary: z.string(),
});
export type DamageResult = z.infer<typeof damageSchema>;

const SYSTEM = `You look at photos of a damaged car that a buyer is considering at a salvage auction, and give a rough repair estimate.
List only damage that is visible in the photos. For each damaged part give the severity, whether it is usually repaired or replaced, and a cost range in US dollars for parts and labour at an independent body shop.
Be explicit about what the photos cannot show: frame and structural damage, airbags, mechanical and electrical faults, flood damage, the underside, and anything out of frame.
Set confidence to "low" when the photos are few, dark, partial or show only one side. Never state that the car is safe, repairable or roadworthy: this is a rough estimate, not an inspection.
Totals must equal the sum of the part ranges.`;

export type ModelCall = (args: { model: string; photos: { mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string }[]; note: string | null }) => Promise<{ result: unknown; inputTokens: number; outputTokens: number }>;

/** The one place that talks to the Anthropic API. Tests replace it. */
const callAnthropic: ModelCall = async ({ model, photos, note }) => {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const response = await client.messages.parse({
    model,
    max_tokens: 8000,
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          ...photos.map((p) => ({ type: "image" as const, source: { type: "base64" as const, media_type: p.mediaType, data: p.base64 } })),
          { type: "text" as const, text: `These are ${photos.length} photo(s) of one car.${note ? ` The uploader adds: ${note.slice(0, 500)}` : ""} Give the rough damage estimate.` },
        ],
      },
    ],
    output_config: { format: zodOutputFormat(damageSchema) },
  });
  // a safety refusal is a normal answer without content: do not read it as an estimate
  if (response.stop_reason === "refusal") throw new AppError("damageRefused");
  if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new AppError("damageFailed");
  return { result: response.parsed_output, inputTokens: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0), outputTokens: response.usage.output_tokens };
};

let modelCall: ModelCall = callAnthropic;
/** for tests */
export function setModelCallForTests(fn: ModelCall | null) {
  modelCall = fn ?? callAnthropic;
}

export const damageModel = () => process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

/** Hidden when no key is set, when the owner switched it off, or when the cap is 0. */
export async function damageAvailable(): Promise<boolean> {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  const s = await getSettings();
  return s.featureDamageEstimate && s.damageDailyCapUsd > 0;
}

export async function spentToday(): Promise<string> {
  const [r] = await db.select({ total: sql<string>`coalesce(sum(${damageCall.costUsd}), 0)::text` }).from(damageCall).where(eq(damageCall.day, today()));
  return r!.total;
}

/** Set aside for a call before it is made. The real cost replaces it afterwards; a failed call keeps it, since its real cost is unknown. */
export const RESERVE_USD = "0.25";

/**
 * Takes a place under the daily cap. One transaction at a time (advisory lock), so calls sent at the same
 * moment are counted one after another and cannot pass the cap together.
 */
async function reserveCall(actor: Actor): Promise<string> {
  const s = await getSettings();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('damage-cap'))`);
    const day = today();
    const [all] = await tx.select({ total: sql<string>`coalesce(sum(${damageCall.costUsd}), 0)::text` }).from(damageCall).where(eq(damageCall.day, day));
    if (D(all!.total).gte(s.damageDailyCapUsd)) throw new AppError("damageCapReached");
    const [mine] = await tx.select({ n: sql<number>`count(*)::int` }).from(damageCall).where(and(eq(damageCall.userId, actor.userId), eq(damageCall.day, day)));
    if (mine!.n >= s.damagePerUserDaily) throw new AppError("damageUserLimit", { max: s.damagePerUserDaily });
    const [row] = await tx.insert(damageCall).values({ userId: actor.userId, day, costUsd: RESERVE_USD }).returning({ id: damageCall.id });
    return row!.id;
  });
}

/**
 * Up to 10 photos the user uploads themselves. The result is a rough estimate, never an inspection,
 * and nothing else in the app reads it: it cannot change a limit or an approval.
 */
export async function estimateDamage(actor: Actor, files: File[], note: string | null, lotId: string | null): Promise<{ id: string; cached: boolean }> {
  if (!policy.seeLots(actor)) throw new ForbiddenError();
  if (!(await damageAvailable())) throw new NotFoundError();
  if (files.length === 0) throw new AppError("damageNoPhotos");
  if (files.length > MAX_PHOTOS) throw new AppError("tooManyFiles", { max: MAX_PHOTOS });
  if (lotId && !uuid.safeParse(lotId).success) lotId = null;

  const photos: { bytes: Buffer; sha: string; mediaType: "image/jpeg" | "image/png" | "image/webp"; file: File }[] = [];
  for (const f of files) {
    const bytes = Buffer.from(await f.arrayBuffer());
    if (bytes.length > MAX_PHOTO_BYTES) throw new AppError("photoTooBig");
    const { contentType } = checkFile(bytes, "image");
    photos.push({ bytes, sha: createHash("sha256").update(bytes).digest("hex"), mediaType: contentType as "image/jpeg", file: f });
  }
  // the same set of photos, in any order, is one estimate
  const photosHash = createHash("sha256").update([...new Set(photos.map((p) => p.sha))].sort().join(":")).digest("hex");
  const [hit] = await db.select({ id: damageReport.id }).from(damageReport).where(eq(damageReport.photosHash, photosHash));
  if (hit) return { id: hit.id, cached: true };

  const callId = await reserveCall(actor);
  const failed = () => db.update(damageCall).set({ status: "failed" }).where(eq(damageCall.id, callId));

  const model = damageModel();
  let answer: Awaited<ReturnType<ModelCall>>;
  try {
    answer = await modelCall({ model, photos: photos.map((p) => ({ mediaType: p.mediaType, base64: p.bytes.toString("base64") })), note });
  } catch (e) {
    await failed();
    if (e instanceof AppError) throw e;
    // typed SDK errors, most specific first
    if (e instanceof Anthropic.RateLimitError) throw new AppError("damageBusy");
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AppError("damageNotConfigured");
    if (e instanceof Anthropic.APIError) {
      console.error("damage estimate:", e.status, e.message);
      throw new AppError("damageFailed");
    }
    console.error("damage estimate:", e instanceof Error ? e.message : "failed");
    throw new AppError("damageFailed");
  }
  const parsed = damageSchema.safeParse(answer.result);
  if (!parsed.success) {
    await failed();
    throw new AppError("damageFailed");
  }
  const price = PRICES[model] ?? HIGHEST;
  const costUsd = D(answer.inputTokens).times(price.input).plus(D(answer.outputTokens).times(price.output)).div(1_000_000).toFixed(6);

  return db.transaction(async (tx) => {
    await tx.update(damageCall).set({ status: "done", costUsd }).where(eq(damageCall.id, callId));
    const [row] = await tx
      .insert(damageReport)
      .values({ userId: actor.userId, lotId, photosHash, photoCount: photos.length, model, result: parsed.data, inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, costUsd, day: today() })
      .onConflictDoNothing()
      .returning({ id: damageReport.id });
    if (!row) {
      const [again] = await tx.select({ id: damageReport.id }).from(damageReport).where(eq(damageReport.photosHash, photosHash));
      return { id: again!.id, cached: true };
    }
    for (const p of photos) await storeUpload(tx, actor, { type: "damage_photo", id: row.id }, p.file, "image");
    return { id: row.id, cached: false };
  });
}

/** A person sees their own estimates. Staff see all of them. */
export async function getDamageReport(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [r] = await db.select().from(damageReport).where(eq(damageReport.id, id));
  if (!r || (r.userId !== actor.userId && !policy.seeLotStaffFields(actor))) throw new NotFoundError();
  return { id: r.id, lotId: r.lotId, photoCount: r.photoCount, createdAt: r.createdAt, result: damageSchema.parse(r.result) };
}

export async function listDamageReports(actor: Actor) {
  return db
    .select({ id: damageReport.id, photoCount: damageReport.photoCount, createdAt: damageReport.createdAt, result: damageReport.result })
    .from(damageReport)
    .where(eq(damageReport.userId, actor.userId))
    .orderBy(desc(damageReport.createdAt))
    .limit(30);
}
