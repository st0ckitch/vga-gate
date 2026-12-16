import { download } from "@/server/api-helpers";
import { invoicePdf } from "@/server/services/invoice-files";
import { getInvoice } from "@/server/services/invoices";
import { getSettings } from "@/server/services/settings";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return download(async (actor) => {
    const inv = await getInvoice(actor, id); // throws "not found" for anyone who may not read it
    const s = await getSettings();
    const bytes = await invoicePdf(inv, { legalName: s.companyLegalName, idNumber: s.companyIdNumber, address: s.companyAddress, bankDetails: s.companyBankDetails, vatStatus: s.companyVatStatus });
    return { bytes, type: "application/pdf", name: `invoice-${inv.number}.pdf` };
  });
}
