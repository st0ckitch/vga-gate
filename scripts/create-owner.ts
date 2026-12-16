/**
 * Creates the first owner. Usage: pnpm owner:create <email> "<name>"
 * The password is read from OWNER_PASSWORD or generated and printed once.
 * The owner must set up two-step login at first sign-in.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";

async function main() {
  const [email, name = "Owner"] = process.argv.slice(2);
  if (!email) throw new Error('Usage: pnpm owner:create <email> "<name>"');
  const { auth } = await import("../src/server/auth/auth");
  const { db, pool } = await import("../src/server/db/client");
  const { account, roleAssignment, user } = await import("../src/server/db/schema");
  const { logAction } = await import("../src/server/audit/log");
  const generated = !process.env.OWNER_PASSWORD;
  const password = process.env.OWNER_PASSWORD ?? randomBytes(12).toString("base64url");
  if (password.length < 10) throw new Error("Password must have at least 10 characters");
  const hash = await (await auth.$context).password.hash(password);
  await db.transaction(async (tx) => {
    const [u] = await tx.insert(user).values({ email: email.toLowerCase(), name, emailVerified: true }).returning({ id: user.id });
    await tx.insert(account).values({ userId: u!.id, providerId: "credential", accountId: u!.id, password: hash });
    await tx.insert(roleAssignment).values({ userId: u!.id, role: "owner", officeId: null });
    await logAction(tx, null, { action: "owner.created", entityType: "user", entityId: u!.id, newValues: { email: email.toLowerCase() } });
  });
  console.log(`Owner ${email} created.`);
  if (generated) console.log(`Password (shown once): ${password}`);
  await pool.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
