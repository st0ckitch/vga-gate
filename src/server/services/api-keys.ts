import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sha256Hex } from "@/lib/crypto";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { loadActor } from "../auth/session";
import { db } from "../db/client";
import { API_SCOPES, type ApiScope, apiKey, apiRate, user } from "../db/schema";
import { type Actor, policy } from "../policy";
import { parse, uuid } from "./common";

export const RATE_PER_MINUTE = 120;
const PREFIX = "ad_";

const input = z.object({ name: z.string().trim().min(1).max(80), scopes: z.array(z.enum(API_SCOPES)).min(1), actsAs: uuid });

/**
 * A key acts as one user and is further narrowed by scopes: it can never see or do more than that user.
 * The key itself is shown once. Only its SHA-256 is stored.
 */
export async function createApiKey(actor: Actor, raw: unknown): Promise<{ id: string; key: string }> {
  if (!policy.manageSettings(actor)) throw new ForbiddenError();
  const v = parse(input, raw);
  const [u] = await db.select({ id: user.id, status: user.status }).from(user).where(eq(user.id, v.actsAs));
  if (!u || u.status !== "active") throw new NotFoundError();
  const key = PREFIX + randomBytes(30).toString("base64url");
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(apiKey).values({ name: v.name, prefix: key.slice(0, 9), keyHash: sha256Hex(key), scopes: [...new Set(v.scopes)], actsAs: v.actsAs, createdBy: actor.userId }).returning({ id: apiKey.id });
    await logAction(tx, actor, { action: "api_key.created", entityType: "api_key", entityId: row!.id, newValues: { name: v.name, scopes: v.scopes, actsAs: v.actsAs } });
    return { id: row!.id, key };
  });
}

export async function listApiKeys(actor: Actor) {
  if (!policy.manageSettings(actor)) throw new ForbiddenError();
  return db
    .select({ id: apiKey.id, name: apiKey.name, prefix: apiKey.prefix, scopes: apiKey.scopes, actsAsName: user.name, createdAt: apiKey.createdAt, lastUsedAt: apiKey.lastUsedAt, revokedAt: apiKey.revokedAt })
    .from(apiKey)
    .innerJoin(user, eq(user.id, apiKey.actsAs))
    .orderBy(asc(apiKey.createdAt));
}

export async function revokeApiKey(actor: Actor, id: string) {
  if (!policy.manageSettings(actor)) throw new ForbiddenError();
  const [row] = await db.update(apiKey).set({ revokedAt: new Date() }).where(and(eq(apiKey.id, parse(uuid, id)), isNull(apiKey.revokedAt))).returning({ id: apiKey.id });
  if (!row) throw new NotFoundError();
  await logAction(db, actor, { action: "api_key.revoked", entityType: "api_key", entityId: id });
}

export type ApiAuth = { ok: true; actor: Actor; scopes: ApiScope[]; keyId: string } | { ok: false; status: 401 | 429; retryAfter?: number };

/** Looks the key up by its hash, counts the request against the per-minute limit, and loads the user it acts as. */
export async function authenticateApiKey(header: string | null, now = new Date()): Promise<ApiAuth> {
  const m = /^Bearer\s+(ad_[A-Za-z0-9_-]{20,80})$/.exec(header ?? "");
  if (!m) return { ok: false, status: 401 };
  const [k] = await db.select().from(apiKey).where(eq(apiKey.keyHash, sha256Hex(m[1]!)));
  if (!k || k.revokedAt) return { ok: false, status: 401 };
  const minute = new Date(Math.floor(now.getTime() / 60000) * 60000);
  const [rate] = await db
    .insert(apiRate)
    .values({ keyId: k.id, minute, count: 1 })
    .onConflictDoUpdate({ target: [apiRate.keyId, apiRate.minute], set: { count: sql`${apiRate.count} + 1` } })
    .returning({ count: apiRate.count });
  if (rate!.count > RATE_PER_MINUTE) return { ok: false, status: 429, retryAfter: 60 - now.getUTCSeconds() };
  const actor = await loadActor(k.actsAs); // null when the user was disabled
  if (!actor) return { ok: false, status: 401 };
  if (rate!.count === 1) {
    await db.update(apiKey).set({ lastUsedAt: now }).where(eq(apiKey.id, k.id));
    await db.delete(apiRate).where(sql`${apiRate.minute} < now() - interval '1 day'`);
  }
  return { ok: true, actor, scopes: k.scopes as ApiScope[], keyId: k.id };
}
