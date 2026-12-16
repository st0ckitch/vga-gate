import { and, eq } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { AUCTION_HOSTS, parseAuctionAddress } from "@/lib/auction-links";
import { db } from "@/server/db/client";
import { apiKey, clientProfile, damageCall, damageReport, document, lot, notification, outbox, user, userLimit, webhookDelivery } from "@/server/db/schema";
import type { Actor } from "@/server/policy";
import { loadActor } from "@/server/auth/session";
import { openapi } from "@/server/openapi";
import { saveAccount, saveBidder, sendLicenceAlerts } from "@/server/services/accounts";
import { createTelegramCode, defaultMode, deliverDaily, deliverInstant, getAlertModes, pollTelegram, setAlertModes } from "@/server/services/alerts";
import { authenticateApiKey, createApiKey, RATE_PER_MINUTE, revokeApiKey } from "@/server/services/api-keys";
import { approveBid, createBidRequest, recordPlaced, recordWon, submitBidRequest } from "@/server/services/bids";
import { getClient, listClients, updateClient } from "@/server/services/clients";
import { damageAvailable, estimateDamage, getDamageReport, RESERVE_USD, setModelCallForTests, spentToday } from "@/server/services/damage";
import { acceptInvitation, createInvitation, findOpenInvitation } from "@/server/services/invitations";
import { setLimits } from "@/server/services/limits";
import { saveManualLot } from "@/server/services/lots";
import { notify } from "@/server/services/notifications";
import { assignPartnerUser, listPartners, partnerClientLimits, partnerHome, partnerInviteClient, partnerSetClientLimits, savePartner } from "@/server/services/partners";
import { setSetting } from "@/server/services/settings";
import { checkWebhookUrl, createWebhook, deliverDueWebhooks, isPrivateAddress, MAX_ATTEMPTS, signature } from "@/server/services/webhooks";
import { GET as apiGet, POST as apiPost } from "@/app/api/v1/[...path]/route";
import { makeOffice, makeOwner, makeUser } from "../helpers";

let owner: Actor, manager: Actor, bidder: Actor, client: Actor, otherClient: Actor;
let officeId: string, accountId: string;
let n = 0;
const AUCTION = "copart_us";
const JPG = (seed: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`photo-${seed}-${Date.now()}-${n++}`)]);
const photo = (bytes: Buffer, name = "p.jpg") => new File([new Uint8Array(bytes)], name);
const RESULT = { parts: [{ part: "Front bumper", severity: "moderate", action: "replace", costLowUsd: 400, costHighUsd: 900 }], totalLowUsd: 400, totalHighUsd: 900, confidence: "low", cannotSee: ["frame", "airbags"], summary: "Front-end damage." };

async function makeLot() {
  const id = await saveManualLot(owner, null, { auction: AUCTION, lotNumber: String(10000000 + Math.floor(Math.random() * 89999999)), vin: "", state: "TX", titleType: "Clean", saleDate: "" });
  await db.update(lot).set({ saleAt: new Date(Date.now() + 48 * 3600000), saleTimeZone: "America/Chicago" }).where(eq(lot.id, id));
  return id;
}

