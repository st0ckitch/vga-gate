import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { RoleBadges } from "@/components/role-badges";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listInvitations } from "@/server/services/invitations";
import { listOffices, listUsers } from "@/server/services/users";
import { revokeInvitationAction } from "./actions";

export default async function UsersPage() {
  const actor = await requirePage(policy.seeUsers);
  const t = await getTranslations();
  const f = await getFormatter();
  const [users, offices, invitations] = await Promise.all([listUsers(actor), listOffices(), listInvitations(actor)]);
  const label = { open: "invOpen", accepted: "invAccepted", revoked: "invRevoked", expired: "invExpired" } as const;

  return (
    <>
      <PageTitle title={t("users.title")}>
        <Link href="/users/invite" className={buttonVariants()}>
          {t("users.invite")}
        </Link>
      </PageTitle>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>{t("users.name")}</Th>
              <Th>{t("users.email")}</Th>
              <Th>{t("users.roles")}</Th>
              <Th>{t("users.twoFactor")}</Th>
              <Th>{t("users.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <Td>
                  <Link className="font-medium text-brand underline" href={`/users/${u.id}`}>
                    {u.name}
                  </Link>
                </Td>
                <Td>{u.email}</Td>
                <Td>
                  <RoleBadges roles={u.roles} offices={offices} />
                </Td>
                <Td>{u.twoFactorEnabled ? <Badge tone="green">{t("users.on")}</Badge> : <Badge tone="amber">{t("users.off")}</Badge>}</Td>
                <Td>{u.status === "active" ? <Badge tone="green">{t("users.active")}</Badge> : <Badge tone="red">{t("users.disabled")}</Badge>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {invitations.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("users.invitations")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0 sm:p-0">
            <Table>
              <thead>
                <tr>
                  <Th>{t("users.email")}</Th>
                  <Th>{t("users.roles")}</Th>
                  <Th>{t("users.expires")}</Th>
                  <Th>{t("users.invStatus")}</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {invitations.map((i) => {
                  const s = label[i.state];
                  return (
                    <tr key={i.id}>
                      <Td>{i.email}</Td>
                      <Td>
                        <RoleBadges roles={i.roles} offices={offices} />
                      </Td>
                      <Td className="whitespace-nowrap">{f.dateTime(i.expiresAt, { dateStyle: "medium", timeStyle: "short" })}</Td>
                      <Td>
                        <Badge tone={s === "invOpen" ? "blue" : s === "invAccepted" ? "green" : "neutral"}>{t(`users.${s}`)}</Badge>
                      </Td>
                      <Td>
                        {s === "invOpen" ? (
                          <form action={revokeInvitationAction}>
                            <input type="hidden" name="id" value={i.id} />
                            <Button variant="outline" size="sm">
                              {t("users.revoke")}
                            </Button>
                          </form>
                        ) : null}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
