import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/session";
import { isStaff } from "@/server/policy";
import { exportPriceList } from "@/server/services/price-list-excel";

/** ?version=<id> exports that version, without it the empty template. Staff only: the file holds cost prices. */
export async function GET(req: Request) {
  const actor = await getActor();
  if (!actor || !isStaff(actor) || !actor.twoFactorEnabled) return new NextResponse("Not found", { status: 404 });
  const version = new URL(req.url).searchParams.get("version");
  try {
    const file = await exportPriceList(actor, version);
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${version ? "price-list" : "price-list-template"}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
