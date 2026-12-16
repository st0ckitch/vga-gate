import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CostBreakdown } from "@/components/cost-breakdown";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { dateTimeIn } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getQuote } from "@/server/services/quotes";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.useCalculator);
  const q = await getQuote(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  const locale = await getLocale();
  return (
    <>
      <PageTitle title={t("calc.quote")} />
      <p className="text-sm text-slate-600">
        {t("calc.madeBy", { name: q.createdByName, date: dateTimeIn(q.createdAt, actor.timeZone, locale) })}
        {q.lotId ? (
          <>
            {" · "}
            <Link className="text-brand underline" href={`/lots/${q.lotId}`}>
              {t("lots.lot")}
            </Link>
          </>
        ) : null}
      </p>
      <Card>
        <CardContent className="space-y-3">
          {q.incomplete ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{t("calc.incomplete")}</p> : null}
          <CostBreakdown lines={q.lines} currency={q.currency} total={q.total} incomplete={q.incomplete} totalCost={q.totalCost} margin={q.margin} rate={q.exchangeRate} />
          <p className="text-xs text-slate-500">
            {q.exchangeRate ? t("calc.rateUsed", { rate: Number(q.exchangeRate), day: q.exchangeRateDay ?? "" }) : ""} {t("calc.quoteFrozen")}
          </p>
        </CardContent>
      </Card>
    </>
  );
}
