import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { document } from "@/server/db/schema";
import { isStaff } from "@/server/policy";
import { readFileBytes, remoteDownloadUrl, verifySignedPath } from "@/server/storage";

/**
 * Serves a stored file. Two things are needed: a signed-in person, and a link that was issued
 * to a page they were allowed to open less than 10 minutes ago. Anything else answers "not found".
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const actor = await getActor();
  const notFound = new NextResponse("Not found", { status: 404 });
  if (!actor || (isStaff(actor) && !actor.twoFactorEnabled)) return notFound;
  if (!/^[0-9a-f-]{36}$/.test(id) || !verifySignedPath(id, url.searchParams.get("exp"), url.searchParams.get("sig"))) return notFound;
  const [doc] = await db.select().from(document).where(eq(document.id, id));
  if (!doc) return notFound;
  const remote = await remoteDownloadUrl(doc.storageKey, doc.fileName);
  if (remote) return NextResponse.redirect(remote, 302);
  const bytes = await readFileBytes(doc.storageKey).catch(() => null);
  if (!bytes) return notFound;
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": doc.contentType,
      // always a download: a stored file is never rendered inside our own pages
      "content-disposition": `attachment; filename="${doc.fileName.replace(/[^\w.\- ]/g, "_")}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
