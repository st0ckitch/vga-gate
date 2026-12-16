import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { customsOn, listFeeTables, listPriceLists, rateOn, today } from "@/server/services/cost-tables";

export default async function CostsPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const [fees, lists, customs, rate] = await Promise.all([listFeeTables(actor), listPriceLists(actor), customsOn("GE", today()), rateOn(today())]);
  const items: [string, string, React.ReactNode][] = [
    ["/costs/fees", t("costs.fees"), fees.length ? <Badge tone="green">{fees.length}</Badge> : <Badge tone="amber">{t("app.notSet")}</Badge>],
    ["/costs/price-lists", t("costs.priceLists"), lists.length ? <Badge tone="green">{lists.length}</Badge> : <Badge tone="amber">{t("app.notSet")}</Badge>],
    ["/costs/customs", t("costs.customs"), customs?.confirmedAt ? <Badge tone="green">{t("costs.confirmed")}</Badge> : <Badge tone="red">{t("costs.unconfirmed")}</Badge>],
    ["/costs/titles", t("costs.titles"), null],
    ["/costs/rates", t("costs.rates"), rate ? <Badge tone="green">{Number(rate.rate)}</Badge> : <Badge tone="amber">{t("app.notSet")}</Badge>],
  ];
  return (
    <>
      <PageTitle title={t("costs.title")} />
      <p className="text-sm text-slate-600">{t("costs.intro")}</p>
      {policy.manageCostTables(actor) ? null : <p className="text-sm text-slate-500">{t("costs.readOnly")}</p>}
      <Card>
        <CardContent>
          <ul className="divide-y divide-slate-100">
            {items.map(([href, label, badge]) => (
              <li key={href} className="flex items-center justify-between py-3">
                <Link className="font-medium text-brand underline" href={href}>
                  {label}
                </Link>
                {badge}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
