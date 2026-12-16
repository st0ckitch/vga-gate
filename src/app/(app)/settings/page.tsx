import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input, Textarea } from "@/components/ui/form";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { BOOLEAN_SETTINGS, getSettings } from "@/server/services/settings";
import { saveSettingsAction } from "./actions";

export default async function SettingsPage() {
  await requirePage(policy.seeSettings);
  const t = await getTranslations();
  const v = await getSettings();
  return (
    <>
      <PageTitle title={t("settings.title")} />
      <Card>
        <CardContent>
          <ActionForm action={saveSettingsAction}>
            <input type="hidden" name="group" value="switches" />
            {BOOLEAN_SETTINGS.map((k) => (
              <div key={k}>
                <Check name={k} defaultChecked={v[k] === true} label={t(`settings.${k}`)} />
                <Hint className="ml-6">{t(`settings.${k}Hint`)}</Hint>
              </div>
            ))}
            <SubmitButton>{t("app.save")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.company")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={saveSettingsAction}>
            <input type="hidden" name="group" value="company" />
            <p className="text-sm text-slate-600">{t("settings.companyHelp")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("settings.companyLegalName")} htmlFor="companyLegalName">
                <Input id="companyLegalName" name="companyLegalName" defaultValue={v.companyLegalName} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("settings.companyIdNumber")} htmlFor="companyIdNumber">
                <Input id="companyIdNumber" name="companyIdNumber" defaultValue={v.companyIdNumber} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("settings.companyVatStatus")} htmlFor="companyVatStatus">
                <Input id="companyVatStatus" name="companyVatStatus" defaultValue={v.companyVatStatus} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("settings.damageDailyCapUsd")} htmlFor="damageDailyCapUsd">
                <Input id="damageDailyCapUsd" name="damageDailyCapUsd" inputMode="decimal" defaultValue={v.damageDailyCapUsd} />
              </Field>
              <Field label={t("settings.damagePerUserDaily")} htmlFor="damagePerUserDaily">
                <Input id="damagePerUserDaily" name="damagePerUserDaily" inputMode="numeric" defaultValue={v.damagePerUserDaily} />
              </Field>
              <Field label={t("settings.invoiceDueDays")} htmlFor="invoiceDueDays">
                <Input id="invoiceDueDays" name="invoiceDueDays" inputMode="numeric" defaultValue={v.invoiceDueDays} />
              </Field>
            </div>
            <Field label={t("settings.companyAddress")} htmlFor="companyAddress">
              <Textarea id="companyAddress" name="companyAddress" defaultValue={v.companyAddress} placeholder={t("app.notSet")} />
            </Field>
            <Field label={t("settings.companyBankDetails")} htmlFor="companyBankDetails">
              <Textarea id="companyBankDetails" name="companyBankDetails" defaultValue={v.companyBankDetails} placeholder={t("app.notSet")} />
            </Field>
            <SubmitButton>{t("app.save")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
