import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Check, Hint } from "@/components/ui/form";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getSettings, SETTINGS, type SettingKey } from "@/server/services/settings";
import { saveSettingsAction } from "./actions";

export default async function SettingsPage() {
  await requirePage(policy.seeSettings);
  const t = await getTranslations();
  const values = await getSettings();
  return (
    <>
      <PageTitle title={t("settings.title")} />
      <Card>
        <CardContent>
          <ActionForm action={saveSettingsAction}>
            {(Object.keys(SETTINGS) as SettingKey[]).map((k) => (
              <div key={k}>
                <Check name={k} defaultChecked={values[k]} label={t(`settings.${k}`)} />
                <Hint className="ml-6">{t(`settings.${k}Hint`)}</Hint>
              </div>
            ))}
            <SubmitButton>{t("app.save")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
