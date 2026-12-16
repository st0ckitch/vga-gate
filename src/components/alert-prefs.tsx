import { getTranslations } from "next-intl/server";
import { alertModesAction, telegramCodeAction, telegramDisconnectAction } from "@/app/(app)/extras-actions";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { NOTIFY_MODES } from "@/server/db/schema";
import { getAlertModes, telegramConfigured } from "@/server/services/alerts";
import { NOTIFICATION_TYPES } from "@/server/services/notifications";

/** Per alert type: at once, daily summary, or off (5.11). */
export async function AlertPrefs({ userId, telegramConnected }: { userId: string; telegramConnected: boolean }) {
  const t = await getTranslations("alertPrefs");
  const modes = await getAlertModes(userId);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-slate-600">{t("help")}</p>
        <ActionForm action={alertModesAction}>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {NOTIFICATION_TYPES.map((type) => (
              <label key={type} className="flex items-center justify-between gap-3 text-sm">
                <span>{t(`t_${type}`)}</span>
                <Select name={`mode_${type}`} defaultValue={modes[type]} className="w-40" aria-label={t(`t_${type}`)}>
                  {NOTIFY_MODES.map((m) => (
                    <option key={m} value={m}>
                      {t(`m_${m}`)}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
          </div>
          <SubmitButton variant="outline">{(await getTranslations("app"))("save")}</SubmitButton>
        </ActionForm>
        <div className="space-y-2 border-t border-slate-100 pt-4 text-sm">
          <p className="font-medium">{t("telegram")}</p>
          {!telegramConfigured() ? (
            <p className="text-slate-500">{t("notConfigured")}</p>
          ) : telegramConnected ? (
            <ActionForm action={telegramDisconnectAction} className="space-y-2">
              <p>{t("telegramOn")}</p>
              <SubmitButton variant="outline" size="sm">
                {t("disconnect")}
              </SubmitButton>
            </ActionForm>
          ) : (
            <ActionForm action={telegramCodeAction} className="space-y-2">
              <p>{t("telegramOff")}</p>
              <SubmitButton variant="outline" size="sm">
                {t("connect")}
              </SubmitButton>
              <p className="text-xs text-slate-500">{t("code", { code: "…" })}</p>
            </ActionForm>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
