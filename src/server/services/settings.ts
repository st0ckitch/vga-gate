import { eq } from "drizzle-orm";
import { z } from "zod";
import { ForbiddenError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db, type DbOrTx } from "../db/client";
import { setting } from "../db/schema";
import { type Actor, policy } from "../policy";
import { parse } from "./common";

/** Every setting, its type and its default. Defaults are the safe choice. */
export const SETTINGS = {
  /** May a person approve their own bid request? (section 4) */
  allowSelfApproval: z.boolean().default(false),
  /** 5.14, off by default */
  partnersEnabled: z.boolean().default(false),
  // ---- extras (Phase 6). Each one can be switched off and the rest of the app keeps working ----
  /** 5.10 AI damage estimate. Also needs ANTHROPIC_API_KEY, otherwise it stays hidden */
  featureDamageEstimate: z.boolean().default(true),
  /** 5.11 Telegram and email delivery of alerts. Off = alerts stay inside the app */
  featureAlertDelivery: z.boolean().default(true),
  /** 5.12 /api/v1 */
  featureApi: z.boolean().default(true),
  /** 5.12 outgoing webhooks */
  featureWebhooks: z.boolean().default(true),
  /** 5.13 the address-bar helper's landing page */
  featureBrowserHelper: z.boolean().default(true),
  /** 5.10 daily spending cap in USD for the damage estimate. 0 = no calls at all */
  damageDailyCapUsd: z.coerce.number().min(0).max(10000).default(5),
  /** estimates one person may ask for in a day */
  damagePerUserDaily: z.coerce.number().int().min(1).max(1000).default(20),
  /** what goes on invoices (TASK.md 13.9). Entered here, never in a file. Empty = "not set" */
  companyLegalName: z.string().max(200).default(""),
  companyIdNumber: z.string().max(60).default(""),
  companyAddress: z.string().max(400).default(""),
  companyBankDetails: z.string().max(600).default(""),
  companyVatStatus: z.string().max(200).default(""),
  /** days until an invoice is due. 0 = no due date */
  invoiceDueDays: z.coerce.number().int().min(0).max(365).default(0),
  // ---- automatic invoicing on a won car ----
  /** draft an invoice automatically when a car is won */
  autoInvoiceOnWin: z.boolean().default(false),
  /** also send it to the client at once (only if it has lines; otherwise it stays a draft) */
  autoInvoiceSend: z.boolean().default(false),
  /** make the automatic invoice in Georgian instead of English */
  autoInvoiceInGeorgian: z.boolean().default(false),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValues = { [K in SettingKey]: z.infer<(typeof SETTINGS)[K]> };

/** Values are stored wrapped as {"v": ...}, so that a text such as "404123456" stays a text. */
const unwrap = (stored: unknown) => (stored && typeof stored === "object" && "v" in stored ? (stored as { v: unknown }).v : stored);

/** Inside a transaction, pass it: a second connection taken while one is held can exhaust the pool under load. */
export async function getSettings(tx: DbOrTx = db): Promise<SettingValues> {
  const rows = await tx.select().from(setting);
  const stored = new Map(rows.map((r) => [r.key, unwrap(r.value)]));
  const out: Record<string, unknown> = {};
  for (const [k, schema] of Object.entries(SETTINGS)) {
    const r = schema.safeParse(stored.get(k) ?? undefined);
    out[k] = r.success ? r.data : schema.parse(undefined);
  }
  return out as SettingValues;
}

export async function setSetting<K extends SettingKey>(actor: Actor, key: K, value: unknown) {
  if (!policy.manageSettings(actor)) throw new ForbiddenError();
  if (!(key in SETTINGS)) throw new ForbiddenError();
  const v = parse(SETTINGS[key] as unknown as z.ZodType<SettingValues[K]>, value);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(setting).where(eq(setting.key, key)).for("update");
    const old = unwrap(before?.value) ?? SETTINGS[key].parse(undefined);
    if (JSON.stringify(old) === JSON.stringify(v)) return;
    await tx
      .insert(setting)
      .values({ key, value: { v } })
      .onConflictDoUpdate({ target: setting.key, set: { value: { v }, updatedAt: new Date() } });
    await logAction(tx, actor, { action: "setting.changed", entityType: "setting", entityId: key, oldValues: { value: old }, newValues: { value: v } });
  });
}

export const BOOLEAN_SETTINGS = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => typeof SETTINGS[k].parse(undefined) === "boolean");
export const TEXT_SETTINGS = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => typeof SETTINGS[k].parse(undefined) !== "boolean");
