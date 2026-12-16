import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getLot } from "@/server/services/lots";
import { LotForm } from "../../lot-form";

export default async function EditLotPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.manageLots);
  const t = await getTranslations();
  const { lot } = await getLot(actor, (await params).id).catch(() => notFound());
  return (
    <>
      <PageTitle title={t("lots.edit")} />
      <Card>
        <CardContent>
          <LotForm values={lot} />
        </CardContent>
      </Card>
    </>
  );
}
