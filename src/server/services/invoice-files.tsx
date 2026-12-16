import { Document, Font, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import ExcelJS from "exceljs";
import { join } from "node:path";
import { money } from "@/lib/format";
import type { getInvoice } from "./invoices";

type Invoice = Awaited<ReturnType<typeof getInvoice>>;

// Both fonts are embedded in the PDF. Noto Sans Georgian holds the Georgian letters, Noto Sans the Latin ones and digits.
const fonts = join(process.cwd(), "assets", "fonts");
let registered = false;
function registerFonts() {
  if (registered) return;
  registered = true;
  Font.register({ family: "Noto Sans", fonts: [{ src: join(fonts, "NotoSans-Regular.ttf") }, { src: join(fonts, "NotoSans-Bold.ttf"), fontWeight: 700 }] });
  Font.register({ family: "Noto Sans Georgian", fonts: [{ src: join(fonts, "NotoSansGeorgian-Regular.ttf") }, { src: join(fonts, "NotoSansGeorgian-Bold.ttf"), fontWeight: 700 }] });
  // Georgian words must not be split with a hyphen
  Font.registerHyphenationCallback((word) => [word]);
}

const TEXT = {
  en: { invoice: "Invoice", draft: "DRAFT", void: "VOID", issued: "Issue date", due: "Due date", from: "From", to: "Bill to", id: "ID number", vat: "VAT status", description: "Description", qty: "Qty", unit: "Unit price", amount: "Amount", total: "Total", paid: "Paid", balance: "Balance due", bank: "Bank details", rate: "Exchange rate", notSet: "not set", notes: "Notes" },
  ka: { invoice: "ინვოისი", draft: "მონახაზი", void: "გაუქმებული", issued: "გამოწერის თარიღი", due: "გადახდის ვადა", from: "გამყიდველი", to: "გადამხდელი", id: "საიდენტიფიკაციო ნომერი", vat: "დღგ-ის სტატუსი", description: "დასახელება", qty: "რაოდ.", unit: "ერთეულის ფასი", amount: "თანხა", total: "სულ", paid: "გადახდილია", balance: "გადასახდელი ნაშთი", bank: "საბანკო რეკვიზიტები", rate: "გაცვლითი კურსი", notSet: "არ არის მითითებული", notes: "შენიშვნები" },
} as const;

const s = StyleSheet.create({
  page: { padding: 40, fontFamily: ["Noto Sans", "Noto Sans Georgian"], fontSize: 10, color: "#111827" },
  h1: { fontSize: 20, fontWeight: 700 },
  row: { flexDirection: "row" },
  col: { flex: 1, paddingRight: 12 },
  label: { fontSize: 8, color: "#6b7280", marginBottom: 2 },
  box: { marginTop: 16 },
  th: { fontWeight: 700, fontSize: 9, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: "#111827" },
  td: { paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: "#d1d5db" },
  right: { textAlign: "right" },
  stamp: { fontSize: 14, fontWeight: 700, color: "#b91c1c" },
});

/** One <Text> per line: a line break inside a text would be drawn with a font that is not embedded. */
function Lines({ text }: { text: string }) {
  return (
    <>
      {text.split(/\r?\n/).map((line, i) => (
        <Text key={i}>{line.replace(/[\u0000-\u001f]/g, " ")}</Text>
      ))}
    </>
  );
}

/** The seller block comes from the copy saved on the invoice when it was sent; a draft shows the current settings. */
export async function invoicePdf(inv: Invoice, currentSeller: Invoice["seller"]): Promise<Buffer> {
  registerFonts();
  const t = TEXT[inv.language];
  const seller = inv.seller ?? currentSeller;
  const val = (v: string | null | undefined) => (v && v.trim() ? v : t.notSet);
  const m = (v: string) => money(v, inv.currency, inv.language);
  const w = { d: { flex: 5 }, q: { flex: 1 }, u: { flex: 2 }, a: { flex: 2 } };
  return renderToBuffer(
    <Document title={`${t.invoice} ${inv.number}`} author={seller?.legalName || "Auction Desk"}>
      <Page size="A4" style={s.page}>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <View>
            <Text style={s.h1}>
              {t.invoice} {inv.number}
            </Text>
            {inv.status !== "sent" ? <Text style={s.stamp}>{inv.status === "void" ? t.void : t.draft}</Text> : null}
          </View>
          <View>
            <Text>
              {t.issued}: {inv.issueDate}
            </Text>
            <Text>
              {t.due}: {inv.dueDate ?? t.notSet}
            </Text>
          </View>
        </View>

        <View style={[s.row, s.box]}>
          <View style={s.col}>
            <Text style={s.label}>{t.from}</Text>
            <Text style={{ fontWeight: 700 }}>{val(seller?.legalName)}</Text>
            <Text>
              {t.id}: {val(seller?.idNumber)}
            </Text>
            <Lines text={val(seller?.address)} />
            <Text>
              {t.vat}: {val(seller?.vatStatus)}
            </Text>
          </View>
          <View style={s.col}>
            <Text style={s.label}>{t.to}</Text>
            <Text style={{ fontWeight: 700 }}>{inv.buyer.company || inv.buyer.name}</Text>
            {inv.buyer.company ? <Text>{inv.buyer.name}</Text> : null}
            <Text>{inv.buyer.email}</Text>
          </View>
        </View>

        <View style={s.box}>
          <View style={s.row}>
            <Text style={[s.th, w.d]}>{t.description}</Text>
            <Text style={[s.th, w.q, s.right]}>{t.qty}</Text>
            <Text style={[s.th, w.u, s.right]}>{t.unit}</Text>
            <Text style={[s.th, w.a, s.right]}>{t.amount}</Text>
          </View>
          {inv.lines.map((l) => (
            <View style={s.row} key={l.position} wrap={false}>
              <Text style={[s.td, w.d]}>{l.description}</Text>
              <Text style={[s.td, w.q, s.right]}>{Number(l.quantity)}</Text>
              <Text style={[s.td, w.u, s.right]}>{m(l.unitPrice)}</Text>
              <Text style={[s.td, w.a, s.right]}>{m(l.amount)}</Text>
            </View>
          ))}
          <View style={[s.row, { marginTop: 6 }]}>
            <View style={w.d} />
            <View style={w.q} />
            <Text style={[w.u, s.right, { fontWeight: 700 }]}>{t.total}</Text>
            <Text style={[w.a, s.right, { fontWeight: 700 }]}>{m(inv.total)}</Text>
          </View>
          {Number(inv.paid) > 0 ? (
            <>
              <View style={s.row}>
                <Text style={[{ flex: 8 }, s.right]}>{t.paid}</Text>
                <Text style={[w.a, s.right]}>{m(inv.paid)}</Text>
              </View>
              <View style={s.row}>
                <Text style={[{ flex: 8 }, s.right, { fontWeight: 700 }]}>{t.balance}</Text>
                <Text style={[w.a, s.right, { fontWeight: 700 }]}>{m(inv.balance)}</Text>
              </View>
            </>
          ) : null}
        </View>

        <View style={s.box}>
          <Text style={s.label}>{t.bank}</Text>
          <Lines text={val(seller?.bankDetails)} />
        </View>
        {inv.exchangeRate ? (
          <Text style={{ marginTop: 10, fontSize: 8, color: "#6b7280" }}>
            {t.rate}: 1 USD = {Number(inv.exchangeRate)} GEL ({inv.exchangeRateDay})
          </Text>
        ) : null}
        {inv.notes ? (
          <View style={s.box}>
            <Text style={s.label}>{t.notes}</Text>
            <Lines text={inv.notes} />
          </View>
        ) : null}
      </Page>
    </Document>,
  );
}

export async function invoiceExcel(inv: Invoice): Promise<Buffer> {
  const t = TEXT[inv.language];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(inv.number);
  ws.addRow([`${t.invoice} ${inv.number}`]).font = { bold: true, size: 14 };
  ws.addRow([t.issued, inv.issueDate, t.due, inv.dueDate ?? ""]);
  ws.addRow([t.to, inv.buyer.company || inv.buyer.name, inv.buyer.email]);
  ws.addRow([]);
  ws.addRow([t.description, t.qty, t.unit, t.amount]).font = { bold: true };
  for (const l of inv.lines) ws.addRow([l.description, Number(l.quantity), Number(l.unitPrice), Number(l.amount)]);
  ws.addRow([t.total, "", "", Number(inv.total)]).font = { bold: true };
  ws.addRow([t.paid, "", "", Number(inv.paid)]);
  ws.addRow([t.balance, "", "", Number(inv.balance)]);
  if (inv.exchangeRate) ws.addRow([t.rate, Number(inv.exchangeRate), inv.exchangeRateDay ?? ""]);
  ws.getColumn(1).width = 60;
  for (const c of [2, 3, 4]) ws.getColumn(c).width = 16;
  for (const c of [3, 4]) ws.getColumn(c).numFmt = "#,##0.00";
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The list as a workbook, for the accountant. */
export async function invoiceListExcel(rows: { number: string; buyer: { name: string; company: string | null }; issueDate: string; dueDate: string | null; state: string; total: string; paid: string; balance: string; currency: string }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Invoices");
  ws.addRow(["Number", "Client", "Issue date", "Due date", "State", "Total", "Paid", "Balance", "Currency"]).font = { bold: true };
  for (const r of rows) ws.addRow([r.number, r.buyer.company || r.buyer.name, r.issueDate, r.dueDate ?? "", r.state, Number(r.total), Number(r.paid), Number(r.balance), r.currency]);
  ws.columns.forEach((c) => (c.width = 16));
  ws.getColumn(2).width = 32;
  for (const c of [6, 7, 8]) ws.getColumn(c).numFmt = "#,##0.00";
  return Buffer.from(await wb.xlsx.writeBuffer());
}
