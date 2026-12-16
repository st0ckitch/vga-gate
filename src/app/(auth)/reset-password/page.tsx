import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ResetForm } from "./reset-form";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const t = await getTranslations("auth");
  const { token, error } = await searchParams;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("resetTitle")}</CardTitle>
      </CardHeader>
      <CardContent>{!token || error ? <p role="alert" className="text-sm">{t("resetInvalid")}</p> : <ResetForm token={token} />}</CardContent>
    </Card>
  );
}
