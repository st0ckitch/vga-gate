import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { BidStatusBadge } from "@/components/bid-status";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { isStaff, policy } from "@/server/policy";
import { listBids } from "@/server/services/bids";

export default async function BidsPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const actor = await requirePage(policy.requestBid);
  const t = await getTranslations();
  const locale = await getLocale();
  const staff = isStaff(actor);
  const scope = staff && (await searchParams).scope === "office" ? "office" : "mine";
  const rows = await listBids(actor, scope);
  const tab = (key: "mine" | "office") => (
    <Link href={`/bids?scope=${key}`} className={`rounded px-2 py-1 text-sm ${scope === key ? "bg-slate-200 font-semibold" : "hover:bg-slate-100"}`}>
      {t(`bids.${key}`)}
    </Link>
  );
  return (
    <>
      <PageTitle title={t("bids.title")} />
      {staff ? (
        <nav className="flex gap-2">
          {tab("mine")}
          {tab("office")}
        </nav>
      ) : null}
      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("bids.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("bids.lot")}</Th>
                <Th>{t("bids.sale")}</Th>
                <Th className="text-right">{t("bids.amount")}</Th>
                <Th>{t("bids.status")}</Th>
                {scope === "office" ? <Th>{t("bids.requester")}</Th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/bids/${r.id}`}>
                      {r.lotNumber}
                    </Link>
                    <span className="block text-xs text-slate-500">{[r.year, r.make, r.model].filter(Boolean).join(" ")}</span>
                  </Td>
                  <Td className="whitespace-nowrap">{r.saleAt ? dateTimeIn(r.saleAt, actor.timeZone, locale) : t("bids.noSale")}</Td>
                  <Td className="whitespace-nowrap text-right">{money(r.maxAmount, "USD", locale)}</Td>
                  <Td>
                    <BidStatusBadge status={r.status} over={r.overLimit} />
                  </Td>
                  {scope === "office" ? <Td>{r.requesterName}</Td> : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
