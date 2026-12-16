import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input, Textarea } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { D } from "@/lib/money";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getPriceList, getVersionRows, today, versionOn } from "@/server/services/cost-tables";
import { createVersionAction, importExcelAction } from "../../actions";

const n = (v: string | null) => (v === null ? "" : String(Number(v)));

export default async function PriceListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ v?: string }> }) {
  const actor = await requirePage(policy.seeCostTables);
  const pl = await getPriceList(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  const locale = await getLocale();
  const current = await versionOn(pl.id, today());
  const wanted = (await searchParams).v;
  const shown = pl.versions.find((v) => v.id === wanted) ?? current ?? pl.versions[0] ?? null;
  const rows = shown ? await getVersionRows(shown.id) : { routes: [], extras: [] };
  const latest = pl.versions[0] ? await getVersionRows(pl.versions[0].id) : { routes: [], extras: [] };
  const us = latest.routes.filter((r) => r.leg === "us").map((r) => [r.fromState, r.fromYard, r.viaPort, n(r.cost), n(r.price), r.days ?? ""].join("; ")).join("\n");
  const sea = latest.routes.filter((r) => r.leg === "sea").map((r) => [r.viaPort, r.toPort, n(r.cost), n(r.price), r.days ?? ""].join("; ")).join("\n");
  const extras = latest.extras.map((e) => [e.code, e.label, e.mode, n(e.cost), n(e.price)].join("; ")).join("\n");
  const margin = (cost: string | null, price: string) => (cost === null ? t("app.notSet") : money(D(price).minus(cost).toString(), pl.currency, locale));
  const canEdit = policy.manageCostTables(actor);

  return (
    <>
      <PageTitle title={pl.name} />
      <Card>
        <CardHeader>
          <CardTitle>{t("costs.versions")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {pl.versions.length === 0 ? <p className="text-sm text-slate-500">{t("costs.noVersions")}</p> : null}
          <ul className="space-y-1 text-sm">
            {pl.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2">
                <Link className={`underline ${shown?.id === v.id ? "font-semibold" : "text-brand"}`} href={`/costs/price-lists/${pl.id}?v=${v.id}`}>
                  {t("costs.startsOn")} {v.startsOn}
                </Link>
                {current?.id === v.id ? <Badge tone="green">{t("costs.current")}</Badge> : null}
                <a className="text-brand underline" href={`/api/price-lists/export?version=${v.id}`}>
                  {t("costs.export")}
                </a>
              </li>
            ))}
          </ul>
          <Hint>{t("costs.oldVersionsKept")}</Hint>
        </CardContent>
      </Card>

      {shown ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {t("costs.startsOn")} {shown.startsOn}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm">
              {t("calc.line_service")}: {shown.serviceFeeFixed === null && shown.serviceFeePercent === null ? t("app.notSet") : [shown.serviceFeeFixed ? money(shown.serviceFeeFixed, pl.currency, locale) : null, shown.serviceFeePercent ? `${Number(shown.serviceFeePercent)}%` : null].filter(Boolean).join(" + ")}
            </p>
            <Table>
              <thead>
                <tr>
                  <Th>{t("costs.route")}</Th>
                  <Th>{t("costs.cost")}</Th>
                  <Th>{t("costs.price")}</Th>
                  <Th>{t("costs.margin")}</Th>
                  <Th>{t("costs.days")}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.routes.map((r) => (
                  <tr key={r.id}>
                    <Td>{r.leg === "us" ? `${r.fromState}${r.fromYard ? ` · ${r.fromYard}` : ""} → ${r.viaPort}` : `${r.viaPort} → ${r.toPort}`}</Td>
                    <Td>{r.cost === null ? t("app.notSet") : money(r.cost, pl.currency, locale)}</Td>
                    <Td>{money(r.price, pl.currency, locale)}</Td>
                    <Td>{margin(r.cost, r.price)}</Td>
                    <Td>{r.days ?? t("app.notSet")}</Td>
                  </tr>
                ))}
                {rows.extras.map((e) => (
                  <tr key={e.id}>
                    <Td>
                      {e.label} <Badge>{e.mode}</Badge>
                    </Td>
                    <Td>{e.cost === null ? t("app.notSet") : money(e.cost, pl.currency, locale)}</Td>
                    <Td>{money(e.price, pl.currency, locale)}</Td>
                    <Td>{margin(e.cost, e.price)}</Td>
                    <Td />
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {canEdit ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("costs.importExcel")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={importExcelAction}>
                <input type="hidden" name="priceListId" value={pl.id} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("costs.importFile")} htmlFor="file">
                    <input id="file" name="file" type="file" accept=".xlsx" required className="text-sm" />
                  </Field>
                  <Field label={t("costs.startOverride")} htmlFor="xStartsOn">
                    <Input id="xStartsOn" name="startsOn" type="date" />
                  </Field>
                </div>
                <SubmitButton variant="outline">{t("costs.import")}</SubmitButton>
                <a className="ml-3 text-sm text-brand underline" href="/api/price-lists/export">
                  {t("costs.template")}
                </a>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("costs.newVersion")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={createVersionAction}>
                <input type="hidden" name="priceListId" value={pl.id} />
                <p className="text-sm text-slate-600">{t("costs.newVersionHelp")}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t("costs.startsOn")} htmlFor="startsOn">
                    <Input id="startsOn" name="startsOn" type="date" defaultValue={today()} required />
                  </Field>
                  <Field label={t("costs.serviceFixed")} htmlFor="serviceFeeFixed">
                    <Input id="serviceFeeFixed" name="serviceFeeFixed" inputMode="decimal" defaultValue={n(pl.versions[0]?.serviceFeeFixed ?? null)} placeholder={t("app.notSet")} />
                  </Field>
                  <Field label={t("costs.servicePercent")} htmlFor="serviceFeePercent">
                    <Input id="serviceFeePercent" name="serviceFeePercent" inputMode="decimal" defaultValue={n(pl.versions[0]?.serviceFeePercent ?? null)} placeholder={t("app.notSet")} />
                  </Field>
                </div>
                <Field label={t("costs.usRoutes")} htmlFor="us">
                  <Textarea id="us" name="us" rows={6} className="font-mono" defaultValue={us} placeholder="TX; ; Houston; 180; 250; 5" />
                </Field>
                <Field label={t("costs.seaRoutes")} htmlFor="sea">
                  <Textarea id="sea" name="sea" rows={4} className="font-mono" defaultValue={sea} placeholder="Houston; Poti; 900; 1100; 45" />
                </Field>
                <Field label={t("costs.extras")} htmlFor="extras">
                  <Textarea id="extras" name="extras" rows={4} className="font-mono" defaultValue={extras} placeholder="documents; Documents; always; 0; 50" />
                </Field>
                <Field label={t("costs.note")} htmlFor="note">
                  <Input id="note" name="note" maxLength={500} />
                </Field>
                <SubmitButton>{t("costs.saveVersion")}</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        </>
      ) : null}
    </>
  );
}
