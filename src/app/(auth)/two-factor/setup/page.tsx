import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSession } from "@/server/auth/session";
import { SetupForm } from "./setup-form";

export default async function TwoFactorSetupPage() {
  const actor = await requireSession({ allowWithoutTwoFactor: true });
  if (actor.twoFactorEnabled) redirect("/profile");
  const t = await getTranslations("auth");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("setupTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-slate-600">{t("setupWhy")}</p>
        <SetupForm />
      </CardContent>
    </Card>
  );
}
