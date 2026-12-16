import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { openapi } from "@/server/openapi";
import { isStaff } from "@/server/policy";
import { getSettings } from "@/server/services/settings";

/** The OpenAPI page: a readable list built from the same description that /api/v1/openapi.json serves. */
export default async function ApiDocsPage() {
  await requirePage(isStaff);
  if (!(await getSettings()).featureApi) notFound();
  const t = await getTranslations("integrations");
  const rows = Object.entries(openapi.paths).flatMap(([path, ops]) =>
    Object.entries(ops as Record<string, { summary: string; security: readonly { apiKey: readonly string[] }[] }>).map(([method, op]) => ({ method: method.toUpperCase(), path: `/api/v1${path}`, summary: op.summary, scope: op.security[0]?.apiKey[0] ?? "" })),
  );
  return (
    <>
      <PageTitle title={`${openapi.info.title} v${openapi.info.version}`}>
        <a className="text-sm text-brand underline" href="/api/v1/openapi.json">
          openapi.json
        </a>
      </PageTitle>
      <p className="text-sm text-slate-600">{openapi.info.description}</p>
      <p className="text-sm">
        <code className="rounded bg-slate-100 px-1">Authorization: Bearer ad_…</code>
      </p>
      <Card>
        <Table data-testid="api-routes">
          <thead>
            <tr>
              <Th>{t("method")}</Th>
              <Th>{t("path")}</Th>
              <Th>{t("what")}</Th>
              <Th>{t("scope")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.method + r.path}>
                <Td className="font-mono text-xs">{r.method}</Td>
                <Td className="font-mono text-xs">{r.path}</Td>
                <Td>{r.summary}</Td>
                <Td className="font-mono text-xs">{r.scope}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Card>
        <CardContent className="space-y-1 text-sm">
          <p className="font-medium">{t("hooks")}</p>
          <p>{openapi["x-webhooks"].signature}</p>
          <p className="font-mono text-xs">{openapi["x-webhooks"].events.join(", ")}</p>
        </CardContent>
      </Card>
    </>
  );
}
