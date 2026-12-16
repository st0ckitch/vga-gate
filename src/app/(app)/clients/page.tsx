import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { isStaff } from "@/server/policy";
import { listClients } from "@/server/services/clients";

export default async function ClientsPage() {
  const actor = await requirePage(isStaff);
  const t = await getTranslations();
  const clients = await listClients(actor);
  return (
    <>
      <PageTitle title={t("clients.title")} />
      <Card>
        {clients.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("clients.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("users.name")}</Th>
                <Th>{t("users.email")}</Th>
                <Th>{t("clients.company")}</Th>
                <Th>{t("clients.office")}</Th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.userId}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/clients/${c.userId}`}>
                      {c.name}
                    </Link>
                  </Td>
                  <Td>{c.email}</Td>
                  <Td>{c.company ?? "–"}</Td>
                  <Td>{c.officeName}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
