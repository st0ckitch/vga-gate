import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { AppError } from "@/lib/errors";
import { getActor } from "@/server/auth/session";
import { isStaff } from "@/server/policy";
import { receiveUpload } from "@/server/services/imports";

export const runtime = "nodejs";
export const maxDuration = 300;

/** The file is the raw request body and goes straight to disk: a 100 MB file never sits in memory. */
export async function POST(req: Request) {
  const actor = await getActor();
  if (!actor || (isStaff(actor) && !actor.twoFactorEnabled)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // same-origin only: a form on another site cannot post here with the user's cookie
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const t = await getTranslations("errors");
  const name = new URL(req.url).searchParams.get("name") ?? "upload.csv";
  if (!req.body) return NextResponse.json({ error: t("notCsv") }, { status: 400 });
  try {
    const { id } = await receiveUpload(actor, name, req.body);
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: t.has(e.code) ? t(e.code, e.params) : t("unexpected") }, { status: e.code === "forbidden" ? 404 : 400 });
    console.error("upload failed:", e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: t("unexpected") }, { status: 500 });
  }
}
