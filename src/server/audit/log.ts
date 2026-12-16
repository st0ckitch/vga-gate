import type { DbOrTx } from "../db/client";
import { actionLog } from "../db/schema";

export type AuditActor = { userId: string; name: string } | null;

export type AuditEntry = {
  action: string;
  entityType: string;
  entityId?: string | null;
  officeId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  note?: string | null;
  ip?: string | null;
};

/** Field names that must never reach the log, whatever the caller passes. */
const FORBIDDEN = /buyer.?number(?!hint|changed)|password|secret|token|cookie/i;

function scrub(v: Record<string, unknown> | null | undefined) {
  if (!v) return null;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) out[k] = FORBIDDEN.test(k) ? "[hidden]" : val;
  return out;
}

/** Keeps only the keys whose value changed. */
export function diff<T extends Record<string, unknown>>(before: T, after: T) {
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) {
      oldValues[k] = before[k] ?? null;
      newValues[k] = after[k] ?? null;
    }
  }
  return { oldValues, newValues, changed: Object.keys(newValues).length > 0 };
}

/** Call with the same transaction as the change itself. */
export async function logAction(tx: DbOrTx, actor: AuditActor, e: AuditEntry) {
  await tx.insert(actionLog).values({
    actorId: actor?.userId ?? null,
    actorName: actor?.name ?? "system",
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    officeId: e.officeId ?? null,
    oldValues: scrub(e.oldValues),
    newValues: scrub(e.newValues),
    note: e.note ?? null,
    ip: e.ip ?? null,
  });
}
