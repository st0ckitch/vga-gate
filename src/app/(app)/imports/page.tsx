import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { dateTimeIn } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listImports } from "@/server/services/imports";
import { UploadForm } from "./upload-form";

export default async function ImportsPage() {
  const actor = await requirePage(policy.importLots);
  const t = await getTranslations();
  const locale = await getLocale();
  const batches = await listImports(actor);
  const tone = { uploaded: "amber", queued: "blue", importing: "blue", done: "green", failed: "red" } as const;
  return (
    <>
      <PageTitle title={t("imports.title")} />
      <Card>
        <CardHeader>
          <CardTitle>{t("imports.upload")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-slate-600">{t("imports.uploadHelp")}</p>
          <UploadForm labels={{ choose: t("imports.choose"), upload: t("imports.upload"), uploading: t("imports.uploading") }} />
        </CardContent>
      </Card>
      <Card>
        {batches.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("imports.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("imports.file")}</Th>
                <Th>{t("imports.uploaded")}</Th>
                <Th>{t("imports.status")}</Th>
                <Th>{t("imports.rows")}</Th>
                <Th>{t("imports.rowsBad")}</Th>
                <Th>{t("imports.duration")}</Th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/imports/${b.id}`}>
                      {b.fileName}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{dateTimeIn(b.createdAt, actor.timeZone, locale)}</Td>
                  <Td>
                    <Badge tone={tone[b.status]}>{t(`imports.status_${b.status}`)}</Badge>
                  </Td>
                  <Td>{b.rowsTotal?.toLocaleString("en") ?? ""}</Td>
                  <Td>{b.rowsBad?.toLocaleString("en") ?? ""}</Td>
                  <Td>{b.durationMs != null ? t("imports.seconds", { s: (b.durationMs / 1000).toFixed(1) }) : ""}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
