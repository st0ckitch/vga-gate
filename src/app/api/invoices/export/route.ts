import { download, XLSX } from "@/server/api-helpers";
import { NotFoundError } from "@/lib/errors";
import { isStaff } from "@/server/policy";
import { invoiceListExcel } from "@/server/services/invoice-files";
import { listInvoices } from "@/server/services/invoices";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const overdue = new URL(req.url).searchParams.get("filter") === "overdue";
  return download(async (actor) => {
    if (!isStaff(actor)) throw new NotFoundError();
    return { bytes: await invoiceListExcel(await listInvoices(actor, overdue ? "overdue" : "all")), type: XLSX, name: "invoices.xlsx" };
  });
}
