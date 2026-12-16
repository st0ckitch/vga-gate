import { download, XLSX } from "@/server/api-helpers";
import { invoiceExcel } from "@/server/services/invoice-files";
import { getInvoice } from "@/server/services/invoices";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return download(async (actor) => {
    const inv = await getInvoice(actor, id);
    return { bytes: await invoiceExcel(inv), type: XLSX, name: `invoice-${inv.number}.xlsx` };
  });
}
