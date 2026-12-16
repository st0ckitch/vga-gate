import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { IMPORT_FIELDS } from "@/server/lot-sources/fields";
import { policy } from "@/server/policy";
import { getImport } from "@/server/services/imports";
import { saveMappingAction, startImportAction } from "../actions";
import { Refresh } from "./refresh";

export default async function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.importLots);
  const { batch: b, preview } = await getImport(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  const m = b.mapping!;
  const first = b.sampleRows[0] ?? [];
  const stat = (label: string, v: number | null) => (
    <div className="rounded-md bg-slate-50 px-3 py-2">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold">{v?.toLocaleString("en") ?? "–"}</dd>
    </div>
  );

  return (
    <>
      <PageTitle title={b.fileName}>
        <Badge tone={b.status === "done" ? "green" : b.status === "failed" ? "red" : "blue"}>{t(`imports.status_${b.status}`)}</Badge>
      </PageTitle>

      {b.status === "queued" || b.status === "importing" ? (
        <Card>
          <CardContent>
            <Refresh />
            <p role="status" className="text-sm">
              {t("imports.running")}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {b.status === "failed" ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {t("imports.failed", { error: b.error ?? "" })}
        </p>
      ) : null}

      {b.status === "done" ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("imports.result")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="import-result">
              {stat(t("imports.rowsTotal"), b.rowsTotal)}
              {stat(t("imports.rowsBad"), b.rowsBad)}
              {stat(t("imports.lotsNew"), b.lotsNew)}
              {stat(t("imports.lotsUpdated"), b.lotsUpdated)}
              {stat(t("imports.lotsDelisted"), b.lotsDelisted)}
              {stat(t("imports.snapshots"), b.snapshots)}
            </dl>
            <p className="text-sm">
              {t("imports.duration")}: <strong>{t("imports.seconds", { s: ((b.durationMs ?? 0) / 1000).toFixed(1) })}</strong>
            </p>
            {b.rowsBad ? (
              <a className="text-sm text-brand underline" href={`/api/imports/${b.id}/errors`}>
                {t("imports.downloadBad")}
              </a>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {b.status === "uploaded" ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("imports.step2")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveMappingAction}>
                <input type="hidden" name="id" value={b.id} />
                <p className="text-sm text-slate-600">{t("imports.step2Help")}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t("lots.auction")} htmlFor="auction">
                    <Select id="auction" name="auction" defaultValue={m.auction}>
                      {AUCTIONS.map((a) => (
                        <option key={a} value={a}>
                          {t(`auctions.${a}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("imports.dateFormat")} htmlFor="dateFormat">
                    <Select id="dateFormat" name="dateFormat" defaultValue={m.dateFormat}>
                      <option value="auto">{t("imports.dateAuto")}</option>
                      <option value="mdy">{t("imports.dateMdy")}</option>
                      <option value="dmy">{t("imports.dateDmy")}</option>
                      <option value="ymd">{t("imports.dateYmd")}</option>
                    </Select>
                  </Field>
                  <Field label={t("imports.defaultZone")} htmlFor="defaultTimeZone">
                    <Input id="defaultTimeZone" name="defaultTimeZone" defaultValue={m.defaultTimeZone} required />
                  </Field>
                </div>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t("imports.field")}</Th>
                      <Th>{t("imports.column")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {IMPORT_FIELDS.map((f) => (
                      <tr key={f.key}>
                        <Td>
                          <label htmlFor={`col_${f.key}`}>
                            {t(`imports.f_${f.key}`)}
                            {"required" in f ? " *" : ""}
                          </label>
                        </Td>
                        <Td>
                          <Select id={`col_${f.key}`} name={`col_${f.key}`} defaultValue={m.columns[f.key] ?? ""} className="max-w-md">
                            <option value="">{t("imports.none")}</option>
                            {b.header.map((h, i) => (
                              <option key={i} value={i}>
                                {h}
                                {first[i] ? `  —  ${first[i]!.slice(0, 30)}` : ""}
                              </option>
                            ))}
                          </Select>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <SubmitButton variant="outline">{t("imports.saveMatching")}</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("imports.step3", { count: preview.length })}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Table data-testid="preview">
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>{t("imports.f_lotNumber")}</Th>
                    <Th>{t("lots.car")}</Th>
                    <Th>VIN</Th>
                    <Th>{t("lots.sale")} (UTC)</Th>
                    <Th>{t("lots.state")}</Th>
                    <Th>{t("lots.highBid")}</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {preview.map((p, i) => (
                    <tr key={i}>
                      <Td>{i + 2}</Td>
                      {p.ok ? (
                        <>
                          <Td>{p.lot.lot_number}</Td>
                          <Td>{[p.lot.year, p.lot.make, p.lot.model].filter(Boolean).join(" ")}</Td>
                          <Td className="font-mono text-xs">{p.lot.vin}</Td>
                          <Td className="whitespace-nowrap">{p.lot.sale_at?.replace("T", " ").slice(0, 16)}</Td>
                          <Td>{p.lot.state}</Td>
                          <Td>{p.lot.high_bid}</Td>
                          <Td>
                            <Badge tone="green">{t("imports.rowOk")}</Badge>
                          </Td>
                        </>
                      ) : (
                        <Td colSpan={7}>
                          <Badge tone="red">{p.reason}</Badge>
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
              <ActionForm action={startImportAction}>
                <input type="hidden" name="id" value={b.id} />
                <SubmitButton>{t("imports.start")}</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        </>
      ) : null}
    </>
  );
}
