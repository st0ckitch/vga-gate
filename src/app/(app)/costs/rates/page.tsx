import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listRates, today } from "@/server/services/cost-tables";
import { setRateAction } from "../actions";

export default async function RatesPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const rates = await listRates(actor);
  return (
    <>
      <PageTitle title={t("costs.rates")} />
      <p className="text-sm text-slate-600">{t("costs.ratesHelp")}</p>
      <Card>
        {rates.length === 0 ? (
          <CardContent>
            <p className="text-sm text-amber-800">{t("costs.noRates")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("costs.day")}</Th>
                <Th>{t("costs.rate")}</Th>
                <Th>{t("costs.source")}</Th>
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id}>
                  <Td>{r.day}</Td>
                  <Td>{Number(r.rate)}</Td>
                  <Td>{t(`costs.src_${r.source}`)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {policy.manageCostTables(actor) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("costs.setRate")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={setRateAction} className="flex flex-wrap items-end gap-3 space-y-0">
              <Field label={t("costs.day")} htmlFor="day">
                <Input id="day" name="day" type="date" defaultValue={today()} required />
              </Field>
              <Field label={t("costs.rate")} htmlFor="rate">
                <Input id="rate" name="rate" inputMode="decimal" required />
              </Field>
              <SubmitButton>{t("app.save")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
