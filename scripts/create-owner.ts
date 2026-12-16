/**
 * Creates the first owner. Usage: pnpm owner:create <email> "<name>"
 * The password is read from OWNER_PASSWORD or generated and printed once.
 * The owner must set up two-step login at first sign-in.
 * With --if-none it does nothing when that address already has an account (used by the release step on the server).
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";

async function main() {
  const ifNone = process.argv.includes("--if-none");
  const [email = process.env.OWNER_EMAIL, name = "Owner"] = process.argv.slice(2).filter((a) => a !== "--if-none");
  if (!email) {
    if (ifNone) return console.log("OWNER_EMAIL is not set: no owner created");
    throw new Error('Usage: pnpm owner:create <email> "<name>"');
  }
  const { auth } = await import("../src/server/auth/auth");
  const { db, pool } = await import("../src/server/db/client");
  const { account, roleAssignment, user } = await import("../src/server/db/schema");
  const { logAction } = await import("../src/server/audit/log");
  if (ifNone) {
    const { eq } = await import("drizzle-orm");
    const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase())).limit(1);
    if (existing) {
      console.log("That address already has an account: nothing to do");
      return pool.end();
    }
    if (!process.env.OWNER_PASSWORD) throw new Error("OWNER_PASSWORD is not set"); // never print a generated password into server logs
  }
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
