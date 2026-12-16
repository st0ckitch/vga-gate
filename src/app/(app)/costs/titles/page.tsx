import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { EXPORTABLE } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { listTitleRules, today } from "@/server/services/cost-tables";
import { saveTitleAction } from "../actions";

export default async function TitlesPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const locale = await getLocale();
  const rules = await listTitleRules(actor);
  const tone = { yes: "green", no: "red", ask: "amber" } as const;
  return (
    <>
      <PageTitle title={t("costs.titles")} />
      <p className="text-sm text-slate-600">{t("costs.titlesHelp")}</p>
      <Card>
        {rules.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("costs.noTitles")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("lots.state")}</Th>
                <Th>{t("costs.titleType")}</Th>
                <Th>{t("costs.exportable")}</Th>
                <Th>{t("costs.extraCost")}</Th>
                <Th>{t("costs.extraDays")}</Th>
                <Th>{t("costs.note")}</Th>
                <Th>{t("costs.startsOn")}</Th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <Td>{r.state}</Td>
                  <Td>{r.titleType}</Td>
                  <Td>
                    <Badge tone={tone[r.exportable]}>{t(`costs.exp_${r.exportable}`)}</Badge>
                  </Td>
                  <Td>{r.extraCost ? money(r.extraCost, "USD", locale) : ""}</Td>
                  <Td>{r.extraDays ?? ""}</Td>
                  <Td>{r.note}</Td>
                  <Td>{r.startsOn}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {policy.manageCostTables(actor) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("app.add")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={saveTitleAction} resetOnSuccess>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label={t("lots.state")} htmlFor="state">
                  <Input id="state" name="state" maxLength={2} required />
                </Field>
                <Field label={t("costs.titleType")} htmlFor="titleType">
                  <Input id="titleType" name="titleType" required />
                </Field>
                <Field label={t("costs.exportable")} htmlFor="exportable">
                  <Select id="exportable" name="exportable">
                    {EXPORTABLE.map((e) => (
                      <option key={e} value={e}>
                        {t(`costs.exp_${e}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("costs.startsOn")} htmlFor="startsOn">
                  <Input id="startsOn" name="startsOn" type="date" defaultValue={today()} required />
                </Field>
                <Field label={t("costs.extraCost")} htmlFor="extraCost">
                  <Input id="extraCost" name="extraCost" inputMode="decimal" />
                </Field>
                <Field label={t("costs.extraDays")} htmlFor="extraDays">
                  <Input id="extraDays" name="extraDays" inputMode="numeric" />
                </Field>
                <div className="sm:col-span-2">
                  <Field label={t("costs.note")} htmlFor="note">
                    <Input id="note" name="note" maxLength={500} />
                  </Field>
                </div>
              </div>
              <SubmitButton>{t("costs.saveTitle")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
