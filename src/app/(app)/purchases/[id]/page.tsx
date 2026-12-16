import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { D } from "@/lib/money";
import { requirePage } from "@/server/auth/session";
import { PURCHASE_STAGES } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { today } from "@/server/services/cost-tables";
import { getPurchase } from "@/server/services/purchases";
import { createInvoiceAction, realCostAction, shippingAction, stageAction } from "../actions";

export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.seePurchases);
  const data = await getPurchase(actor, (await params).id).catch(() => notFound());
  const p = data.purchase;
  const t = await getTranslations();
  const locale = await getLocale();
  const tone = { paid: "green", due: "neutral", dueToday: "amber", overdue: "red" } as const;
  const reached = PURCHASE_STAGES.indexOf(p.stage);

  return (
    <>
      <PageTitle title={`${t("purchases.detail")} · ${p.lotNumber}`}>
        <Badge tone={tone[p.state]}>{t(`purchases.state_${p.state}`)}</Badge>
      </PageTitle>
      <p className="text-sm text-slate-600">
        <Link className="text-brand underline" href={`/lots/${p.lotId}`}>
          {p.car || p.lotNumber}
        </Link>{" "}
        {p.vin ? <span className="font-mono">{p.vin}</span> : null} ·{" "}
        <Link className="text-brand underline" href={`/bids/${p.bidRequestId}`}>
          {t("purchases.bid")}
        </Link>
      </p>

      <Card>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.amount")}</dt><dd className="font-semibold">{money(p.amount, p.currency, locale)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.saleDate")}</dt><dd>{p.saleDate}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.due")}</dt><dd>{p.paymentDeadline}</dd></div>
            {data.staff ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.account")}</dt><dd>{data.purchase.accountLabel}</dd></div> : null}
            {data.staff ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.fees")}</dt><dd>{data.purchase.auctionFees ? money(data.purchase.auctionFees, p.currency, locale) : t("app.notSet")}</dd></div> : null}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("purchases.progress")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ol className="flex flex-wrap gap-1 text-xs" data-testid="stages">
            {PURCHASE_STAGES.map((s, i) => (
              <li key={s} className={`rounded-full px-2 py-1 ${i <= reached ? "bg-emerald-100 font-medium text-emerald-900" : "bg-slate-100 text-slate-500"}`} aria-current={i === reached ? "step" : undefined}>
                {t(`purchases.st_${s}`)}
              </li>
            ))}
          </ol>
          {p.events.length === 0 ? (
            <p className="text-sm text-slate-500">{t("purchases.noEvents")}</p>
          ) : (
            <ol className="space-y-2 border-l-2 border-slate-200 pl-4 text-sm" data-testid="events">
              {p.events.map((e) => (
                <li key={e.id}>
                  <Badge>{t(`purchases.st_${e.stage}`)}</Badge> {e.happenedOn}
                  {e.actorName ? ` · ${e.actorName}` : ""}
                  {e.note ? <span className="block text-slate-600">{e.note}</span> : null}
                  {e.files.map((f) => (
                    <a key={f.id} className="mr-3 text-brand underline" href={f.url}>
                      {f.fileName}
                      {data.staff && f.clientVisible ? ` (${t("purchases.sharedWithClient")})` : ""}
                    </a>
                  ))}
                </li>
              ))}
            </ol>
          )}
          {p.events.some((e) => e.files.length) ? <Hint>{t("purchases.linkExpires")}</Hint> : null}
          {p.canManage ? (
            <ActionForm action={stageAction} className="space-y-3 border-t border-slate-100 pt-4" resetOnSuccess>
              <input type="hidden" name="id" value={p.id} />
              <p className="text-sm font-medium">{t("purchases.newStage")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("purchases.stage")} htmlFor="stage">
                  <Select id="stage" name="stage" defaultValue={PURCHASE_STAGES[Math.min(reached + 1, PURCHASE_STAGES.length - 1)]}>
                    {PURCHASE_STAGES.map((s) => (
                      <option key={s} value={s}>
                        {t(`purchases.st_${s}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("purchases.happenedOn")} htmlFor="happenedOn">
                  <Input id="happenedOn" name="happenedOn" type="date" defaultValue={today()} required />
                </Field>
              </div>
              <Field label={t("purchases.note")} htmlFor="note">
                <Input id="note" name="note" maxLength={1000} />
              </Field>
              <Field label={t("purchases.files")} htmlFor="files">
                <input id="files" name="files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" className="text-sm" />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="filesForClient" /> {t("purchases.filesForClient")}
              </label>
              <Hint>{t("purchases.filesForClientHint")}</Hint>
              <SubmitButton>{t("purchases.saveStage")}</SubmitButton>
            </ActionForm>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("purchases.shipping")}</CardTitle>
        </CardHeader>
        <CardContent>
          {p.canManage ? (
            <ActionForm action={shippingAction}>
              <input type="hidden" name="id" value={p.id} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("purchases.container")} htmlFor="containerNumber">
                  <Input id="containerNumber" name="containerNumber" defaultValue={p.containerNumber ?? ""} placeholder={t("app.notSet")} />
                </Field>
                <Field label={t("purchases.line")} htmlFor="shippingLine">
                  <Input id="shippingLine" name="shippingLine" defaultValue={p.shippingLine ?? ""} placeholder={t("app.notSet")} />
                </Field>
                <Field label={t("purchases.tracking")} htmlFor="trackingLink">
                  <Input id="trackingLink" name="trackingLink" type="url" defaultValue={p.trackingLink ?? ""} placeholder="https://" />
                </Field>
                <div className="flex items-end pb-2">
                  <Check name="titleReceived" defaultChecked={!!p.titleReceivedAt} label={t("purchases.titleReceived")} />
                </div>
              </div>
              <SubmitButton variant="outline">{t("purchases.saveShipping")}</SubmitButton>
            </ActionForm>
          ) : (
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.container")}</dt><dd>{p.containerNumber ?? t("app.notSet")}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.line")}</dt><dd>{p.shippingLine ?? t("app.notSet")}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("purchases.titleReceived")}</dt><dd>{p.titleReceivedAt ? t("app.yes") : t("app.no")}</dd></div>
              {p.trackingLink ? (
                <a className="text-brand underline" href={p.trackingLink} target="_blank" rel="noopener noreferrer">
                  {t("purchases.track")} ↗
                </a>
              ) : null}
            </dl>
          )}
        </CardContent>
      </Card>

      {data.staff ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("purchases.costs")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.purchase.costs.length === 0 ? <p className="text-sm text-slate-500">{t("purchases.noEstimate")}</p> : null}
            {data.purchase.costs.length ? (
              <Table data-testid="costs">
                <thead>
                  <tr>
                    <Th>{t("purchases.costLine")}</Th>
                    <Th className="text-right">{t("purchases.estimate")}</Th>
                    <Th className="text-right">{t("purchases.real")}</Th>
                    <Th className="text-right">{t("purchases.difference")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.purchase.costs.map((c) => {
                    const diff = c.estimate && c.real ? D(c.real).minus(c.estimate) : null;
                    return (
                      <tr key={c.key} data-line={c.key}>
                        <Td>{c.label}</Td>
                        <Td className="whitespace-nowrap text-right">{c.estimate ? money(c.estimate, c.currency, locale) : t("app.notSet")}</Td>
                        <Td className="whitespace-nowrap text-right">{c.real ? money(c.real, c.currency, locale) : "–"}</Td>
                        <Td className={`whitespace-nowrap text-right ${diff?.gt(0) ? "text-red-700" : diff?.lt(0) ? "text-emerald-700" : ""}`}>{diff ? `${diff.gt(0) ? "+" : ""}${money(diff.toString(), c.currency, locale)}` : ""}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            ) : null}
            {p.canManage ? (
              <ActionForm action={realCostAction} className="space-y-3 border-t border-slate-100 pt-4" resetOnSuccess>
                <input type="hidden" name="id" value={p.id} />
                <p className="text-sm font-medium">{t("purchases.addCost")}</p>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label={t("purchases.costLine")} htmlFor="line">
                    <Select id="line" name="line">
                      {data.purchase.costs.filter((c) => c.key !== "bid").map((c) => (
                        <option key={c.key} value={`${c.key}|${c.label}`}>
                          {c.label}
                        </option>
                      ))}
                      <option value="other|">{t("purchases.otherLine")}</option>
                    </Select>
                  </Field>
                  <Field label={t("purchases.costLabel")} htmlFor="label">
                    <Input id="label" name="label" maxLength={120} />
                  </Field>
                  <Field label={t("purchases.amount")} htmlFor="amount">
                    <Input id="amount" name="amount" inputMode="decimal" required />
                  </Field>
                  <Field label={t("purchases.currency")} htmlFor="currency">
                    <Select id="currency" name="currency">
                      <option>USD</option>
                      <option>GEL</option>
                    </Select>
                  </Field>
                </div>
                <SubmitButton variant="outline">{t("purchases.saveCost")}</SubmitButton>
              </ActionForm>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {policy.canInvoice(actor) && p.clientId ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("purchases.invoice")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={createInvoiceAction} className="flex flex-wrap items-end gap-3 space-y-0">
              <input type="hidden" name="purchaseId" value={p.id} />
              <Field label={t("purchases.language")} htmlFor="language">
                <Select id="language" name="language">
                  <option value="en">English</option>
                  <option value="ka">ქართული</option>
                </Select>
              </Field>
              <SubmitButton>{t("purchases.createInvoice")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
