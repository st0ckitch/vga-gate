import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dateTimeIn, money } from "@/lib/format";
import { requireSession } from "@/server/auth/session";
import { listQuotesForLot } from "@/server/services/quotes";

/** Full cost on the lot page. "Request a bid" is added in the next phase. */
export async function LotExtras({ lotId }: { lotId: string }) {
  const actor = await requireSession();
  const t = await getTranslations();
  const locale = await getLocale();
  const quotes = await listQuotesForLot(actor, lotId);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("calc.fullCost")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Link href={`/calculator?lot=${lotId}`} className={buttonVariants({ variant: "outline" })}>
          {t("calc.title")}
        </Link>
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
  );
}
