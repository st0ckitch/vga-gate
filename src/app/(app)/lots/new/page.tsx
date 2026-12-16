import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { LotForm } from "../lot-form";

/** The browser helper can pre-fill auction, numbers and link. Everything is still checked when the form is saved. */
export default async function NewLotPage({ searchParams }: { searchParams: Promise<{ auction?: string; lotNumber?: string; itemId?: string; link?: string }> }) {
  await requirePage(policy.manageLots);
  const t = await getTranslations();
  const sp = await searchParams;
  const auction = AUCTIONS.find((a) => a === sp.auction);
  const clean = (v: string | undefined, re: RegExp) => (v && re.test(v) ? v : undefined);
  return (
    <>
      <PageTitle title={t("lots.new")} />
      <Card>
        <CardContent>
          <LotForm values={{ auction, lotNumber: clean(sp.lotNumber, /^[A-Za-z0-9-]{1,40}$/), itemId: clean(sp.itemId, /^[A-Za-z0-9-]{1,40}$/), link: clean(sp.link, /^https:\/\/[^\s"<>]{1,500}$/) }} />
        </CardContent>
      </Card>
    </>
  );
}
