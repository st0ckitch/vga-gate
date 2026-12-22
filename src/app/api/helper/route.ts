import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/session";
import { helperZip } from "@/server/helper-zip";
import { isStaff, policy } from "@/server/policy";
import { getSettings } from "@/server/services/settings";

/** Downloads the browser helper. Signed-in people only. */
export async function GET() {
  const actor = await getActor();
  const notFound = () => new NextResponse("Not found", { status: 404 });
  if (!actor || !policy.seeLots(actor) || (isStaff(actor) && !actor.twoFactorEnabled)) return notFound();
  if (!(await getSettings()).featureBrowserHelper) return notFound();
  const file = await helperZip(process.env.BETTER_AUTH_URL ?? "http://localhost:3000");
  return new NextResponse(new Uint8Array(file), {
    headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="auction-desk-helper.zip"', "cache-control": "no-store" },
  });
}
