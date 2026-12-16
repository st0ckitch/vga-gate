import { and, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { ForbiddenError } from "@/lib/errors";
import { db } from "../db/client";
import { actionLog } from "../db/schema";
import { type Actor, officeScope, policy } from "../policy";

export const LOG_PAGE = 50;

export async function listLog(actor: Actor, filter: { entityType?: string; action?: string; before?: number } = {}) {
  if (!policy.seeLog(actor)) throw new ForbiddenError();
  const scope = officeScope(actor, "manager");
  if (scope !== null && scope.length === 0) return [];
  const where: SQL[] = [];
  if (scope) where.push(inArray(actionLog.officeId, scope));
  if (filter.entityType) where.push(eq(actionLog.entityType, filter.entityType));
  if (filter.action) where.push(eq(actionLog.action, filter.action));
  if (filter.before) where.push(lt(actionLog.id, filter.before));
  return db
    .select()
    .from(actionLog)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(actionLog.id))
    .limit(LOG_PAGE);
}
