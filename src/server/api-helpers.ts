import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { getActor } from "./auth/session";
import { type Actor, isStaff } from "./policy";

/** For file downloads from our own pages: a signed-in person, and for staff a finished two-step set-up. Failures are "not found". */
export async function download(build: (actor: Actor) => Promise<{ bytes: Buffer; type: string; name: string }>): Promise<NextResponse> {
  const actor = await getActor();
  const notFound = new NextResponse("Not found", { status: 404 });
  if (!actor || (isStaff(actor) && !actor.twoFactorEnabled)) return notFound;
  try {
    const f = await build(actor);
    return new NextResponse(new Uint8Array(f.bytes), {
      headers: { "content-type": f.type, "content-disposition": `attachment; filename="${f.name.replace(/[^\w.\- ]/g, "_")}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    if (e instanceof AppError) return notFound;
    console.error("download failed:", e instanceof Error ? e.message : "unknown");
    return new NextResponse("Error", { status: 500 });
  }
}

export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
