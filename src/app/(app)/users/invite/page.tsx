import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { RolesGrid } from "@/components/roles-grid";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Hint, Input } from "@/components/ui/form";
import { requirePage } from "@/server/auth/session";
import { isOwner, officeScope, policy } from "@/server/policy";
import { listOffices } from "@/server/services/users";
import { inviteAction } from "../actions";

export default async function InvitePersonPage() {
  const actor = await requirePage(policy.seeUsers);
  const t = await getTranslations();
  const scope = officeScope(actor, "manager");
  const offices = (await listOffices()).filter((o) => scope === null || scope.includes(o.id));
  return (
    <>
      <PageTitle title={t("users.invite")} />
      <Card>
        <CardContent>
          <ActionForm action={inviteAction} resetOnSuccess>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("users.name")} htmlFor="name">
                <Input id="name" name="name" required maxLength={120} />
              </Field>
              <Field label={t("users.email")} htmlFor="email">
                <Input id="email" name="email" type="email" required />
              </Field>
            </div>
            <div>
              <p className="mb-1 text-sm font-medium text-slate-700">{t("users.roles")}</p>
              <RolesGrid offices={offices} selected={[]} grantable={(r) => policy.grantRoles(actor, [r])} ownerAllowed={isOwner(actor)} />
              <Hint>{t("users.rolesHelp")}</Hint>
            </div>
            <SubmitButton>{t("users.sendInvite")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
