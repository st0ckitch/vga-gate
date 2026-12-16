import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { findOpenInvitation } from "@/server/services/invitations";
import { acceptInvitationAction } from "./actions";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("auth");
  const inv = await findOpenInvitation(token);
  if (!inv) {
    return (
      <Card>
        <CardContent>
          <p role="alert" className="text-sm">{t("inviteInvalid")}</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("inviteTitle", { name: inv.name })}</CardTitle>
      </CardHeader>
      <CardContent>
        <ActionForm action={acceptInvitationAction}>
          <p className="text-sm text-slate-600">{t("inviteHint", { email: inv.email })}</p>
          <input type="hidden" name="token" value={token} />
          <Field label={t("password")} htmlFor="password">
            <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
          <Field label={t("repeatPassword")} htmlFor="password2">
            <Input id="password2" name="password2" type="password" autoComplete="new-password" minLength={10} required />
          </Field>
          <SubmitButton className="w-full">{t("createAccount")}</SubmitButton>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
