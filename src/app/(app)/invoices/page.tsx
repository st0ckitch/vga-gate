import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { isStaff, policy } from "@/server/policy";
import { clientBalances, listInvoices } from "@/server/services/invoices";
import { STATE_TONE } from "./state";


export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const actor = await requirePage(policy.seeInvoices);
  const t = await getTranslations();
  const locale = await getLocale();
  const staff = isStaff(actor);
  const filter = (await searchParams).filter === "overdue" ? "overdue" : "all";
  const rows = await listInvoices(actor, filter);
  const balances = staff && (policy.seeReports(actor) || policy.canInvoice(actor)) ? await clientBalances(actor) : [];
  const tab = (key: "all" | "overdue") => (
    <Link href={`/invoices?filter=${key}`} className={`rounded px-2 py-1 text-sm ${filter === key ? "bg-slate-200 font-semibold" : "hover:bg-slate-100"}`}>
      {t(`invoices.${key}`)}
    </Link>
  );
  return (
    <>
      <PageTitle title={t("invoices.title")}>
        {staff ? (
          <a className="text-sm text-brand underline" href={`/api/invoices/export?filter=${filter}`}>
            {t("invoices.exportList")}
          </a>
        ) : null}
      </PageTitle>
      <nav className="flex gap-2">
        {tab("all")}
        {tab("overdue")}
      </nav>
      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("invoices.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("invoices.number")}</Th>
                <Th>{t("invoices.client")}</Th>
                <Th>{t("invoices.issued")}</Th>
                <Th>{t("invoices.due")}</Th>
                <Th className="text-right">{t("invoices.total")}</Th>
                <Th className="text-right">{t("invoices.balance")}</Th>
                <Th>{t("invoices.state")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/invoices/${r.id}`}>
                      {r.number}
                    </Link>
                  </Td>
                  <Td>{r.buyer.company || r.buyer.name}</Td>
                  <Td>{r.issueDate}</Td>
                  <Td>{r.dueDate ?? t("app.notSet")}</Td>
                  <Td className="whitespace-nowrap text-right">{money(r.total, r.currency, locale)}</Td>
                  <Td className="whitespace-nowrap text-right">{r.status === "sent" ? money(r.balance, r.currency, locale) : ""}</Td>
                  <Td>
                    <Badge tone={STATE_TONE[r.state]}>{t(`invoices.s_${r.state}`)}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {balances.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("invoices.balances")}</CardTitle>
          </CardHeader>
          <Table data-testid="balances">
            <thead>
              <tr>
                <Th>{t("invoices.client")}</Th>
                <Th>{t("invoices.invoices")}</Th>
                <Th className="text-right">{t("invoices.invoiced")}</Th>
                <Th className="text-right">{t("invoices.paid")}</Th>
                <Th className="text-right">{t("invoices.balance")}</Th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.clientId}>
                  <Td>{b.name}</Td>
                  <Td>{b.invoices}</Td>
                  <Td className="whitespace-nowrap text-right">{money(b.invoiced, "USD", locale)}</Td>
                  <Td className="whitespace-nowrap text-right">{money(b.paid, "USD", locale)}</Td>
                  <Td className="whitespace-nowrap text-right font-semibold">{money(b.balance, "USD", locale)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </>
  );
}
