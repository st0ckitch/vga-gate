import { and, asc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import en from "../../../messages/en.json";
import ka from "../../../messages/ka.json";
import { db } from "../db/client";
import { NOTIFY_MODES, type NotifyMode, notification, notificationSetting, setting, telegramLink, user } from "../db/schema";
import { sendMail } from "../mail";
import { notificationText } from "../notification-text";
import type { Actor } from "../policy";
import { parse } from "./common";
import { NOTIFICATION_TYPES, type NotificationType } from "./notifications";
import { getSettings } from "./settings";

/** 5.11: one daily summary by default. Instant by default only for these three. */
export const INSTANT_BY_DEFAULT: readonly NotificationType[] = ["approvalWaiting", "saleIn2h", "paymentDue"];
export const defaultMode = (type: string): NotifyMode => (INSTANT_BY_DEFAULT.includes(type as NotificationType) ? "instant" : "daily");

export async function getAlertModes(userId: string): Promise<Record<NotificationType, NotifyMode>> {
  const rows = await db.select().from(notificationSetting).where(eq(notificationSetting.userId, userId));
  const out = {} as Record<NotificationType, NotifyMode>;
  for (const t of NOTIFICATION_TYPES) out[t] = rows.find((r) => r.type === t)?.mode ?? defaultMode(t);
  return out;
}

const modesInput = z.partialRecord(z.enum(NOTIFICATION_TYPES), z.enum(NOTIFY_MODES));

export async function setAlertModes(actor: Actor, input: unknown) {
  const v = parse(modesInput, input);
  await db.transaction(async (tx) => {
    for (const [type, mode] of Object.entries(v)) {
      await tx.insert(notificationSetting).values({ userId: actor.userId, type, mode: mode as NotifyMode }).onConflictDoUpdate({ target: [notificationSetting.userId, notificationSetting.type], set: { mode: mode as NotifyMode } });
    }
  });
}

const translator = (locale: string) => {
  const t = createTranslator({ locale: locale === "ka" ? "ka" : "en", messages: locale === "ka" ? ka : en });
  return Object.assign((key: string, values?: Record<string, string | number>) => t(key as never, values as never) as string, { has: (key: string) => t.has(key as never) });
};

const TELEGRAM = "https://api.telegram.org";
const telegramToken = () => process.env.TELEGRAM_BOT_TOKEN || null;

async function telegram(method: string, body: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown }> {
  const token = telegramToken();
  if (!token) return { ok: false };
  try {
    const res = await fetch(`${TELEGRAM}/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return (await res.json()) as { ok: boolean; result?: unknown };
  } catch {
    // never log the address: it contains the bot token
    return { ok: false };
  }
}

type Recipient = { id: string; email: string; locale: string; timeZone: string; telegramChatId: string | null };

/** Telegram when the person connected it, and always email (which lands in the outbox when no mail server is set). */
async function send(to: Recipient, subject: string, lines: string[]) {
  const base = process.env.BETTER_AUTH_URL ?? "";
  const text = lines.join("\n");
  if (to.telegramChatId && telegramToken()) await telegram("sendMessage", { chat_id: to.telegramChatId, text: `${subject}\n\n${text}`, disable_web_page_preview: true });
  await sendMail(to.email, subject, `${text}\n\n${base}/notifications`);
}

/**
 * Instant alerts: every couple of minutes. An alert is sent once (sentAt), and one that is older than a day is not sent late.
 * With delivery switched off, alerts stay inside the app and nothing here runs.
 */
export async function deliverInstant(now = new Date()): Promise<number> {
  if (!(await getSettings()).featureAlertDelivery) return 0;
  const rows = await db
    .select({ n: notification, u: { id: user.id, email: user.email, locale: user.locale, timeZone: user.timeZone, telegramChatId: user.telegramChatId, status: user.status } })
    .from(notification)
    .innerJoin(user, eq(user.id, notification.userId))
    .where(and(isNull(notification.sentAt), isNull(notification.digestAt), gt(notification.createdAt, new Date(now.getTime() - 24 * 3600000))))
    .orderBy(asc(notification.createdAt))
    .limit(500);
  let sent = 0;
  const modes = new Map<string, Record<string, NotifyMode>>();
  for (const { n, u } of rows) {
    if (u.status !== "active") continue;
    if (!modes.has(u.id)) modes.set(u.id, await getAlertModes(u.id));
    if (modes.get(u.id)![n.type] !== "instant") continue;
    const t = translator(u.locale);
    const base = process.env.BETTER_AUTH_URL ?? "";
    await send(u, "Auction Desk", [notificationText(t, n.type, n.data, u.timeZone, u.locale), ...(n.link ? [base + n.link] : [])]);
    await db.update(notification).set({ sentAt: now }).where(eq(notification.id, n.id));
    sent++;
  }
  return sent;
}

/** The daily summary: one message per person with everything set to "daily" that has not gone out yet. */
export async function deliverDaily(now = new Date()): Promise<number> {
  if (!(await getSettings()).featureAlertDelivery) return 0;
  const rows = await db
    .select({ n: notification, u: { id: user.id, email: user.email, locale: user.locale, timeZone: user.timeZone, telegramChatId: user.telegramChatId, status: user.status } })
    .from(notification)
    .innerJoin(user, eq(user.id, notification.userId))
    .where(and(isNull(notification.sentAt), isNull(notification.digestAt), gt(notification.createdAt, new Date(now.getTime() - 7 * 86400000))))
    .orderBy(asc(notification.createdAt))
    .limit(5000);
  const perUser = new Map<string, { u: Recipient; items: (typeof rows)[number]["n"][] }>();
  for (const { n, u } of rows) {
    if (u.status !== "active") continue;
    if ((await getAlertModes(u.id))[n.type as NotificationType] !== "daily") continue;
    if (!perUser.has(u.id)) perUser.set(u.id, { u, items: [] });
    perUser.get(u.id)!.items.push(n);
  }
  for (const { u, items } of perUser.values()) {
    const t = translator(u.locale);
    await send(u, t("alerts.dailySubject", { count: items.length }), items.map((n) => `• ${notificationText(t, n.type, n.data, u.timeZone, u.locale)}`));
    await db.update(notification).set({ digestAt: now }).where(inArray(notification.id, items.map((i) => i.id)));
  }
  return perUser.size;
}

// ---------------------------------------------------------------------------
// connecting Telegram
// ---------------------------------------------------------------------------

export const telegramConfigured = () => !!telegramToken();

/** A code the person sends to the bot as "/start CODE". Valid for 30 minutes. */
export async function createTelegramCode(actor: Actor): Promise<string> {
  await db.delete(telegramLink).where(eq(telegramLink.userId, actor.userId));
  const code = randomBytes(5).toString("hex").toUpperCase();
  await db.insert(telegramLink).values({ code, userId: actor.userId, expiresAt: new Date(Date.now() + 30 * 60000) });
  return code;
}

export async function disconnectTelegram(actor: Actor) {
  await db.update(user).set({ telegramChatId: null }).where(eq(user.id, actor.userId));
}

/** Reads new messages sent to the bot and connects chats whose message carries a valid code. */
export async function pollTelegram(now = new Date()): Promise<number> {
  if (!telegramToken() || !(await getSettings()).featureAlertDelivery) return 0;
  await db.delete(telegramLink).where(lt(telegramLink.expiresAt, now));
  const [pending] = await db.select({ code: telegramLink.code }).from(telegramLink).limit(1);
  if (!pending) return 0; // nobody is waiting: no call at all
  const [off] = await db.select().from(setting).where(eq(setting.key, "telegramOffset"));
  const offset = typeof (off?.value as { v?: unknown })?.v === "number" ? ((off!.value as { v: number }).v as number) : 0;
  const res = await telegram("getUpdates", { offset, timeout: 0, allowed_updates: ["message"] });
  if (!res.ok || !Array.isArray(res.result)) return 0;
  let linked = 0;
  let next = offset;
  for (const upd of res.result as { update_id: number; message?: { text?: string; chat?: { id: number; type?: string } } }[]) {
    next = Math.max(next, upd.update_id + 1);
    const m = /^\/start\s+([0-9A-F]{10})\s*$/i.exec(upd.message?.text ?? "");
    const chat = upd.message?.chat;
    if (!m || !chat || chat.type !== "private") continue;
    const [link] = await db.select().from(telegramLink).where(and(eq(telegramLink.code, m[1]!.toUpperCase()), gt(telegramLink.expiresAt, now)));
    if (!link) continue;
    await db.update(user).set({ telegramChatId: String(chat.id) }).where(eq(user.id, link.userId));
    await db.delete(telegramLink).where(eq(telegramLink.code, link.code));
    linked++;
  }
  await db.insert(setting).values({ key: "telegramOffset", value: { v: next } }).onConflictDoUpdate({ target: setting.key, set: { value: { v: next } } });
  return linked;
}
