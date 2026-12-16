import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { hasRole, isOwner, policy } from "@/server/policy";
import { getUser } from "@/server/services/users";
import { getWatchlist, officeWatchers } from "@/server/services/watch";

export default async function WatchlistPage({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  const actor = await requirePage(policy.seeLots);
  const t = await getTranslations();
  const locale = await getLocale();
  const who = (await searchParams).user;
  const userId = who ?? actor.userId;
  // someone else's list: allowed only for the owner and a manager of that person's office, otherwise "not found"
  const rows = await getWatchlist(actor, userId).catch(() => notFound());
  const other = userId !== actor.userId ? await getUser(actor, userId).catch(() => notFound()) : null;
  const canSeeOthers = isOwner(actor) || hasRole(actor, "manager");
  const people = canSeeOthers ? await officeWatchers(actor) : [];

  return (
    <>
      <PageTitle title={other ? t("watchlist.of", { name: other.name }) : t("watchlist.mine")} />
      {other ? null : <p className="text-sm text-slate-500">{t("watchlist.reminders")}</p>}
      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("watchlist.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("lots.lot")}</Th>
                <Th>{t("lots.car")}</Th>
                <Th>{t("lots.sale")}</Th>
                <Th className="text-right">{t("lots.highBid")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.lotId}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/lots/${r.lotId}`}>
                      {r.lotNumber}
                    </Link>
                    <span className="block text-xs text-slate-500">{t(`auctions.${r.auction}`)}</span>
                    {r.listed ? null : <Badge tone="amber">{t("lots.noLongerListed")}</Badge>}
                  </Td>
                  <Td>{[r.year, r.make, r.model].filter(Boolean).join(" ")}</Td>
                  <Td className="whitespace-nowrap">{r.saleAt ? dateTimeIn(r.saleAt, actor.timeZone, locale) : t("app.notSet")}</Td>
                  <Td className="text-right">{r.highBid && Number(r.highBid) > 0 ? money(r.highBid, "USD", locale) : "–"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {people.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("watchlist.office")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-wrap gap-3 text-sm">
              {people.map((p) => (
                <li key={p.id}>
                  <Link className="text-brand underline" href={`/watchlist?user=${p.id}`}>
                    {p.name}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
