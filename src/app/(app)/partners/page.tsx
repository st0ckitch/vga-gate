import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input, Select } from "@/components/ui/form";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listPartners } from "@/server/services/partners";
import { listOffices } from "@/server/services/users";
import { partnerPersonAction, savePartnerAction } from "../extras-actions";

const n = (v: string | null) => (v === null ? "" : String(Number(v)));

export default async function PartnersPage() {
  const actor = await requirePage(policy.managePartners);
  // switched off in settings: the page does not exist
  const partners = await listPartners(actor).catch(() => notFound());
  const t = await getTranslations();
  await getLocale();
  const offices = await listOffices();
  const form = (p?: (typeof partners)[number]) => (
    <ActionForm action={savePartnerAction}>
      {p ? <input type="hidden" name="id" value={p.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("partners.name")} htmlFor={`name${p?.id ?? ""}`}>
          <Input id={`name${p?.id ?? ""}`} name="name" defaultValue={p?.name ?? ""} required maxLength={100} />
        </Field>
        <Field label={t("partners.office")} htmlFor={`office${p?.id ?? ""}`}>
          <Select id={`office${p?.id ?? ""}`} name="officeId" defaultValue={p?.officeId ?? ""} required>
            {offices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("partners.maxClients")} htmlFor={`mc${p?.id ?? ""}`}>
          <Input id={`mc${p?.id ?? ""}`} name="maxClients" inputMode="numeric" defaultValue={p?.maxClients ?? ""} placeholder={t("app.notSet")} />
        </Field>
        <Field label={t("partners.bidCap")} htmlFor={`bc${p?.id ?? ""}`}>
          <Input id={`bc${p?.id ?? ""}`} name="maxBidPerLotCap" inputMode="decimal" defaultValue={n(p?.maxBidPerLotCap ?? null)} placeholder={t("app.notSet")} />
        </Field>
        <Field label={t("partners.exposureCap")} htmlFor={`ec${p?.id ?? ""}`}>
          <Input id={`ec${p?.id ?? ""}`} name="maxExposureCap" inputMode="decimal" defaultValue={n(p?.maxExposureCap ?? null)} placeholder={t("app.notSet")} />
        </Field>
        <div className="flex items-end pb-2">
          <Check name="active" defaultChecked={p?.active ?? true} label={t("partners.active")} />
        </div>
      </div>
      <SubmitButton variant={p ? "outline" : "default"}>{p ? t("app.save") : t("partners.add")}</SubmitButton>
    </ActionForm>
  );
  return (
    <>
      <PageTitle title={t("partners.title")} />
      <p className="text-sm text-slate-600">{t("partners.help")}</p>
      {partners.length === 0 ? <p className="text-sm text-slate-500">{t("partners.empty")}</p> : null}
      {partners.map((p) => (
        <Card key={p.id}>
          <CardHeader>
            <CardTitle>
              {p.name} · {t("partners.clients")}: {p.clients}
              {p.maxClients === null ? "" : ` / ${p.maxClients}`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {form(p)}
            <div className="border-t border-slate-100 pt-4 text-sm">
              <p className="font-medium">{t("partners.people")}</p>
              <ul className="list-disc pl-5">
                {p.people.map((x) => (
                  <li key={x.userId}>
                    {x.name} ({x.email})
                  </li>
                ))}
              </ul>
              <ActionForm action={partnerPersonAction} className="mt-2 flex flex-wrap items-end gap-3 space-y-0" resetOnSuccess>
                <input type="hidden" name="partnerId" value={p.id} />
                <Field label={t("partners.addPerson")} htmlFor={`pe${p.id}`}>
                  <Input id={`pe${p.id}`} name="email" type="email" required />
                </Field>
                <SubmitButton variant="outline">{t("app.add")}</SubmitButton>
              </ActionForm>
              <Hint>{t("partners.personHelp")}</Hint>
            </div>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>{t("partners.add")}</CardTitle>
        </CardHeader>
        <CardContent>{form()}</CardContent>
      </Card>
    </>
  );
}
