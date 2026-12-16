import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/form";
import { NotFoundError } from "@/lib/errors";
import { requireSession } from "@/server/auth/session";
import { Select } from "@/components/ui/form";
import { policy } from "@/server/policy";
import { type ClientStaffView, getClient } from "@/server/services/clients";
import { listPriceLists } from "@/server/services/cost-tables";
import { assignPriceListAction } from "../../costs/actions";
import { updateClientAction } from "../actions";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireSession();
  const { id } = await params;
  // another client's id, an unknown id and a malformed id all end in the same "not found" page
  const { staff, client } = await getClient(actor, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const t = await getTranslations();
  const lists = staff ? await listPriceLists(actor) : [];
  const canAssign = staff && policy.manageCostTables(actor);
  const assigned = staff ? (client as ClientStaffView).priceListId : null;
  return (
    <>
      <PageTitle title={client.name} />
      <Card>
        <CardHeader>
          <CardTitle>{t("clients.profile")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-slate-600">
            {client.email} · {t("clients.office")}: {client.officeName}
          </p>
          <ActionForm action={updateClientAction}>
            <input type="hidden" name="userId" value={client.userId} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("clients.company")} htmlFor="company">
                <Input id="company" name="company" defaultValue={client.company ?? ""} maxLength={200} />
              </Field>
              <Field label={t("clients.phone")} htmlFor="phone">
                <Input id="phone" name="phone" defaultValue={client.phone ?? ""} maxLength={40} />
              </Field>
            </div>
            {staff ? (
              <Field label={t("clients.staffNotes")} hint={t("clients.staffNotesHint")} htmlFor="staffNotes">
                <Textarea id="staffNotes" name="staffNotes" defaultValue={(client as ClientStaffView).staffNotes ?? ""} maxLength={4000} />
              </Field>
            ) : null}
            <SubmitButton>{t("app.save")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
      {staff ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("costs.assigned")}</CardTitle>
          </CardHeader>
          <CardContent>
            {canAssign ? (
              <ActionForm action={assignPriceListAction} className="flex flex-wrap items-end gap-3 space-y-0">
                <input type="hidden" name="clientId" value={client.userId} />
                <Field label={t("costs.assigned")} htmlFor="priceListId">
                  <Select id="priceListId" name="priceListId" defaultValue={assigned ?? ""}>
                    <option value="">{t("costs.noList")}</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <SubmitButton variant="outline">{t("costs.assign")}</SubmitButton>
              </ActionForm>
            ) : (
              <p className="text-sm">{lists.find((l) => l.id === assigned)?.name ?? t("app.notSet")}</p>
            )}
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
