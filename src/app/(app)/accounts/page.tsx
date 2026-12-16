import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listAccounts } from "@/server/services/accounts";
import { listOffices } from "@/server/services/users";
import { healthWarnings } from "./health";

export default async function AccountsPage() {
  const actor = await requirePage(policy.seeAccounts);
  const t = await getTranslations();
  const [accounts, offices] = await Promise.all([listAccounts(actor), listOffices()]);
  return (
    <>
      <PageTitle title={t("accounts.title")}>
        {policy.manageAccounts(actor) ? (
          <Link href="/accounts/new" className={buttonVariants()}>
            {t("accounts.new")}
          </Link>
        ) : null}
      </PageTitle>
      <Card>
        {accounts.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("accounts.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("accounts.label")}</Th>
                <Th>{t("accounts.auction")}</Th>
                <Th>{t("accounts.office")}</Th>
                <Th>{t("accounts.buyerNumber")}</Th>
                <Th>{t("accounts.health")}</Th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const w = healthWarnings(a.health, t).filter((x) => x.tone !== "neutral");
                return (
                  <tr key={a.id}>
                    <Td>
                      <Link className="font-medium text-brand underline" href={`/accounts/${a.id}`}>
                        {a.label}
                      </Link>
                    </Td>
                    <Td>{t(`auctions.${a.auction}`)}</Td>
                    <Td>{offices.find((o) => o.id === a.officeId)?.name}</Td>
                    <Td className="font-mono">{a.buyerNumberMasked ?? t("app.notSet")}</Td>
                    <Td>
                      {w.length === 0 ? (
                        <Badge tone="green">{t("accounts.healthOk")}</Badge>
                      ) : (
                        <Badge tone={w.some((x) => x.tone === "red") ? "red" : "amber"}>{w.length}</Badge>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
