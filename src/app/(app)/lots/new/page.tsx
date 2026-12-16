import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { LotForm } from "../lot-form";

export default async function NewLotPage() {
  await requirePage(policy.manageLots);
  const t = await getTranslations();
  return (
    <>
      <PageTitle title={t("lots.new")} />
      <Card>
        <CardContent>
          <LotForm values={{}} />
        </CardContent>
      </Card>
    </>
  );
}