beforeAll(async () => {
  owner = await makeOwner();
  officeId = (await makeOffice()).id;
  manager = await makeUser([{ role: "manager", officeId }], "Manager");
  bidder = await makeUser([{ role: "bidder", officeId }], "Bidder");
  client = await makeUser([{ role: "client", officeId }], "Client");
  otherClient = await makeUser([{ role: "client", officeId }], "Other");
  accountId = await saveAccount(owner, null, { auction: AUCTION, label: "Extras account", officeId, buyerNumber: "777888", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true });
  await saveBidder(owner, accountId, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
  for (const p of [client, otherClient]) await setLimits(owner, p.userId, { maxBidPerLot: "9000", maxActiveBids: 50, maxUnpaidPurchases: 50, maxExposure: "900000", allowedAuctions: [AUCTION], allowedStates: ["TX"], bidTypes: ["pre_bid"], autoApproveAmount: "", validUntil: "2099-12-31" });
});

describe("5.10 AI damage estimate", () => {
  afterEach(() => {
    setModelCallForTests(null);
    delete process.env.ANTHROPIC_API_KEY;
  });
  const on = () => (process.env.ANTHROPIC_API_KEY = "test-key-not-real");

  it("is hidden when no key is set, when switched off, and when the cap is 0", async () => {
    expect(await damageAvailable()).toBe(false);
    await expect(estimateDamage(client, [photo(JPG(1))], null, null)).rejects.toBeInstanceOf(NotFoundError);
    on();
    expect(await damageAvailable()).toBe(true);
    await setSetting(owner, "featureDamageEstimate", false);
    expect(await damageAvailable()).toBe(false);
    await setSetting(owner, "featureDamageEstimate", true);
    await setSetting(owner, "damageDailyCapUsd", "0");
    expect(await damageAvailable()).toBe(false);
    await setSetting(owner, "damageDailyCapUsd", "5");
  });

  it("sends the photos once, stores a validated result, and serves the same photos from the cache", async () => {
    on();
    const calls: { model: string; photos: number; type: string }[] = [];
    setModelCallForTests(async (a) => {
      calls.push({ model: a.model, photos: a.photos.length, type: a.photos[0]!.mediaType });
      return { result: RESULT, inputTokens: 12000, outputTokens: 800 };
    });
    const a = JPG(1), b = JPG(2);
    const first = await estimateDamage(client, [photo(a), photo(b)], "front hit", null);
    expect(first.cached).toBe(false);
    expect(calls).toEqual([{ model: "claude-sonnet-5-5", photos: 2, type: "image/jpeg" }]);
    // same photos in another order: no second call
    const again = await estimateDamage(client, [photo(b), photo(a)], null, null);
    expect(again).toEqual({ id: first.id, cached: true });
    expect(calls.length).toBe(1);
    const r = await getDamageReport(client, first.id);
    expect(r.result).toEqual(RESULT);
    const [row] = await db.select().from(damageReport).where(eq(damageReport.id, first.id));
    // 12,000 x $2 + 800 x $10 per million
    expect(row).toMatchObject({ model: "claude-sonnet-5-5", inputTokens: 12000, outputTokens: 800, costUsd: "0.032000" });
    expect((await db.select().from(document).where(and(eq(document.ownerType, "damage_photo"), eq(document.ownerId, first.id)))).length).toBe(2);
    await expect(getDamageReport(otherClient, first.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getDamageReport(manager, first.id)).id).toBe(first.id);
  });

  it("refuses an answer that does not match the schema, more than 10 photos, and files that are not pictures", async () => {
    on();
    setModelCallForTests(async () => ({ result: { parts: "lots", total: 5 }, inputTokens: 10, outputTokens: 10 }));
    await expect(estimateDamage(client, [photo(JPG(3))], null, null)).rejects.toMatchObject({ code: "damageFailed" });
    setModelCallForTests(async () => ({ result: RESULT, inputTokens: 10, outputTokens: 10 }));
    await expect(estimateDamage(client, Array.from({ length: 11 }, (_, i) => photo(JPG(100 + i))), null, null)).rejects.toMatchObject({ code: "tooManyFiles" });
    await expect(estimateDamage(client, [photo(Buffer.from("%PDF-1.4 not a picture"), "x.jpg")], null, null)).rejects.toMatchObject({ code: "fileType" });
    await expect(estimateDamage(client, [], null, null)).rejects.toMatchObject({ code: "damageNoPhotos" });
  });

  it("stops at the daily spending cap", async () => {
    on();
    let calls = 0;
    setModelCallForTests(async () => {
      calls++;
      return { result: RESULT, inputTokens: 1_000_000, outputTokens: 0 }; // $2.00 each
    });
    await setSetting(owner, "damageDailyCapUsd", String(Number(await spentToday()) + 3));
    await estimateDamage(client, [photo(JPG(10))], null, null);
    await estimateDamage(client, [photo(JPG(11))], null, null); // 4.00 spent, over the cap of +3 only after this call
    await expect(estimateDamage(client, [photo(JPG(12))], null, null)).rejects.toMatchObject({ code: "damageCapReached" });
    expect(calls).toBe(2);
    await setSetting(owner, "damageDailyCapUsd", "5");
  });

  it("calls sent at the same moment cannot pass the cap together; a failed call is counted; one person has a daily limit", async () => {
    on();
    let calls = 0;
    setModelCallForTests(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 50));
      return { result: RESULT, inputTokens: 10, outputTokens: 10 };
    });
    // room for exactly two reservations
    await setSetting(owner, "damageDailyCapUsd", String(Number(await spentToday()) + 2 * Number(RESERVE_USD)));
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => estimateDamage(otherClient, [photo(JPG(200 + i))], null, null)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(2);
    expect(calls).toBe(2);
    for (const r of results.filter((r) => r.status === "rejected")) expect((r as PromiseRejectedResult).reason).toMatchObject({ code: "damageCapReached" });

    // a call that fails keeps its reserved cost
    await setSetting(owner, "damageDailyCapUsd", "5000");
    const before = Number(await spentToday());
    setModelCallForTests(async () => ({ result: { nonsense: true }, inputTokens: 10, outputTokens: 10 }));
    await expect(estimateDamage(otherClient, [photo(JPG(300))], null, null)).rejects.toMatchObject({ code: "damageFailed" });
    expect(Number(await spentToday()) - before).toBeCloseTo(Number(RESERVE_USD), 6);
    expect((await db.select().from(damageCall).where(and(eq(damageCall.userId, otherClient.userId), eq(damageCall.status, "failed")))).length).toBe(1);

    // per-person daily limit
    const used = (await db.select().from(damageCall).where(eq(damageCall.userId, otherClient.userId))).length;
    await setSetting(owner, "damagePerUserDaily", String(used));
    setModelCallForTests(async () => ({ result: RESULT, inputTokens: 10, outputTokens: 10 }));
    await expect(estimateDamage(otherClient, [photo(JPG(301))], null, null)).rejects.toMatchObject({ code: "damageUserLimit" });
    const fresh = await makeUser([{ role: "client", officeId }], "Fresh");
    await expect(estimateDamage(fresh, [photo(JPG(302))], null, null)).resolves.toBeTruthy(); // someone else is not affected
    await setSetting(owner, "damagePerUserDaily", "20");
    await setSetting(owner, "damageDailyCapUsd", "5");
  });

  it("never touches a limit or an approval", async () => {
    on();
    setModelCallForTests(async () => ({ result: { ...RESULT, totalHighUsd: 99999 }, inputTokens: 1, outputTokens: 1 }));
    const before = await db.select().from(userLimit).where(eq(userLimit.userId, client.userId));
    await estimateDamage(client, [photo(JPG(20))], null, await makeLot());
    expect(await db.select().from(userLimit).where(eq(userLimit.userId, client.userId))).toEqual(before);
  });
});

