import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { today } from "@/server/services/cost-tables";
import { getInvoice } from "@/server/services/invoices";
import { paymentAction, saveInvoiceAction, sendInvoiceAction, voidInvoiceAction } from "../actions";
import { STATE_TONE } from "../state";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.seeInvoices);
  const inv = await getInvoice(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  const locale = await getLocale();
  const m = (v: string) => money(v, inv.currency, locale);
  const draft = inv.status === "draft";
  const linesText = inv.lines.map((l) => `${l.description}; ${Number(l.quantity)}; ${Number(l.unitPrice)}`).join("\n");

  return (
    <>
      <PageTitle title={`${t("purchases.invoice")} ${inv.number}`}>
        <Badge tone={STATE_TONE[inv.state]}>{t(`invoices.s_${inv.state}`)}</Badge>
      </PageTitle>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/invoices/${inv.id}/pdf`}>
          {t("invoices.pdf")}
        </a>
        <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/invoices/${inv.id}/excel`}>
          {t("invoices.excel")}
        </a>
        {inv.purchaseId ? (
          <Link className="text-brand underline" href={`/purchases/${inv.purchaseId}`}>
            {t("invoices.purchase")}
          </Link>
        ) : null}
        <span className="text-slate-600">
          {inv.buyer.company || inv.buyer.name} · {t("invoices.issued")} {inv.issueDate} · {t("invoices.due")} {inv.dueDate ?? t("app.notSet")}
        </span>
      </div>
      {inv.status === "void" ? <p role="status" className="rounded-md bg-slate-100 px-3 py-2 text-sm">{t("invoices.voided", { reason: inv.voidReason ?? "" })}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("invoices.lines")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Table data-testid="invoice-lines">
            <thead>
              <tr>
                <Th>{t("invoices.description")}</Th>
                <Th className="text-right">{t("invoices.qty")}</Th>
                <Th className="text-right">{t("invoices.unitPrice")}</Th>
                <Th className="text-right">{t("invoices.lineAmount")}</Th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.position}>
                  <Td>{l.description}</Td>
                  <Td className="text-right">{Number(l.quantity)}</Td>
                  <Td className="whitespace-nowrap text-right">{m(l.unitPrice)}</Td>
                  <Td className="whitespace-nowrap text-right">{m(l.amount)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold" data-testid="invoice-total">
                <Td colSpan={3} className="text-right">{t("invoices.total")}</Td>
                <Td className="whitespace-nowrap text-right">{m(inv.total)}</Td>
              </tr>
              {inv.status === "sent" ? (
                <>
                  <tr>
                    <Td colSpan={3} className="text-right">{t("invoices.paid")}</Td>
                    <Td className="whitespace-nowrap text-right">{m(inv.paid)}</Td>
                  </tr>
                  <tr className="font-semibold" data-testid="invoice-balance">
                    <Td colSpan={3} className="text-right">{t("invoices.balance")}</Td>
                    <Td className="whitespace-nowrap text-right">{m(inv.balance)}</Td>
                  </tr>
                </>
              ) : null}
            </tfoot>
          </Table>
          <p className="text-xs text-slate-500">{inv.exchangeRate ? t("invoices.rate", { rate: Number(inv.exchangeRate), day: inv.exchangeRateDay ?? "" }) : t("invoices.noRate")}</p>
          {inv.notes ? <p className="rounded-md bg-slate-50 px-3 py-2 text-sm">{inv.notes}</p> : null}
        </CardContent>
      </Card>

      {inv.canManage && draft ? (
        <Card>
          <CardContent className="space-y-4">
            <ActionForm action={saveInvoiceAction}>
              <input type="hidden" name="id" value={inv.id} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("invoices.language")} htmlFor="language">
                  <Select id="language" name="language" defaultValue={inv.language}>
                    <option value="en">English</option>
                    <option value="ka">ქართული</option>
                  </Select>
                </Field>
                <Field label={t("invoices.issued")} htmlFor="issueDate">
                  <Input id="issueDate" name="issueDate" type="date" defaultValue={inv.issueDate} required />
                </Field>
                <Field label={t("invoices.due")} htmlFor="dueDate">
                  <Input id="dueDate" name="dueDate" type="date" defaultValue={inv.dueDate ?? ""} />
                </Field>
              </div>
              <Field label={t("invoices.lines")} hint={t("invoices.linesHelp")} htmlFor="lines">
                <Textarea id="lines" name="lines" rows={Math.max(4, inv.lines.length + 1)} className="font-mono" defaultValue={linesText} required />
              </Field>
              <Field label={t("invoices.notes")} htmlFor="notes">
                <Textarea id="notes" name="notes" defaultValue={inv.notes ?? ""} maxLength={2000} />
              </Field>
              <SubmitButton variant="outline">{t("invoices.save")}</SubmitButton>
            </ActionForm>
            <ActionForm action={sendInvoiceAction} className="space-y-2 border-t border-slate-100 pt-4">
              <input type="hidden" name="id" value={inv.id} />
              <SubmitButton>{t("invoices.send")}</SubmitButton>
              <Hint>{t("invoices.sendHelp")}</Hint>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}

      {inv.status === "sent" ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("invoices.payments")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {inv.payments.length === 0 ? (
              <p className="text-sm text-slate-500">{t("invoices.noPayments")}</p>
            ) : (
              <ul className="space-y-1 text-sm" data-testid="payments">
                {inv.payments.map((p) => (
                  <li key={p.id}>
                    {p.paidOn} · <span className="font-medium">{m(p.amount)}</span>
                    {p.method ? ` · ${p.method}` : ""}
                    {p.note ? ` · ${p.note}` : ""}
                    {p.proofs.map((d) => (
                      <a key={d.id} className="ml-2 text-brand underline" href={d.url}>
                        {t("invoices.proofFile")}: {d.fileName}
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {inv.canManage && inv.state !== "paid" ? (
              <ActionForm action={paymentAction} className="space-y-3 border-t border-slate-100 pt-4" resetOnSuccess>
                <input type="hidden" name="id" value={inv.id} />
                <p className="text-sm font-medium">{t("invoices.recordPayment")}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t("purchases.amount")} htmlFor="amount">
                    <Input id="amount" name="amount" inputMode="decimal" required />
                  </Field>
                  <Field label={t("invoices.paidOn")} htmlFor="paidOn">
                    <Input id="paidOn" name="paidOn" type="date" defaultValue={today()} required />
                  </Field>
                  <Field label={t("invoices.method")} htmlFor="method">
                    <Input id="method" name="method" maxLength={60} />
                  </Field>
                </div>
                <Field label={t("invoices.payNote")} htmlFor="note">
                  <Input id="note" name="note" maxLength={300} />
                </Field>
                <Field label={t("invoices.proof")} htmlFor="proof">
                  <input id="proof" name="proof" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" className="text-sm" />
                </Field>
                <SubmitButton>{t("invoices.recordPayment")}</SubmitButton>
              </ActionForm>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {inv.canManage && inv.status !== "void" ? (
        <Card>
          <CardContent>
            <ActionForm action={voidInvoiceAction}>
              <input type="hidden" name="id" value={inv.id} />
              <Field label={t("invoices.voidReason")} htmlFor="reason">
                <Input id="reason" name="reason" required minLength={3} maxLength={500} />
              </Field>
              <SubmitButton variant="destructive" size="sm">
                {t("invoices.void")}
              </SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
