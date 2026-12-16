import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { auctionLotUrl } from "@/lib/auction-links";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { enqueue } from "@/server/jobs";
import { policy } from "@/server/policy";
import { getLot } from "@/server/services/lots";
import { getCachedDecode } from "@/server/services/vin";
import { isWatching } from "@/server/services/watch";
import { watchAction } from "../actions";
import { LotExtras } from "./extras";

export default async function LotPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.seeLots);
  const { id } = await params;
  const data = await getLot(actor, id).catch(() => notFound());
  const { lot: l, history, snapshots, staff } = data;
  const t = await getTranslations();
  const locale = await getLocale();
  const [watching, vin] = await Promise.all([isWatching(actor, l.id), getCachedDecode(l.vin, l.year)]);
  // decoding happens in the background. The page never waits for it.
  if (l.vin && (vin.state === "pending" || (vin.state === "failed" && (!vin.retryAt || vin.retryAt <= new Date())))) {
    void enqueue("vin-decode", { vin: l.vin, year: l.year }, { singletonKey: `vin:${l.vin}` }).catch(() => {});
  }
  const url = auctionLotUrl(l);
  const ns = <span className="text-slate-400">{t("app.notSet")}</span>;
  const steering = l.steering ? t(`lots.${l.steering}`) : null;
  const rows: [string, React.ReactNode][] = [
    [t("lots.vin"), l.vin ? <span className="font-mono">{l.vin}</span> : null],
    [t("lots.year"), l.year],
    [t("lots.make"), l.make],
    [t("lots.model"), [l.model, l.trim].filter(Boolean).join(" ") || null],
    [t("lots.engineCc"), l.engineCc ? `${l.engineCc.toLocaleString("en")}${l.engineText ? ` (${l.engineText})` : ""}` : l.engineText],
    [t("lots.fuel"), l.fuel],
    [t("lots.steering"), steering],
    [t("lots.drive"), l.drive],
    [t("lots.transmission"), l.transmission],
    [t("lots.color"), l.color],
    [t("lots.odometer"), l.odometer?.toLocaleString("en")],
    [t("lots.keys"), l.keys === null ? null : l.keys ? t("app.yes") : t("app.no")],
    [t("lots.runAndDrive"), l.runAndDrive],
    [t("lots.damage"), l.primaryDamage],
    [t("lots.secondaryDamage"), l.secondaryDamage],
    [t("lots.titleType"), [l.titleType, l.titleState].filter(Boolean).join(" · ") || null],
    [t("lots.state"), l.state],
    [t("lots.yard"), l.yardName],
    [t("lots.saleStatus"), l.saleStatus],
    [t("lots.highBid"), l.highBid ? money(l.highBid, l.currency, locale) : null],
    [t("lots.buyNow"), l.buyNow && Number(l.buyNow) > 0 ? money(l.buyNow, l.currency, locale) : null],
    [t("lots.estRetail"), l.estRetail ? money(l.estRetail, l.currency, locale) : null],
    [t("lots.source"), t(`lots.source_${l.source}`)],
  ];
  if (staff && "notes" in l) {
    // shown only when the member file had such columns and filled them
    if (l.seller) rows.push([t("lots.seller"), l.seller]);
    if (l.sellerMinimum) rows.push([t("lots.sellerMinimum"), money(l.sellerMinimum, l.currency, locale)]);
    rows.push([t("lots.notes"), l.notes]);
  }

  return (
    <>
      <PageTitle title={`${t("lots.lot")} ${l.lotNumber}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="blue">{t(`auctions.${l.auction}`)}</Badge>
          {l.itemId ? <Badge>ID {l.itemId}</Badge> : null}
          {l.listed ? null : <Badge tone="amber">{t("lots.noLongerListed")}</Badge>}
        </div>
      </PageTitle>
      <p className="text-lg">{[l.year, l.make, l.model].filter(Boolean).join(" ")}</p>

      <div className="flex flex-wrap gap-2">
        <form action={watchAction}>
          <input type="hidden" name="lotId" value={l.id} />
          <input type="hidden" name="on" value={watching ? "0" : "1"} />
          <Button variant={watching ? "outline" : "default"}>{watching ? t("lots.unwatch") : t("lots.watch")}</Button>
        </form>
        {url ? (
          // a plain link: the person opens the auction site themselves, in their own browser session
          <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
            {t("lots.openOnAuction")} ↗
          </a>
        ) : (
          <span className="self-center text-sm text-slate-500">{t("lots.noLink")}</span>
        )}
        {staff && l.source === "manual" ? (
          <Link href={`/lots/${l.id}/edit`} className={buttonVariants({ variant: "ghost" })}>
            {t("lots.edit")}
          </Link>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("lots.saleTime")}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {l.saleAt ? (
            <>
              <p className="text-base font-medium">
                {dateTimeIn(l.saleAt, actor.timeZone, locale)} <span className="text-sm font-normal text-slate-500">({t("lots.yourTime")}, {actor.timeZone})</span>
              </p>
              {l.saleTimeZone ? (
                <p className="text-slate-600">
                  {dateTimeIn(l.saleAt, l.saleTimeZone, locale)} ({l.saleTimeZone})
                </p>
              ) : null}
              {l.saleTimeText ? <p className="text-xs text-slate-500">{t("lots.saleOriginal", { text: l.saleTimeText })}</p> : null}
            </>
          ) : (
            ns
          )}
        </CardContent>
      </Card>

      <LotExtras lotId={l.id} />

      <Card>
        <CardHeader>
          <CardTitle>{t("lots.details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-slate-100 pb-1">
                <dt className="text-slate-500">{k}</dt>
                <dd className="text-right">{v === null || v === undefined || v === "" ? ns : v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("lots.vinData")}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {vin.state === "ok" ? (
            <>
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {Object.entries(vin.data)
                  .filter(([k]) => !k.startsWith("Error"))
                  .map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3">
                      <dt className="text-slate-500">{k}</dt>
                      <dd className="text-right">{v}</dd>
                    </div>
                  ))}
              </dl>
              <p className="mt-2 text-xs text-slate-500">{t("lots.vinSource")}</p>
            </>
          ) : (
            <p className="text-slate-500">{vin.state === "pending" ? t("lots.vinPending") : vin.state === "failed" ? t("lots.vinFailed") : t("lots.vinNone")}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {t("lots.history")} <span className="text-sm font-normal text-slate-500">· {t("lots.historySource")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm" data-testid="history">
          {history === null ? (
            <p className="text-slate-500">{l.vin?.includes("*") ? t("lots.historyHidden") : t("lots.vinNone")}</p>
          ) : (
            <>
              <p>
                {t("lots.historyCount", { count: history.listings.length })}
                {history.lastHighBid ? ` · ${t("lots.lastHighBid", { amount: money(history.lastHighBid, l.currency, locale) })}` : ""}
              </p>
              {history.listings.length <= 1 ? <p className="text-slate-500">{t("lots.historyEmpty")}</p> : null}
              <ol className="space-y-2 border-l-2 border-slate-200 pl-4">
                {history.listings.map((h, i) => (
                  <li key={i}>
                    <span className="font-medium">{h.saleAt ? dateTimeIn(h.saleAt, actor.timeZone, locale) : t("app.notSet")}</span>
                    {" · "}
                    {h.current ? (
                      <>
                        {t(`auctions.${h.auction}`)} {h.lotNumber} <Badge tone="blue">{t("lots.thisListing")}</Badge>
                      </>
                    ) : (
                      <Link className="text-brand underline" href={`/lots/${h.lotId}`}>
                        {t(`auctions.${h.auction}`)} {h.lotNumber}
                      </Link>
                    )}
                    {h.highBid && Number(h.highBid) > 0 ? ` · ${t("lots.highBid")}: ${money(h.highBid, l.currency, locale)}` : ""}
                    {h.saleStatus ? ` · ${h.saleStatus}` : ""}
                  </li>
                ))}
              </ol>
            </>
          )}
          {snapshots.length > 1 ? (
            <details>
              <summary className="cursor-pointer text-brand">{t("lots.changes")}</summary>
              <Table>
                <thead>
                  <tr>
                    <Th>{t("lots.recordedAt")}</Th>
                    <Th>{t("lots.sale")}</Th>
                    <Th>{t("lots.highBid")}</Th>
                    <Th>{t("lots.buyNow")}</Th>
                    <Th>{t("lots.saleStatus")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map((s) => (
                    <tr key={s.id}>
                      <Td>{dateTimeIn(s.at, actor.timeZone, locale)}</Td>
                      <Td>{s.saleAt ? dateTimeIn(s.saleAt, actor.timeZone, locale) : ""}</Td>
                      <Td>{s.highBid ? money(s.highBid, l.currency, locale) : ""}</Td>
                      <Td>{s.buyNow ? money(s.buyNow, l.currency, locale) : ""}</Td>
                      <Td>{s.saleStatus}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </details>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
