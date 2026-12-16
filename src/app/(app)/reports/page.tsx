import { getLocale, getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { today } from "@/server/services/cost-tables";
import { report, REPORT_GROUPS, type ReportRow } from "@/server/services/reports";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ group?: string; from?: string; to?: string }> }) {
  const actor = await requirePage(policy.seeReports);
  const t = await getTranslations();
  const locale = await getLocale();
  const sp = await searchParams;
  const ok = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const to = ok(sp.to) ?? today();
  const from = ok(sp.from) ?? `${to.slice(0, 4)}-01-01`;
  const group = REPORT_GROUPS.find((g) => g === sp.group) ?? "month";
  const r = await report(actor, { group, from, to });
  const label = (x: ReportRow) => (group === "auction" && t.has(`auctions.${x.label}`) ? t(`auctions.${x.label}`) : x.label);
  const row = (x: ReportRow, name: string, bold = false) => (
    <tr key={x.key} className={bold ? "font-semibold" : ""} data-key={x.key}>
      <Td>{name}</Td>
      <Td className="text-right">{x.requested}</Td>
      <Td className="text-right">{x.approved}</Td>
      <Td className="text-right">{x.placed}</Td>
      <Td className="text-right">{x.won}</Td>
      <Td className="text-right">{x.winRate === null ? "–" : `${x.winRate}%`}</Td>
      <Td className="whitespace-nowrap text-right">{money(x.spend, "USD", locale)}</Td>
      <Td className="whitespace-nowrap text-right">{x.margin === null ? "–" : money(x.margin, "USD", locale)}</Td>
      <Td className="whitespace-nowrap text-right">{money(x.unpaid, "USD", locale)}</Td>
      <Td className="text-right">{x.estimateAccuracy === null ? "–" : `${x.estimateAccuracy}%`}</Td>
    </tr>
  );
  return (
    <>
      <PageTitle title={t("reports.title")}>
        <a className="text-sm text-brand underline" href={`/api/reports/export?group=${group}&from=${from}&to=${to}`}>
          {t("reports.export")}
        </a>
      </PageTitle>
      <Card>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <Field label={t("reports.group")} htmlFor="group">
              <Select id="group" name="group" defaultValue={group}>
                {REPORT_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {t(`reports.g_${g}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("reports.from")} htmlFor="from">
              <Input id="from" name="from" type="date" defaultValue={from} />
            </Field>
            <Field label={t("reports.to")} htmlFor="to">
              <Input id="to" name="to" type="date" defaultValue={to} />
            </Field>
            <Button type="submit">{t("reports.show")}</Button>
          </form>
        </CardContent>
      </Card>
      <p className="text-xs text-slate-500">{t("reports.help")}</p>
      <Card>
        {r.rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("reports.empty")}</p>
          </CardContent>
        ) : (
          <Table data-testid="report">
            <thead>
              <tr>
                <Th>{t(`reports.g_${group}`)}</Th>
                {(["requested", "approved", "placed", "won", "winRate", "spend", "margin", "unpaid", "accuracy"] as const).map((k) => (
                  <Th key={k} className="text-right">
                    {t(`reports.${k}`)}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>{r.rows.map((x) => row(x, label(x)))}</tbody>
            <tfoot>{row(r.totals, t("reports.total"), true)}</tfoot>
          </Table>
        )}
      </Card>
    </>
  );
}
