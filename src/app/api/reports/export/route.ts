import { download, XLSX } from "@/server/api-helpers";
import { report, reportExcel } from "@/server/services/reports";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return download(async (actor) => {
    const r = await report(actor, { group: q.get("group") ?? "month", from: q.get("from") ?? "", to: q.get("to") ?? "" });
    return { bytes: await reportExcel(r), type: XLSX, name: `report-${r.group}-${r.from}-${r.to}.xlsx` };
  });
}
