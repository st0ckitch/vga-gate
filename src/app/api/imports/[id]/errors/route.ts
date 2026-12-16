import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/session";
import { isStaff } from "@/server/policy";
import { importErrorsCsv } from "@/server/services/imports";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor || (isStaff(actor) && !actor.twoFactorEnabled)) return new NextResponse("Not found", { status: 404 });
  try {
    const csv = await importErrorsCsv(actor, (await params).id);
    return new NextResponse("﻿" + csv, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="bad-rows.csv"', "cache-control": "no-store" },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
