import { eq } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { db, type DbOrTx } from "../db/client";
import { ROLES, roleAssignment } from "../db/schema";
import type { ActorRole, TargetUser } from "../policy";

export const uuid = z.string().uuid();

export const roleInput = z.object({ role: z.enum(ROLES), officeId: uuid.nullable() });
export const rolesInput = z.array(roleInput).min(1).max(20);

export async function loadTarget(userId: string, tx: DbOrTx = db): Promise<TargetUser> {
  const roles: ActorRole[] = await tx
    .select({ role: roleAssignment.role, officeId: roleAssignment.officeId })
    .from(roleAssignment)
    .where(eq(roleAssignment.userId, userId));
  return { userId, roles };
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new AppError("invalid", { field: first?.path.join(".") ?? "" });
  }
  return r.data;
}

/** "" or undefined from a form becomes null */
export const emptyToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
