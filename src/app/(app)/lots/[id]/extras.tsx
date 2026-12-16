import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dateTimeIn, money } from "@/lib/format";
import { requireSession } from "@/server/auth/session";
import { BidStatusBadge } from "@/components/bid-status";
import { lotBidQueue } from "@/server/services/bids";
import { damageAvailable } from "@/server/services/damage";
import { listQuotesForLot } from "@/server/services/quotes";

/** Full cost and bid requests on the lot page. */
export async function LotExtras({ lotId }: { lotId: string }) {
  const actor = await requireSession();
  const t = await getTranslations();
  const locale = await getLocale();
  const quotes = await listQuotesForLot(actor, lotId);
  const queue = await lotBidQueue(actor, lotId);
  const damage = await damageAvailable();
  return (
    <>
    <Card>
      <CardHeader>
        <CardTitle>{t("bids.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Link href={`/bids/new?lot=${lotId}`} className={buttonVariants()}>
          {t("bids.new")}
        </Link>
        {queue.live ? <p className="rounded-md bg-blue-50 px-3 py-2 text-blue-900">{t("bids.live")}</p> : null}
        {queue.queue.length ? (
          <ol className="space-y-1" data-testid="lot-queue">
            {queue.queue.map((q) => (
              <li key={q.position} className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500">{t("bids.position", { n: q.position })}</span>
                <BidStatusBadge status={q.status} />
                {q.own ? (
                  <Link className="text-brand underline" href={`/bids/${q.id}`}>
                    {q.requesterName} · {money(q.maxAmount, "USD", locale)}
                  </Link>
                ) : (
                  <span className="text-slate-500">{t("bids.someoneElse")}</span>
                )}
              </li>
            ))}
          </ol>
        ) : null}
      </CardContent>
    </Card>
    <Card>
      <CardHeader>
        <CardTitle>{t("calc.fullCost")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Link href={`/calculator?lot=${lotId}`} className={buttonVariants({ variant: "outline" })}>
          {t("calc.title")}
        </Link>
        {damage ? (
          <Link href={`/damage?lot=${lotId}`} className={`ml-2 ${buttonVariants({ variant: "ghost" })}`}>
            {t("damage.title")}
          </Link>
        ) : null}
        {quotes.length ? (
          <ul className="space-y-1">
            {quotes.map((q) => (
              <li key={q.id}>
                <Link className="text-brand underline" href={`/quotes/${q.id}`}>
                  {t("calc.quote")} · {t("calc.bid")} {money(q.bid, "USD", locale)} → {money(q.total, "USD", locale)}
                </Link>{" "}
                <span className="text-xs text-slate-500">{dateTimeIn(q.createdAt, actor.timeZone, locale)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
    </>
  );
}
