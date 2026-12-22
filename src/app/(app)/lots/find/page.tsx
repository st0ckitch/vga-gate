import { and, eq, inArray } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { parseAuctionAddress } from "@/lib/auction-links";
import { requirePage } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { lot } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { PREFILL } from "../prefill";
import { getSettings } from "@/server/services/settings";

/**
 * Where the browser helper lands. It receives the address of the tab the person was on and the details the helper
 * read from that page, finds the lot by its number, and opens our own record or a filled-in form for a new one.
 * This app does not open or fetch the auction page.
 */
export default async function FindLotPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requirePage(policy.seeLots);
  if (!(await getSettings()).featureBrowserHelper) notFound();
  const t = await getTranslations();
  const sp = await searchParams;
  const text = (k: string) => (typeof sp[k] === "string" ? sp[k].slice(0, 600) : "");
  const address = text("address");
  const extra = Object.fromEntries([...PREFILL, "lotNumber"].map((k) => [k, text(k)]).filter(([, v]) => v));
  const found = parseAuctionAddress(address);
  let number = "";
  if (found?.auction === "copart" && found.lotNumber) {
    number = found.lotNumber;
    const [l] = await db.select({ id: lot.id }).from(lot).where(and(eq(lot.auction, "copart_us"), eq(lot.lotNumber, found.lotNumber)));
    if (l) redirect(`/lots/${l.id}`);
  }
  if (found?.auction === "iaai" && found.itemId) {
    number = found.itemId;
    const [l] = await db.select({ id: lot.id }).from(lot).where(and(inArray(lot.auction, ["iaai_us", "iaai_ca"]), eq(lot.itemId, found.itemId)));
    if (l) redirect(`/lots/${l.id}`);
  }
  const addHref = found ? `/lots/new?${new URLSearchParams(found.auction === "copart" ? { ...extra, auction: "copart_us", lotNumber: number, link: address } : { ...extra, auction: "iaai_us", itemId: number, link: address })}` : "";
  return (
    <>
      <PageTitle title={t("find.title")} />
      <Card>
        <CardContent className="space-y-3 text-sm">
          <p role="status">{found ? t("find.notFound", { number }) : t("find.notRecognised")}</p>
          {found && policy.manageLots(actor) ? (
            <Link href={addHref} className={buttonVariants()}>
              {t("find.add")}
            </Link>
          ) : null}
          <p className="text-slate-500">{t("find.help")}</p>
          <Link href="/helper" className="text-brand underline">
            {t("find.get")}
          </Link>
        </CardContent>
      </Card>
    </>
  );
}
