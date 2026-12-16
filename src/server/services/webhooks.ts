import { and, asc, desc, eq, lte } from "drizzle-orm";
import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { z } from "zod";
import { isAuctionHost } from "@/lib/auction-links";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db, type DbOrTx } from "../db/client";
import { webhook, webhookDelivery, WEBHOOK_EVENTS, type WebhookEvent } from "../db/schema";
import { type Actor, policy } from "../policy";
import { parse, uuid } from "./common";
import { getSettings } from "./settings";

/** Waiting time before each retry. After the last one the delivery is marked failed. */
export const RETRY_MINUTES = [1, 5, 30, 120, 720];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;

/** Addresses a webhook must never reach: this machine, private networks, link-local and metadata services. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    const c = Number(ip.split(".")[2]);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (isIP(ip) !== 6) return true; // not an address at all
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return v.slice(7).includes(".") ? isPrivateAddress(v.slice(7)) : true;
  // loopback, unique local, link-local, old site-local, and the ranges that wrap an IPv4 address (NAT64, 6to4)
  return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89a-f]/.test(v) || v.startsWith("64:ff9b:") || v.startsWith("2002:");
}

export function checkWebhookUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError("webhookUrl");
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password) throw new AppError("webhookUrl");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) throw new AppError("webhookUrl");
  if (isIP(host) && isPrivateAddress(host)) throw new AppError("webhookUrl");
  // rule 1: nothing in this app sends a request to an auction site
  if (isAuctionHost(host)) throw new AppError("webhookUrl");
  return u;
}

const owner = (a: Actor) => {
  if (!policy.manageSettings(a)) throw new ForbiddenError();
};

const input = z.object({ url: z.string().max(500), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) });

/** Returns the signing secret once. Only its encrypted form is stored. */
export async function createWebhook(actor: Actor, raw: unknown): Promise<{ id: string; secret: string }> {
  owner(actor);
  const v = parse(input, raw);
  const url = checkWebhookUrl(v.url).toString();
  const secret = "whsec_" + randomBytes(24).toString("base64url");
  return db.transaction(async (tx) => {
    const [w] = await tx.insert(webhook).values({ url, events: [...new Set(v.events)], secretEnc: encryptSecret(secret), createdBy: actor.userId }).returning({ id: webhook.id });
    await logAction(tx, actor, { action: "webhook.created", entityType: "webhook", entityId: w!.id, newValues: { url, events: v.events } });
    return { id: w!.id, secret };
  });
}

export async function listWebhooks(actor: Actor) {
  owner(actor);
  const hooks = await db.select({ id: webhook.id, url: webhook.url, events: webhook.events, active: webhook.active, createdAt: webhook.createdAt }).from(webhook).orderBy(asc(webhook.createdAt));
  const recent = await db.select().from(webhookDelivery).orderBy(desc(webhookDelivery.createdAt)).limit(50);
  return { hooks, recent: recent.map((d) => ({ id: d.id, webhookId: d.webhookId, event: d.event, status: d.status, attempts: d.attempts, lastStatus: d.lastStatus, lastError: d.lastError, createdAt: d.createdAt })) };
}

export async function setWebhookActive(actor: Actor, id: string, active: boolean) {
  owner(actor);
  const [w] = await db.update(webhook).set({ active }).where(eq(webhook.id, parse(uuid, id))).returning({ id: webhook.id });
  if (!w) throw new NotFoundError();
  await logAction(db, actor, { action: active ? "webhook.enabled" : "webhook.disabled", entityType: "webhook", entityId: id });
}

/**
 * Queues an event for every active webhook that asked for it. Call inside the transaction of the change:
 * if the change rolls back, so does the event. Payloads carry ids and public amounts only, never cost, margin or buyer numbers.
 */
export async function emitWebhook(tx: DbOrTx, event: WebhookEvent, data: Record<string, string | number | null>) {
  if (!(await getSettings(tx)).featureWebhooks) return;
  const hooks = await tx.select({ id: webhook.id, events: webhook.events }).from(webhook).where(eq(webhook.active, true));
  const targets = hooks.filter((h) => h.events.includes(event));
  if (targets.length === 0) return;
  await tx.insert(webhookDelivery).values(targets.map((h) => ({ webhookId: h.id, event, payload: { event, data } })));
}

/** t=<unix seconds>,v1=<HMAC-SHA256 of "t.body" with the webhook's secret, hex> */
export function signature(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

async function post(url: string, body: string, sig: string, id: string): Promise<{ status: number | null; error: string | null }> {
  try {
    const u = checkWebhookUrl(url);
    // the name must not point at a private address either
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) return { status: null, error: "address not allowed" };
    // connect to the address that was just checked: the name is not resolved a second time
    const pinned = addresses[0]!;
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpsRequest(
        u,
        {
          method: "POST",
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "user-agent": "AuctionDesk-Webhook/1", "x-auctiondesk-signature": sig, "x-auctiondesk-delivery": id },
          lookup: (_name, options, cb) => (options.all ? (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [pinned]) : cb(null, pinned.address, pinned.family)),
          timeout: 10000,
        },
        (res) => {
          res.resume(); // the answer's body is not read or kept; a redirect is not followed
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("timeout", () => req.destroy(new Error("timed out")));
      req.on("error", reject);
      req.end(body);
    });
    return { status, error: status >= 200 && status < 300 ? null : `answered ${status}` };
  } catch (e) {
    return { status: null, error: e instanceof AppError ? "address not allowed" : e instanceof Error ? e.message.slice(0, 200) : "failed" };
  }
}

/** Sends everything that is due. A failure is retried after 1, 5, 30, 120 and 720 minutes, then marked failed. */
export async function deliverDueWebhooks(now = new Date(), sender: typeof post = post): Promise<{ delivered: number; failed: number; retried: number }> {
  const out = { delivered: 0, failed: 0, retried: 0 };
  if (!(await getSettings()).featureWebhooks) return out;
  const due = await db
    .select({ d: webhookDelivery, url: webhook.url, secretEnc: webhook.secretEnc, active: webhook.active })
    .from(webhookDelivery)
    .innerJoin(webhook, eq(webhook.id, webhookDelivery.webhookId))
    .where(and(eq(webhookDelivery.status, "pending"), lte(webhookDelivery.nextAttemptAt, now)))
    .orderBy(asc(webhookDelivery.nextAttemptAt))
    .limit(100);
  for (const { d, url, secretEnc, active } of due) {
    if (!active) continue;
    const body = JSON.stringify({ id: d.id, ...d.payload, createdAt: d.createdAt.toISOString() });
    const ts = Math.floor(now.getTime() / 1000);
    const r = await sender(url, body, signature(decryptSecret(secretEnc), ts, body), d.id);
    const attempts = d.attempts + 1;
    if (!r.error) {
      await db.update(webhookDelivery).set({ status: "delivered", attempts, lastStatus: r.status, lastError: null, deliveredAt: now }).where(eq(webhookDelivery.id, d.id));
      out.delivered++;
    } else if (attempts >= MAX_ATTEMPTS) {
      await db.update(webhookDelivery).set({ status: "failed", attempts, lastStatus: r.status, lastError: r.error }).where(eq(webhookDelivery.id, d.id));
      out.failed++;
    } else {
      const wait = RETRY_MINUTES[attempts - 1]! * 60000;
      await db.update(webhookDelivery).set({ attempts, lastStatus: r.status, lastError: r.error, nextAttemptAt: new Date(now.getTime() + wait) }).where(eq(webhookDelivery.id, d.id));
      out.retried++;
    }
  }
  return out;
}
