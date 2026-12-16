import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listOffices } from "@/server/services/users";
import { AccountForm } from "../account-form";

export default async function NewAccountPage() {
  await requirePage(policy.manageAccounts);
  const t = await getTranslations();
  const offices = await listOffices();
  return (
    <>
      <PageTitle title={t("accounts.new")} />
      <Card>
        <CardContent>{offices.length === 0 ? <p className="text-sm">{t("users.noOffices")}</p> : <AccountForm values={{}} offices={offices} />}</CardContent>
      </Card>
    </>
  );
}
