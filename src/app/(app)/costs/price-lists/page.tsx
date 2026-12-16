import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listPriceLists } from "@/server/services/cost-tables";
import { createPriceListAction } from "../actions";

export default async function PriceListsPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const lists = await listPriceLists(actor);
  return (
    <>
      <PageTitle title={t("costs.priceLists")}>
        <a className="text-sm text-brand underline" href="/api/price-lists/export">
          {t("costs.template")}
        </a>
      </PageTitle>
      <Card>
        {lists.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("app.notSet")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("costs.listName")}</Th>
                <Th>{t("costs.versions")}</Th>
                <Th>{t("costs.latest")}</Th>
              </tr>
            </thead>
            <tbody>
              {lists.map((l) => (
                <tr key={l.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/costs/price-lists/${l.id}`}>
                      {l.name}
                    </Link>
                  </Td>
                  <Td>{l.versions}</Td>
                  <Td>{l.latest ?? t("costs.noVersions")}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {policy.manageCostTables(actor) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("costs.newList")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={createPriceListAction} className="flex flex-wrap items-end gap-3 space-y-0">
              <Field label={t("costs.listName")} htmlFor="name">
                <Input id="name" name="name" required maxLength={80} />
              </Field>
              <SubmitButton>{t("app.add")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
