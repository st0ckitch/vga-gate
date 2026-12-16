import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getActor } from "@/server/auth/session";
import { SignInForm } from "./sign-in-form";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ created?: string }> }) {
  if (await getActor()) redirect("/dashboard");
  const t = await getTranslations("auth");
  const { created } = await searchParams;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("signIn")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {created ? <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t("accountCreated")}</p> : null}
        <SignInForm />
        <p className="text-sm">
          <a className="text-brand underline" href="/forgot-password">
            {t("forgot")}
          </a>
        </p>
        <p className="text-xs text-slate-500">{t("noSignUp")}</p>
      </CardContent>
    </Card>
  );
}