describe("5.11 alerts", () => {
  // alerts left by other test files would fill the delivery batches: start from an empty queue
  beforeAll(async () => {
    await db.update(notification).set({ sentAt: new Date() });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  it("default is one daily summary; instant only for approval waiting, sale in 2 hours and payment due", async () => {
    expect(["approvalWaiting", "saleIn2h", "paymentDue"].map(defaultMode)).toEqual(["instant", "instant", "instant"]);
    expect(["saleIn24h", "savedSearchMatch", "bidWon", "paymentOverdue", "importStale", "bidOverLimit"].map(defaultMode)).toEqual(Array(6).fill("daily"));
    const m = await getAlertModes(client.userId);
    expect(m.approvalWaiting).toBe("instant");
    expect(m.bidWon).toBe("daily");
  });

  it("instant alerts go out once; daily ones wait for the summary; 'off' is never sent; text is in the person's language", async () => {
    const person = await makeUser([{ role: "manager", officeId }], "Alerts");
    await db.update(user).set({ locale: "ka" }).where(eq(user.id, person.userId));
    await notify(db, [
      { userId: person.userId, type: "approvalWaiting", data: { lotNumber: "111", amount: "500" }, link: "/bids/x" },
      { userId: person.userId, type: "bidWon", data: { lotNumber: "222", amount: "700" } },
      { userId: person.userId, type: "savedSearchMatch", data: { name: "S", count: 3 } },
      { userId: person.userId, type: "importStale", data: { hours: 30 } },
    ]);
    await setAlertModes(person, { importStale: "off" });
    const mails = async () => (await db.select().from(outbox).where(eq(outbox.toEmail, person.email))).map((m) => m.body);
    await deliverInstant();
    await deliverInstant();
    let sent = await mails();
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain("ლოტი 111"); // Georgian
    expect(sent[0]).toContain("/bids/x");
    await deliverDaily();
    await deliverDaily();
    sent = await mails();
    expect(sent.length).toBe(2);
    expect(sent[1]).toContain("222");
    expect(sent[1]).toContain("„S“");
    expect(sent.join("\n")).not.toContain("24"); // the "off" one never left
    // switching delivery off keeps alerts inside the app
    await setSetting(owner, "featureAlertDelivery", false);
    await notify(db, [{ userId: person.userId, type: "approvalWaiting", data: { lotNumber: "333", amount: "1" } }]);
    expect(await deliverInstant()).toBe(0);
    expect((await mails()).length).toBe(2);
    expect((await db.select().from(notification).where(eq(notification.userId, person.userId))).length).toBe(5);
    await setSetting(owner, "featureAlertDelivery", true);
  });

  it("Telegram: a chat is connected with a one-time code, then alerts are sent there; the token is never logged", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "123456789:TEST_TOKEN_not_real_aaaaaaaaaaaaaaaaaaa";
    const person = await makeUser([{ role: "manager", officeId }], "Tg");
    const code = await createTelegramCode(person);
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => void logs.push(a.join(" ")));
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const method = url.split("/").pop()!;
      const body = JSON.parse(String(init.body));
      calls.push({ method, body });
      if (method === "getUpdates") return new Response(JSON.stringify({ ok: true, result: [
        { update_id: 7, message: { text: "/start WRONGCODE1", chat: { id: 1, type: "private" } } },
        { update_id: 8, message: { text: `/start ${code}`, chat: { id: 42, type: "group" } } }, // not a private chat
        { update_id: 9, message: { text: `/start ${code.toLowerCase()}`, chat: { id: 4242, type: "private" } } },
      ] }));
      return new Response(JSON.stringify({ ok: true }));
    });
    expect(await pollTelegram()).toBe(1);
    expect((await db.select().from(user).where(eq(user.id, person.userId)))[0]!.telegramChatId).toBe("4242");
    expect(await pollTelegram()).toBe(0); // nobody is waiting: no call
    expect(calls.filter((c) => c.method === "getUpdates").length).toBe(1);
    await notify(db, [{ userId: person.userId, type: "paymentDue", data: { lotNumber: "555", amount: "900", due: "2027-01-05", dueAt: "2027-01-05T12:00:00Z" } }]);
    await deliverInstant();
    const msg = calls.find((c) => c.method === "sendMessage")!;
    expect(msg.body.chat_id).toBe("4242");
    expect(String(msg.body.text)).toContain("lot 555");
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down https://api.telegram.org/bot123456789:TEST_TOKEN_not_real");
    });
    await notify(db, [{ userId: person.userId, type: "paymentDue", data: { lotNumber: "556", amount: "1", due: "x", dueAt: null } }]);
    await deliverInstant();
    expect(logs.join("\n")).not.toContain("TEST_TOKEN");
    spy.mockRestore();
  });

  it("licence expiring in 60, 30 or 7 days alerts the owner once per day mark", async () => {
    const id = await saveAccount(owner, null, { auction: AUCTION, label: "Expiring", officeId, buyerNumber: "", feeTier: "", allowedStates: [], licenceExpiry: "2027-03-31", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true });
    const mine = async () => (await db.select().from(notification).where(and(eq(notification.userId, owner.userId), eq(notification.link, `/accounts/${id}`)))).map((x) => x.data.days);
    await sendLicenceAlerts("2027-01-29"); // 61 days: nothing
    expect(await mine()).toEqual([]);
    await sendLicenceAlerts("2027-01-30"); // 60
    await sendLicenceAlerts("2027-01-30");
    await sendLicenceAlerts("2027-02-10"); // 49: nothing
    await sendLicenceAlerts("2027-03-01"); // 30
    await sendLicenceAlerts("2027-03-24"); // 7
    expect((await mine()).sort((a, b) => Number(b) - Number(a))).toEqual([60, 30, 7]);
  });
});

