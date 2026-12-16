/**
 * Made-up data for local work: one office and one invitation per role.
 * Needs an owner first (pnpm owner:create). Prints the invitation links.
 */
import "dotenv/config";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("The seed is for local work only");
  const { db, pool } = await import("../src/server/db/client");
  const { office, roleAssignment } = await import("../src/server/db/schema");
  const { loadActor } = await import("../src/server/auth/session");
  const { createInvitation } = await import("../src/server/services/invitations");
  const { eq } = await import("drizzle-orm");

  const [ownerRole] = await db.select().from(roleAssignment).where(eq(roleAssignment.role, "owner")).limit(1);
  if (!ownerRole) throw new Error("Create an owner first: pnpm owner:create <email>");
  const owner = (await loadActor(ownerRole.userId))!;
  const [existing] = await db.select().from(office).where(eq(office.name, "Tbilisi (demo)"));
  const o = existing ?? (await db.insert(office).values({ name: "Tbilisi (demo)" }).returning())[0]!;
  for (const role of ["manager", "bidder", "accountant", "client"] as const) {
    const email = `demo-${role}@example.test`;
    try {
      const { token } = await createInvitation(owner, { email, name: `Demo ${role}`, roles: [{ role, officeId: o.id }] });
      console.log(`${role}: ${process.env.BETTER_AUTH_URL}/invite/${token}`);
    } catch (e) {
      console.log(`${role}: skipped (${e instanceof Error ? e.message : e})`);
    }
  }
  await pool.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
