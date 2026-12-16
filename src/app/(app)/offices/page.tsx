import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listOffices } from "@/server/services/users";
import { createOfficeAction } from "../users/actions";

export default async function OfficesPage() {
  await requirePage(policy.seeOffices);
  const t = await getTranslations();
  const offices = await listOffices();
  return (
    <>
      <PageTitle title={t("offices.title")} />
      <Card>
        {offices.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("offices.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("offices.name")}</Th>
                <Th>{t("offices.timeZone")}</Th>
              </tr>
            </thead>
            <tbody>
              {offices.map((o) => (
                <tr key={o.id}>
                  <Td>{o.name}</Td>
                  <Td>{o.timeZone}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("offices.add")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={createOfficeAction} resetOnSuccess>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("offices.name")} htmlFor="name">
                <Input id="name" name="name" required maxLength={100} />
              </Field>
              <Field label={t("offices.timeZone")} htmlFor="timeZone">
                <Input id="timeZone" name="timeZone" defaultValue="Asia/Tbilisi" required />
              </Field>
            </div>
            <SubmitButton>{t("app.add")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
