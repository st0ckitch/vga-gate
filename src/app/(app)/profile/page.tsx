import { eq } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { requireSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { AlertPrefs } from "@/components/alert-prefs";
import { endMySessionsAction, updateProfileAction } from "./actions";

export default async function ProfilePage() {
  const actor = await requireSession();
  const t = await getTranslations();
  const locale = await getLocale();
  const [me] = await db.select({ timeZone: user.timeZone, telegramChatId: user.telegramChatId }).from(user).where(eq(user.id, actor.userId));
  return (
    <>
      <PageTitle title={t("profile.title")} />
      <Card>
        <CardContent>
          <p className="mb-4 text-sm text-slate-600">
            {actor.name} · {actor.email}
          </p>
          <ActionForm action={updateProfileAction}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("profile.language")} htmlFor="locale">
                <Select id="locale" name="locale" defaultValue={locale}>
                  <option value="en">English</option>
                  <option value="ka">ქართული</option>
                </Select>
              </Field>
              <Field label={t("profile.timeZone")} htmlFor="timeZone">
                <Input id="timeZone" name="timeZone" defaultValue={me?.timeZone ?? "Asia/Tbilisi"} required />
              </Field>
            </div>
            <SubmitButton>{t("app.save")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
      <AlertPrefs userId={actor.userId} telegramConnected={!!me?.telegramChatId} />
      <Card>
        <CardHeader>
          <CardTitle>{t("profile.security")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {actor.twoFactorEnabled ? (
            <p>{t("profile.twoFactorOn")}</p>
          ) : (
            <p>
              {t("profile.twoFactorOff")}{" "}
              <Link className="text-brand underline" href="/two-factor/setup">
                {t("profile.setUp")}
              </Link>
            </p>
          )}
          <form action={endMySessionsAction}>
            <Button variant="outline" size="sm">
              {t("profile.endMySessions")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
