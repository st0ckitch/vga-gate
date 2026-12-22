import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { LotForm } from "../lot-form";
import { prefill } from "../prefill";

/** The browser helper can pre-fill the auction, the numbers, the link and the car. Everything is still checked when the form is saved. */
export default async function NewLotPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePage(policy.manageLots);
  const t = await getTranslations();
  const sp = await searchParams;
  const auction = AUCTIONS.find((a) => a === sp.auction);
  const clean = (v: string | string[] | undefined, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);
  return (
    <>
      <PageTitle title={t("lots.new")} />
      <Card>
        <CardContent>
          <LotForm values={{ ...prefill(sp), auction, lotNumber: clean(sp.lotNumber, /^[A-Za-z0-9-]{1,40}$/), itemId: clean(sp.itemId, /^[A-Za-z0-9-]{1,40}$/), link: clean(sp.link, /^https:\/\/[^\s"<>]{1,500}$/) }} />
        </CardContent>
      </Card>
    </>
  );
}
