import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { BidStatusBadge } from "@/components/bid-status";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { auctionLotUrl } from "@/lib/auction-links";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listBids } from "@/server/services/bids";

/** The bidder's to-do list. Built for a phone: one card per bid, big targets, sorted by sale time. */
export default async function TodoPage() {
  const actor = await requirePage(policy.seeBidderList);
  const t = await getTranslations();
  const locale = await getLocale();
  const rows = await listBids(actor, "todo");
  return (
    <>
      <PageTitle title={t("bids.todoTitle")} />
      <p className="text-sm text-slate-600">{t("bids.todoHelp")}</p>
      {rows.length === 0 ? (
        <Card>
          <CardContent>
            <p className="text-sm text-slate-500">{t("bids.todoEmpty")}</p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3" data-testid="todo">
          {rows.map((r) => {
            const url = auctionLotUrl({ auction: r.auction, lotNumber: r.lotNumber, link: r.link });
            return (
              <li key={r.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-600">{r.saleAt ? dateTimeIn(r.saleAt, actor.timeZone, locale) : t("bids.noSale")}</span>
                  <BidStatusBadge status={r.status} over={r.overLimit} />
                </div>
                <p className="mt-1 text-base font-semibold">
                  {r.lotNumber} · {[r.year, r.make, r.model].filter(Boolean).join(" ")}
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  {t("bids.approvedMax")}: <span className="text-xl font-bold text-slate-900">{money(r.maxAmount, "USD", locale)}</span>
                </p>
                <p className="text-sm text-slate-600">
                  {t("bids.account")}: {"accountLabel" in r ? r.accountLabel : ""} · {t(`bidTypes.${r.bidType}`)}
                </p>
                {r.note ? <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-sm">{r.note}</p> : null}
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "lg" })}>
                      {t("bids.open")} ↗
                    </a>
                  ) : null}
                  <Link href={`/bids/${r.id}`} className={buttonVariants({ size: "lg" })}>
                    {r.status === "approved" ? t("bids.recordPlaced") : t("bids.finalPrice")}
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
