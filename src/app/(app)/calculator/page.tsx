import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CostBreakdown } from "@/components/cost-breakdown";
import { PageTitle } from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Input, Select } from "@/components/ui/form";
import { AppError } from "@/lib/errors";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { listClients } from "@/server/services/clients";
import { listPriceLists } from "@/server/services/cost-tables";
import { calculate, type CostView, highestBidForBudget, inputFromLot } from "@/server/services/quotes";
import { saveQuoteAction } from "./actions";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function Warnings({ view }: { view: CostView }) {
  const t = await getTranslations();
  if (view.warnings.length === 0) return null;
  const excise = view.lines.find((l) => l.key === "excise")?.amount;
  return (
    <ul className="space-y-1 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="warnings">
      {view.warnings.map((w) => (
        <li key={w}>{t(`calc.w_${w}`, { now: excise ? Number(excise) : "", before: view.exciseIfSaleYear ? Number(view.exciseIfSaleYear) : "" })}</li>
      ))}
    </ul>
  );
}

export default async function CalculatorPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requirePage(policy.useCalculator);
  const t = await getTranslations();
  const locale = await getLocale();
  const sp = await searchParams;
  const staff = policy.seeCostAndMargin(actor);

  // first visit from a lot page: fill the form from the lot
  const fromLot = one(sp.lot) && !sp.bid ? await inputFromLot(one(sp.lot)) : null;
  const v = (k: string) => one(sp[k]) || (fromLot as Record<string, string> | null)?.[k] || "";
  const extrasChosen = Array.isArray(sp.extras) ? sp.extras : sp.extras ? [sp.extras] : [];
  const KEYS = ["lotId", "bid", "auction", "state", "yardName", "titleType", "titleState", "fuel", "engineCc", "steering", "year", "saleDate", "destination", "feeTier", "paymentMethod", "bidType", "priceListId", "clientId"] as const;
  const input = { ...(Object.fromEntries(KEYS.map((k) => [k, v(k)])) as Record<(typeof KEYS)[number], string>), extras: extrasChosen };
  if (!input.auction) input.auction = "copart_us";

  const [lists, clients] = staff ? await Promise.all([listPriceLists(actor), listClients(actor)]) : [[], []];
  let calc: Awaited<ReturnType<typeof calculate>> | null = null;
  let error = "";
  // the result is always worked out with a bid, so that the form can list the destinations of the price list
  try {
    calc = await calculate(actor, { ...input, bid: input.bid || "0" });
  } catch (e) {
    if (e instanceof AppError) error = (await getTranslations("errors"))(e.code, e.params);
    else throw e;
  }
  const hasBid = !!input.bid && !!calc;
  const target = one(sp.target);
  const budget = target && calc ? await highestBidForBudget(actor, input, { target, bidStep: one(sp.bidStep) }).catch(() => null) : undefined;
  const query = new URLSearchParams();
  for (const [k, val] of Object.entries(input)) if (typeof val === "string" && val) query.set(k, val);
  for (const e of extrasChosen) query.append("extras", e);

  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} htmlFor={name}>
      <Input id={name} name={name} defaultValue={v(name)} {...props} />
    </Field>
  );

  return (
    <>
      <PageTitle title={t("calc.title")} />
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      <Card>
        <CardContent>
          <form method="get" className="space-y-4">
            {input.lotId ? <input type="hidden" name="lotId" value={input.lotId} /> : null}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {field("bid", t("calc.bid"), { inputMode: "decimal", required: !target })}
              <Field label={t("lots.auction")} htmlFor="auction">
                <Select id="auction" name="auction" defaultValue={input.auction}>
                  {AUCTIONS.map((a) => (
                    <option key={a} value={a}>
                      {t(`auctions.${a}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("calc.destination")} htmlFor="destination">
                <Select id="destination" name="destination" defaultValue={v("destination")}>
                  <option value="">{t("calc.chooseDestination")}</option>
                  {(calc?.loaded.destinations ?? []).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </Field>
              {staff ? (
                <Field label={t("calc.priceList")} htmlFor="priceListId">
                  <Select id="priceListId" name="priceListId" defaultValue={v("priceListId")}>
                    <option value="">{t("costs.noList")}</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {staff ? (
                <Field label={t("calc.client")} htmlFor="clientId">
                  <Select id="clientId" name="clientId" defaultValue={v("clientId")}>
                    <option value="">{t("calc.noClient")}</option>
                    {clients.map((c) => (
                      <option key={c.userId} value={c.userId}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {field("state", t("lots.state"), { maxLength: 2 })}
              {field("yardName", t("lots.yard"))}
              {field("saleDate", t("lots.saleDate"), { type: "date" })}
              {field("year", t("lots.year"), { inputMode: "numeric" })}
              <Field label={t("calc.fuel")} htmlFor="fuel">
                <Select id="fuel" name="fuel" defaultValue={v("fuel")}>
                  <option value="">{t("app.notSet")}</option>
                  {["petrol", "diesel", "hybrid", "electric"].map((f) => (
                    <option key={f} value={f}>
                      {t(`calc.fuel_${f}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              {field("engineCc", t("lots.engineCc"), { inputMode: "numeric" })}
              <Field label={t("lots.steering")} htmlFor="steering">
                <Select id="steering" name="steering" defaultValue={v("steering")}>
                  <option value="">{t("app.notSet")}</option>
                  {["lhd", "rhd", "converted"].map((s) => (
                    <option key={s} value={s}>
                      {t(`lots.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              {field("titleType", t("lots.titleType"))}
              {field("titleState", t("lots.titleState"), { maxLength: 2 })}
              {staff ? field("feeTier", t("costs.feeTier")) : null}
              {staff ? field("paymentMethod", t("costs.paymentMethod")) : null}
              <Field label={t("costs.bidType")} htmlFor="bidType">
                <Select id="bidType" name="bidType" defaultValue={v("bidType")}>
                  <option value="">{t("costs.anyValue")}</option>
                  <option value="pre_bid">{t("bidTypes.pre_bid")}</option>
                  <option value="live">{t("bidTypes.live")}</option>
                </Select>
              </Field>
            </div>
            {calc?.loaded.optionalExtras.length ? (
              <fieldset>
                <legend className="mb-1 text-sm font-medium text-slate-700">{t("calc.optional")}</legend>
                <div className="flex flex-wrap gap-4">
                  {calc.loaded.optionalExtras.map((e) => (
                    <Check key={e.code} name="extras" value={e.code} defaultChecked={extrasChosen.includes(e.code)} label={e.label} />
                  ))}
                </div>
              </fieldset>
            ) : null}
            <fieldset className="rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium">{t("calc.budget")}</legend>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {field("target", t("calc.target"), { inputMode: "decimal", defaultValue: target })}
                {field("bidStep", t("calc.bidStep"), { inputMode: "decimal", placeholder: t("calc.bidStepAuto"), defaultValue: one(sp.bidStep) })}
              </div>
            </fieldset>
            <Button type="submit">{t("calc.calculate")}</Button>
          </form>
        </CardContent>
      </Card>

      {budget !== undefined ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("calc.budget")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3" data-testid="budget">
            {budget === null ? (
              <p>{t("calc.noBid")}</p>
            ) : (
              <>
                <p className="text-lg font-semibold">{t("calc.highest", { bid: money(budget.bid, budget.view.currency, locale) })}</p>
                <p className="text-sm">{t("calc.highestCost", { cost: money(budget.view.total, budget.view.currency, locale) })}</p>
                {budget.stepNotSet ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("calc.stepNotSet")}</p> : null}
                {budget.view.incomplete ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{t("calc.incomplete")}</p> : null}
                <Link className="text-sm text-brand underline" href={`/calculator?${new URLSearchParams([...query].filter(([k]) => k !== "bid").concat([["bid", budget.bid]]))}`}>
                  {t("calc.openCalculator")}
                </Link>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {hasBid && calc ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("calc.fullCost")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {calc.view.incomplete ? (
              <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                {t("calc.incomplete")}
              </p>
            ) : null}
            <Warnings view={calc.view} />
            <CostBreakdown {...calc.view} rate={calc.view.rate?.value ?? null} />
            <p className="text-xs text-slate-500">
              {calc.view.arrivalDate
                ? t("calc.arrival", { date: calc.view.arrivalDate, days: calc.view.deliveryDays ?? 0, year: calc.view.clearanceYear })
                : t("calc.arrivalUnknown", { year: calc.view.clearanceYear })}{" "}
              {calc.view.rate ? t("calc.rateUsed", { rate: Number(calc.view.rate.value), day: calc.view.rate.day }) : ""}
            </p>
            <ActionForm action={saveQuoteAction}>
              <input type="hidden" name="query" value={query.toString()} />
              <SubmitButton variant="outline">{t("calc.saveQuote")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
