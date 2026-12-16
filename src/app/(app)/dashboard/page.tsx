import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { RoleBadges } from "@/components/role-badges";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSession } from "@/server/auth/session";
import { hasRole, isStaff, policy } from "@/server/policy";
import { listAccounts } from "@/server/services/accounts";
import { listInvitations } from "@/server/services/invitations";
import { listOffices } from "@/server/services/users";
import { healthWarnings } from "../accounts/health";

export default async function DashboardPage() {
  const actor = await requireSession();
  const t = await getTranslations();
  const offices = isStaff(actor) ? await listOffices() : [];
  const accounts = policy.seeAccounts(actor) ? await listAccounts(actor) : [];
  const openInvitations = policy.seeUsers(actor) ? (await listInvitations(actor)).filter((i) => i.state === "open") : [];
  const withWarnings = accounts
    .map((a) => ({ a, warnings: healthWarnings(a.health, t) }))
    .filter((x) => x.a.active && x.warnings.some((w) => w.tone !== "neutral"));

  return (
    <>
      <PageTitle title={t("dashboard.hello", { name: actor.name })} />
      <Card>
        <CardHeader>
          <CardTitle>{t("dashboard.yourRoles")}</CardTitle>
        </CardHeader>
        <CardContent>
          {actor.roles.length ? <RoleBadges roles={actor.roles} offices={offices} /> : <p className="text-sm">{t("dashboard.noRoles")}</p>}
        </CardContent>
      </Card>

      {hasRole(actor, "client") ? (
        <Card>
          <CardContent className="space-y-2 text-sm">
            <p>{t("dashboard.clientIntro")}</p>
            <Link className="text-brand underline" href={`/clients/${actor.userId}`}>
              {t("dashboard.myDetails")}
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {policy.seeAccounts(actor) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.accountWarnings")}</CardTitle>
          </CardHeader>
          <CardContent>
            {withWarnings.length === 0 ? (
              <p className="text-sm text-slate-500">{t("dashboard.nothingToDo")}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {withWarnings.map(({ a, warnings }) => (
                  <li key={a.id}>
                    <Link className="font-medium text-brand underline" href={`/accounts/${a.id}`}>
                      {a.label}
                    </Link>
                    <ul className="ml-4 list-disc text-slate-700">
                      {warnings
                        .filter((w) => w.tone !== "neutral")
                        .map((w) => (
                          <li key={w.text}>{w.text}</li>
                        ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {policy.seeUsers(actor) && openInvitations.length ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {t("dashboard.openInvitations")}: {openInvitations.length}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Link className="text-sm text-brand underline" href="/users">
              {t("nav.users")}
            </Link>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
