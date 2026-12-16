import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listPurchases } from "@/server/services/purchases";
import { markPaidAction } from "../bids/actions";

export default async function PurchasesPage() {
  const actor = await requirePage(policy.seePurchases);
  const t = await getTranslations();
  const locale = await getLocale();
  const rows = await listPurchases(actor);
  const tone = { paid: "green", due: "neutral", dueToday: "amber", overdue: "red" } as const;
  return (
    <>
      <PageTitle title={t("purchases.title")} />
      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("purchases.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("bids.lot")}</Th>
                <Th className="text-right">{t("purchases.amount")}</Th>
                <Th>{t("purchases.due")}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/purchases/${p.id}`}>
                      {p.lotNumber}
                    </Link>
                    <span className="block text-xs text-slate-500">
                      {[p.year, p.make, p.model].filter(Boolean).join(" ")}
                      {"accountLabel" in p && p.accountLabel ? ` · ${p.accountLabel}` : ""}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-right">{money(p.amount, p.currency, locale)}</Td>
                  <Td className="whitespace-nowrap">
                    {p.paymentDeadline} <Badge tone={tone[p.state]}>{t(`purchases.state_${p.state}`)}</Badge>
                  </Td>
                  <Td>
                    {p.canManage ? (
                      <ActionForm action={markPaidAction} className="space-y-1">
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="paid" value={p.paidAt ? "0" : "1"} />
                        <SubmitButton variant="outline" size="sm">
                          {p.paidAt ? t("purchases.markUnpaid") : t("purchases.markPaid")}
                        </SubmitButton>
                      </ActionForm>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
