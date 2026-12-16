import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getDamageReport } from "@/server/services/damage";

export default async function DamageReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cached?: string }> }) {
  const actor = await requirePage(policy.seeLots);
  const r = await getDamageReport(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  const locale = await getLocale();
  const usd = (n: number) => money(String(n), "USD", locale);
  const tone = { minor: "neutral", moderate: "amber", severe: "red" } as const;
  return (
    <>
      <PageTitle title={t("damage.title")}>
        <Badge tone="amber">{t("damage.disclaimer")}</Badge>
      </PageTitle>
      <p role="note" className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
        {t("damage.disclaimerLong")}
      </p>
      {(await searchParams).cached ? <p className="text-sm text-slate-500">{t("damage.cached")}</p> : null}
      <Card>
        <CardContent className="space-y-3">
          <p>{r.result.summary}</p>
          <Table data-testid="damage-parts">
            <thead>
              <tr>
                <Th>{t("damage.part")}</Th>
                <Th>{t("damage.severity")}</Th>
                <Th>{t("damage.action")}</Th>
                <Th className="text-right">{t("damage.range")}</Th>
              </tr>
            </thead>
            <tbody>
              {r.result.parts.map((p, i) => (
                <tr key={i}>
                  <Td>{p.part}</Td>
                  <Td>
                    <Badge tone={tone[p.severity]}>{t(`damage.sev_${p.severity}`)}</Badge>
                  </Td>
                  <Td>{t(`damage.act_${p.action}`)}</Td>
                  <Td className="whitespace-nowrap text-right">
                    {usd(p.costLowUsd)} – {usd(p.costHighUsd)}
                  </Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <Td colSpan={3}>{t("damage.total")}</Td>
                <Td className="whitespace-nowrap text-right">
                  {usd(r.result.totalLowUsd)} – {usd(r.result.totalHighUsd)}
                </Td>
              </tr>
            </tfoot>
          </Table>
          <p className="text-sm">
            {t("damage.confidence")}: <Badge>{t(`damage.conf_${r.result.confidence}`)}</Badge> · {t("damage.photoCount", { count: r.photoCount })}
          </p>
          <div className="text-sm">
            <p className="font-medium">{t("damage.cannotSee")}</p>
            <ul className="list-disc pl-5">
              {r.result.cannotSee.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