describe("5.12 API", () => {
  const call = (method: "GET" | "POST", path: string, key: string | null, body?: unknown) => {
    const req = new Request(`http://localhost:3000/api/v1/${path}`, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const params = Promise.resolve({ path: path.split("?")[0]!.split("/") });
    return method === "GET" ? apiGet(req, { params }) : apiPost(req, { params });
  };
  const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
    if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        out.add(k);
        keysDeep(x, out);
      }
    }
    return out;
  };

  it("keys are stored hashed, limited by scope, and can be revoked", async () => {
    const { id, key } = await createApiKey(owner, { name: "CRM", scopes: ["lots:read"], actsAs: client.userId });
    expect(key).toMatch(/^ad_/);
    const [row] = await db.select().from(apiKey).where(eq(apiKey.id, id));
    expect(row!.keyHash).not.toContain(key.slice(3));
    expect(JSON.stringify(row)).not.toContain(key);
    expect((await call("GET", "lots", key)).status).toBe(200);
    expect((await call("GET", "invoices", key)).status).toBe(403); // scope missing
    expect((await call("GET", "lots", null)).status).toBe(401);
    expect((await call("GET", "lots", "ad_wrongwrongwrongwrongwrongwrong")).status).toBe(401);
    expect((await call("GET", "nothing-here", key)).status).toBe(404);
    await revokeApiKey(owner, id);
    expect((await call("GET", "lots", key)).status).toBe(401);
    await expect(createApiKey(manager, { name: "x", scopes: ["lots:read"], actsAs: manager.userId })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a client's key gets no cost price, margin, buyer number or staff note, and only the client's own records", async () => {
    const lotId = await saveManualLot(owner, null, { auction: AUCTION, lotNumber: String(10000000 + Math.floor(Math.random() * 89999999)), vin: "", state: "TX", titleType: "Clean", saleDate: "", notes: "API-STAFF-NOTE" });
    await db.update(lot).set({ saleAt: new Date(Date.now() + 48 * 3600000), saleTimeZone: "America/Chicago", seller: "API-SELLER" }).where(eq(lot.id, lotId));
    const { key } = await createApiKey(owner, { name: "client", scopes: ["users:read", "lots:read", "bids:read", "bids:write", "purchases:read", "invoices:read"], actsAs: client.userId });
    const { key: otherKey } = await createApiKey(owner, { name: "other", scopes: ["bids:read", "purchases:read"], actsAs: otherClient.userId });

    // create a bid request through the API: it is a request, it places nothing
    const created = await call("POST", "bid-requests", key, { lotId, maxAmount: "2500", bidType: "pre_bid", note: "from the CRM" });
    expect(created.status).toBe(200);
    const bid = (await created.json()).data;
    expect(bid).toMatchObject({ status: "requested", maxAmount: "2500.0000" });
    await approveBid(manager, bid.id, { accountId, bidderId: bidder.userId, titleConfirmed: true, staffNote: "API-BIDDER-NOTE" });
    await recordPlaced(bidder, bid.id, "2400");
    const purchaseId = await recordWon(bidder, bid.id, "2400");

    const texts: string[] = [];
    for (const path of ["lots", `lots/${lotId}`, "bid-requests", `bid-requests/${bid.id}`, "purchases", `purchases/${purchaseId}`, "invoices"]) {
      const res = await call("GET", path, key);
      expect(res.status, path).toBe(200);
      const body = await res.json();
      texts.push(JSON.stringify(body));
      const keys = keysDeep(body);
      for (const k of ["cost", "totalCost", "margin", "costs", "auctionFees", "accountLabel", "account", "staffNote", "notes", "seller", "sellerMinimum", "buyerNumberEnc", "bidderId", "bidderName"]) expect(keys.has(k), `${path}: ${k}`).toBe(false);
    }
    const all = texts.join("\n");
    for (const secret of ["API-STAFF-NOTE", "API-SELLER", "API-BIDDER-NOTE", "Extras account", "777888", "Bidder"]) expect(all, secret).not.toContain(secret);
    expect((await call("GET", "users", key)).status).toBe(403); // a client may not list people
    // another client's key: not found
    expect((await call("GET", `bid-requests/${bid.id}`, otherKey)).status).toBe(404);
    expect((await call("GET", `purchases/${purchaseId}`, otherKey)).status).toBe(404);
    expect((await (await call("GET", "purchases", otherKey)).json()).data).toEqual([]);
  });

  it("a request over the limit answers 422 with the limit that failed; bad input answers 400", async () => {
    const { key } = await createApiKey(owner, { name: "w", scopes: ["bids:write"], actsAs: client.userId });
    const lotId = await makeLot();
    const res = await call("POST", "bid-requests", key, { lotId, maxAmount: "9500", bidType: "pre_bid" });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatchObject({ code: "limits_failed", failures: [{ limit: "maxBidPerLot", reason: "exceeded", by: "500" }] });
    expect((await call("POST", "bid-requests", key, { lotId, maxAmount: "abc", bidType: "pre_bid" })).status).toBe(400);
    expect((await call("POST", "bid-requests", key, { lotId: "00000000-0000-4000-8000-000000000000", maxAmount: "5", bidType: "pre_bid" })).status).toBe(404);
  });

  it("is rate limited per key, and a disabled user's key stops working", async () => {
    const { id, key } = await createApiKey(owner, { name: "rate", scopes: ["lots:read"], actsAs: client.userId });
    const now = new Date("2027-01-01T10:00:30Z");
    let last = await authenticateApiKey(`Bearer ${key}`, now);
    for (let i = 1; i < RATE_PER_MINUTE; i++) last = await authenticateApiKey(`Bearer ${key}`, now);
    expect(last.ok).toBe(true);
    expect(await authenticateApiKey(`Bearer ${key}`, now)).toMatchObject({ ok: false, status: 429, retryAfter: 30 });
    expect((await authenticateApiKey(`Bearer ${key}`, new Date("2027-01-01T10:01:00Z"))).ok).toBe(true); // next minute
    const gone = await makeUser([{ role: "client", officeId }]);
    const k2 = await createApiKey(owner, { name: "gone", scopes: ["lots:read"], actsAs: gone.userId });
    await db.update(user).set({ status: "disabled" }).where(eq(user.id, gone.userId));
    expect(await authenticateApiKey(`Bearer ${k2.key}`)).toMatchObject({ ok: false, status: 401 });
    void id;
  });

  it("the OpenAPI page describes exactly the routes that exist, and no route can place a bid", async () => {
    const res = await call("GET", "openapi.json", null);
    expect(res.status).toBe(200);
    const spec = await res.json();
    expect(spec.openapi).toBe("3.1.0");
    const described = Object.entries(openapi.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`)).sort();
    expect(described).toEqual(["GET /bid-requests", "GET /bid-requests/{id}", "GET /invoices", "GET /invoices/{id}", "GET /lots", "GET /lots/{id}", "GET /purchases", "GET /purchases/{id}", "GET /users", "POST /bid-requests"]);
    const { key } = await createApiKey(owner, { name: "all", scopes: ["lots:read", "bids:read", "bids:write", "purchases:read", "invoices:read", "users:read"], actsAs: owner.userId });
    for (const path of ["bid-requests/x/place", "bid-requests/x/approve", "bids", "lots"]) expect((await call("POST", path, key, {})).status, path).toBe(404);
    // every described GET route answers for the owner
    for (const path of ["users", "lots", "bid-requests", "purchases", "invoices"]) expect((await call("GET", path, key)).status, path).toBe(200);
  });

  it("switched off: every route answers 'not found'", async () => {
    const { key } = await createApiKey(owner, { name: "off", scopes: ["lots:read"], actsAs: client.userId });
    await setSetting(owner, "featureApi", false);
    expect((await call("GET", "lots", key)).status).toBe(404);
    expect((await call("GET", "openapi.json", null)).status).toBe(404);
    await setSetting(owner, "featureApi", true);
    expect((await call("GET", "lots", key)).status).toBe(200);
  });
});

describe("5.12 webhooks", () => {
  it("refuses addresses that are not public https, and any auction site", () => {
    for (const bad of ["http://example.test/hook", "https://localhost/hook", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://192.168.1.1/x", "https://169.254.169.254/latest/meta-data", "https://[::1]/x", "https://user:pw@example.test/x", "https://db.internal/x", "not a url", ...AUCTION_HOSTS.map((h) => `https://www.${h}/hook`)]) {
      expect(() => checkWebhookUrl(bad), bad).toThrow();
    }
    expect(checkWebhookUrl("https://crm.example.test/hooks/auction").hostname).toBe("crm.example.test");
    expect([isPrivateAddress("172.16.0.1"), isPrivateAddress("172.32.0.1"), isPrivateAddress("8.8.8.8"), isPrivateAddress("fd00::1"), isPrivateAddress("::ffff:10.0.0.1")]).toEqual([true, false, false, true, true]);
    // ranges that wrap an IPv4 address or are reserved, and anything that is not an address
    for (const ip of ["64:ff9b::a00:1", "2002:a00:1::", "fec0::1", "198.18.0.1", "192.0.0.8", "::ffff:a00:1", "not-an-address"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["2606:4700::1111", "198.20.0.1", "192.0.2.1"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("bid approved, bid won, purchase stage changed and invoice paid are queued, signed and retried", async () => {
    await db.delete(webhookDelivery);
    const { id, secret } = await createWebhook(owner, { url: "https://crm.example.test/hook", events: ["bid.approved", "bid.won", "purchase.stage_changed", "invoice.paid"] });
    await createWebhook(owner, { url: "https://other.example.test/hook", events: ["invoice.paid"] });
    await expect(createWebhook(manager, { url: "https://x.example.test/h", events: ["bid.won"] })).rejects.toBeInstanceOf(ForbiddenError);

    const lotId = await makeLot();
    const bid = await createBidRequest(client, { lotId, maxAmount: "1000", bidType: "pre_bid" });
    await submitBidRequest(client, bid);
    await approveBid(manager, bid, { accountId, bidderId: bidder.userId, titleConfirmed: true, staffNote: "HOOK-SECRET-NOTE" });
    await recordPlaced(bidder, bid, "950");
    const purchaseId = await recordWon(bidder, bid, "950");
    const { setPurchaseStage } = await import("@/server/services/purchases");
    await setPurchaseStage(manager, purchaseId, { stage: "picked_up", happenedOn: "2027-01-05", note: "HOOK-SECRET-NOTE" });
    const queued = await db.select().from(webhookDelivery).where(eq(webhookDelivery.webhookId, id));
    expect(queued.map((d) => d.event).sort()).toEqual(["bid.approved", "bid.won", "purchase.stage_changed"]);
    // payloads carry ids and public amounts only
    const all = JSON.stringify(queued.map((d) => d.payload));
    for (const secretText of ["HOOK-SECRET-NOTE", "777888", "Extras account", "cost", "margin"]) expect(all, secretText).not.toContain(secretText);
    expect(queued.find((d) => d.event === "bid.won")!.payload).toMatchObject({ event: "bid.won", data: { purchaseId, finalPrice: "950" } });

    // delivery: the receiver can check the signature with the secret it was shown once
    const sent: { body: string; sig: string }[] = [];
    const now = new Date("2027-01-05T10:00:00Z");
    let fail = true;
    const sender = async (_url: string, body: string, sig: string) => {
      sent.push({ body, sig });
      return fail ? { status: 500, error: "answered 500" } : { status: 204, error: null };
    };
    expect(await deliverDueWebhooks(now, sender)).toEqual({ delivered: 0, failed: 0, retried: 3 });
    const ts = Math.floor(now.getTime() / 1000);
    expect(sent[0]!.sig).toBe(`t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${sent[0]!.body}`).digest("hex")}`);
    expect(sent[0]!.sig).toBe(signature(secret, ts, sent[0]!.body));
    expect(JSON.parse(sent[0]!.body)).toHaveProperty("id");
    // not due yet: one minute must pass
    expect(await deliverDueWebhooks(new Date(now.getTime() + 30_000), sender)).toEqual({ delivered: 0, failed: 0, retried: 0 });
    fail = false;
    expect(await deliverDueWebhooks(new Date(now.getTime() + 61_000), sender)).toEqual({ delivered: 3, failed: 0, retried: 0 });
    expect(await deliverDueWebhooks(new Date(now.getTime() + 3600_000), sender)).toEqual({ delivered: 0, failed: 0, retried: 0 }); // delivered once
  });

  it("gives up after the last retry, and a rolled-back change queues nothing", async () => {
    await db.delete(webhookDelivery);
    const lotId = await makeLot();
    const bid = await createBidRequest(client, { lotId, maxAmount: "1000", bidType: "pre_bid" });
    await submitBidRequest(client, bid);
    // an approval that fails (bidder not authorised) must not leave an event behind
    await expect(approveBid(manager, bid, { accountId, bidderId: manager.userId, titleConfirmed: true })).rejects.toMatchObject({ code: "bidderNotAuthorised" });
    expect((await db.select().from(webhookDelivery)).length).toBe(0);
    await approveBid(manager, bid, { accountId, bidderId: bidder.userId, titleConfirmed: true });
    let t = new Date("2027-02-01T00:00:00Z").getTime();
    const down = async () => ({ status: null, error: "connection refused" });
    let last = { delivered: 0, failed: 0, retried: 0 };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      last = await deliverDueWebhooks(new Date(t), down);
      t += 13 * 3600_000;
    }
    expect(last.failed).toBe(1);
    const [d] = await db.select().from(webhookDelivery);
    expect(d).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, lastError: "connection refused" });
    // switched off: nothing is queued
    await setSetting(owner, "featureWebhooks", false);
    const bid2 = await createBidRequest(client, { lotId: await makeLot(), maxAmount: "1000", bidType: "pre_bid" });
    await submitBidRequest(client, bid2);
    await approveBid(manager, bid2, { accountId, bidderId: bidder.userId, titleConfirmed: true });
    expect((await db.select().from(webhookDelivery)).length).toBe(1);
    await setSetting(owner, "featureWebhooks", true);
  });
});

describe("5.13 browser helper", () => {
  it("reads the lot out of the address only", () => {
    const [copart, iaai] = AUCTION_HOSTS;
    expect(parseAuctionAddress(`https://www.${copart}/lot/12345678/clean-title-2021-toyota-camry-tx-dallas`)).toEqual({ auction: "copart", lotNumber: "12345678" });
    expect(parseAuctionAddress(`https://www.${copart}/lot/12345678`)).toEqual({ auction: "copart", lotNumber: "12345678" });
    expect(parseAuctionAddress(`https://www.${iaai}/VehicleDetail/41234567~US`)).toEqual({ auction: "iaai", itemId: "41234567" });
    expect(parseAuctionAddress(`https://www.${copart}/dashboard`)).toBeNull();
    expect(parseAuctionAddress("https://example.test/lot/12345678/")).toBeNull();
    expect(parseAuctionAddress(`https://evil.example.test/?u=https://www.${copart}/lot/12345678/`)).toBeNull();
    expect(parseAuctionAddress("not an address")).toBeNull();
  });
});

describe("5.14 partner companies", () => {
  let partnerA: Actor, partnerB: Actor;
  let idA: string, idB: string;
  let clientA: string;

  it("is off by default: nothing works until the owner switches it on", async () => {
    await expect(listPartners(owner)).rejects.toBeInstanceOf(NotFoundError);
    await expect(savePartner(owner, null, { name: "X", officeId, maxClients: "1", maxBidPerLotCap: "", maxExposureCap: "", active: true })).rejects.toBeInstanceOf(NotFoundError);
    await setSetting(owner, "partnersEnabled", true);
  });

  it("the owner creates partners with caps and names the people who act for them", async () => {
    idA = await savePartner(owner, null, { name: "Partner A " + Date.now(), officeId, maxClients: "2", maxBidPerLotCap: "5000", maxExposureCap: "20000", active: true });
    idB = await savePartner(owner, null, { name: "Partner B " + Date.now(), officeId, maxClients: "", maxBidPerLotCap: "", maxExposureCap: "", active: true });
    const a = await makeUser([{ role: "client", officeId }], "Partner A person");
    const b = await makeUser([{ role: "client", officeId }], "Partner B person");
    await assignPartnerUser(owner, idA, a.email);
    await assignPartnerUser(owner, idB, b.email);
    await expect(assignPartnerUser(owner, idB, a.email)).rejects.toMatchObject({ code: "partnerAlready" });
    await expect(assignPartnerUser(owner, idA, manager.email)).rejects.toMatchObject({ code: "partnerNotStaff" });
    await expect(savePartner(manager, null, { name: "M", officeId, maxClients: "1", maxBidPerLotCap: "", maxExposureCap: "", active: true })).rejects.toBeInstanceOf(ForbiddenError);
    partnerA = (await loadActor(a.userId))!;
    partnerB = (await loadActor(b.userId))!;
    expect(partnerA.partnerId).toBe(idA);
    expect((await listPartners(owner)).find((p) => p.id === idA)!.people.map((x) => x.email)).toEqual([a.email]);
  });

  it("a partner invites its own clients, up to the number the owner allows; a cap that is not set blocks", async () => {
    const one = await partnerInviteClient(partnerA, { email: `pa1-${Date.now()}@example.test`, name: "PA One" });
    await partnerInviteClient(partnerA, { email: `pa2-${Date.now()}@example.test`, name: "PA Two" });
    await expect(partnerInviteClient(partnerA, { email: `pa3-${Date.now()}@example.test`, name: "PA Three" })).rejects.toMatchObject({ code: "partnerClientLimit" });
    await expect(partnerInviteClient(partnerB, { email: `pb1-${Date.now()}@example.test`, name: "PB" })).rejects.toMatchObject({ code: "partnerCapNotSet" });
    const { userId } = await acceptInvitation({ token: one.token, password: "correct horse battery" });
    clientA = userId;
    const [profile] = await db.select().from(clientProfile).where(eq(clientProfile.userId, userId));
    expect(profile).toMatchObject({ partnerId: idA, officeId });
    const home = await partnerHome(partnerA);
    expect(home.clients.map((c) => c.userId)).toEqual([userId]);
    expect(home.pending.length).toBe(1);
  });

  it("a partner sets its client's limits only inside the owner's caps", async () => {
    const base = { maxActiveBids: 3, maxUnpaidPurchases: 2, allowedAuctions: [AUCTION], allowedStates: ["TX"], bidTypes: ["pre_bid"], autoApproveAmount: "999", validUntil: "2099-12-31" };
    await expect(partnerSetClientLimits(partnerA, clientA, { ...base, maxBidPerLot: "5001", maxExposure: "1000" })).rejects.toMatchObject({ code: "partnerCapExceeded", params: { field: "maxBidPerLot", cap: "5000" } });
    await expect(partnerSetClientLimits(partnerA, clientA, { ...base, maxBidPerLot: "5000", maxExposure: "20000.01" })).rejects.toMatchObject({ code: "partnerCapExceeded" });
    await partnerSetClientLimits(partnerA, clientA, { ...base, maxBidPerLot: "5000", maxExposure: "20000" });
    const { limits } = await partnerClientLimits(partnerA, clientA);
    // automatic approval stays with the owner: the partner's 999 was ignored
    expect(limits).toMatchObject({ maxBidPerLot: "5000.0000", maxExposure: "20000.0000", autoApproveAmount: "0.0000" });
  });

  it("partners are isolated from each other the way clients are", async () => {
    await savePartner(owner, idB, { name: "Partner B capped " + Date.now(), officeId, maxClients: "5", maxBidPerLotCap: "9999", maxExposureCap: "9999", active: true });
    partnerB = (await loadActor(partnerB.userId))!;
    await expect(partnerClientLimits(partnerB, clientA)).rejects.toBeInstanceOf(NotFoundError);
    await expect(partnerSetClientLimits(partnerB, clientA, { maxBidPerLot: "1", maxExposure: "1", maxActiveBids: 1, maxUnpaidPurchases: 1, allowedAuctions: [], allowedStates: [], bidTypes: [], autoApproveAmount: "", validUntil: "" })).rejects.toBeInstanceOf(NotFoundError);
    expect((await partnerHome(partnerB)).clients).toEqual([]);
    await expect(getClient(partnerB, clientA)).rejects.toBeInstanceOf(NotFoundError);
    // its own client: visible, but through the client view, without staff fields
    const own = await getClient(partnerA, clientA);
    expect(own.staff).toBe(false);
    // a client that belongs to no partner is not the partner's either
    await expect(getClient(partnerA, client.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(partnerClientLimits(partnerA, client.userId)).rejects.toBeInstanceOf(NotFoundError);
    // a partner reads its client's record but cannot change it, and does not get a list of the office's clients
    await expect(updateClient(partnerA, clientA, { company: "Changed by partner", phone: "" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listClients(partnerA)).rejects.toBeInstanceOf(ForbiddenError);
    // a partner cannot cancel an invitation somebody else sent by inviting the same address
    const email = `owner-invited-${Date.now()}@example.test`;
    const byOwner = await createInvitation(owner, { email, name: "Owner's guest", roles: [{ role: "manager", officeId }] });
    await expect(partnerInviteClient(partnerB, { email, name: "Taken over" })).rejects.toMatchObject({ code: "emailInUse" });
    await expect(createInvitation(manager, { email, name: "Taken over", roles: [{ role: "client", officeId }] })).rejects.toMatchObject({ code: "emailInUse" });
    expect(await findOpenInvitation(byOwner.token)).not.toBeNull();
    // ordinary people are not partners
    await expect(partnerHome(client)).rejects.toBeInstanceOf(NotFoundError);
    await expect(partnerHome(manager)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("switched off again: partner pages are gone, and the rest keeps working", async () => {
    await setSetting(owner, "partnersEnabled", false);
    await expect(partnerHome(partnerA)).rejects.toBeInstanceOf(NotFoundError);
    await expect(partnerInviteClient(partnerA, { email: "x@example.test", name: "X" })).rejects.toBeInstanceOf(NotFoundError);
    const actor = (await loadActor(clientA))!;
    expect((await getClient(actor, clientA)).client.userId).toBe(clientA); // the client still has their own record
    // with the feature off, or the partner made inactive, the person no longer acts for a partner at all
    expect((await loadActor(partnerA.userId))!.partnerId).toBeNull();
    await setSetting(owner, "partnersEnabled", true);
    expect((await loadActor(partnerA.userId))!.partnerId).toBe(idA);
    await savePartner(owner, idA, { name: "Partner A stopped " + Date.now(), officeId, maxClients: "2", maxBidPerLotCap: "5000", maxExposureCap: "20000", active: false });
    expect((await loadActor(partnerA.userId))!.partnerId).toBeNull();
    await setSetting(owner, "partnersEnabled", false);
  });
});
