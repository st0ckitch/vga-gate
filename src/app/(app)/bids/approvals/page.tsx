import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listBids } from "@/server/services/bids";

export default async function ApprovalsPage() {
  const actor = await requirePage(policy.seeApprovals);
  const t = await getTranslations();
  const locale = await getLocale();
  const rows = await listBids(actor, "approvals");
  return (
    <>
      <PageTitle title={t("nav.approvals")} />
      {rows.length === 0 ? (
        <Card>
          <CardContent>
            <p className="text-sm text-slate-500">{t("bids.empty")}</p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/bids/${r.id}`} className="block rounded-lg border border-slate-200 bg-white p-4 hover:border-brand">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">
                    {r.lotNumber} · {[r.year, r.make, r.model].filter(Boolean).join(" ")}
                  </span>
                  <span className="text-lg font-semibold">{money(r.maxAmount, "USD", locale)}</span>
                </div>
                <p className="text-sm text-slate-600">
                  {r.requesterName} · {r.saleAt ? dateTimeIn(r.saleAt, actor.timeZone, locale) : t("bids.noSale")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
