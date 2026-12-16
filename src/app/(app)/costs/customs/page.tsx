import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { requirePage } from "@/server/auth/session";
import type { CustomsRule } from "@/server/costs/customs";
import { policy } from "@/server/policy";
import { customsOn, listCustomsProfiles, today } from "@/server/services/cost-tables";
import { confirmCustomsAction, createCustomsAction } from "../actions";

type T = (k: string, v?: Record<string, string | number>) => string;

function ruleText(t: T, r: CustomsRule): string {
  const fuels = (f: string[]) => f.map((x) => t(`calc.fuel_${x}`)).join(", ");
  const steer = (s: string[]) => s.map((x) => t(`lots.${x}`)).join(", ");
  switch (r.kind) {
    case "excise_rate":
      return r.ageTo === null ? t("costs.r_excise_rate_open", { from: r.ageFrom, value: r.perCc }) : t("costs.r_excise_rate", { from: r.ageFrom, to: r.ageTo, value: r.perCc });
    case "excise_discount":
      return t("costs.r_excise_discount", { fuel: fuels(r.fuel), steering: steer(r.steering), from: r.ageFrom, to: r.ageTo ?? "∞", value: r.percent });
    case "excise_multiplier":
      return t("costs.r_excise_multiplier", { steering: steer(r.steering), value: r.factor });
    case "excise_flat":
      return t("costs.r_excise_flat", { fuel: fuels(r.fuel), steering: steer(r.steering), value: r.amount });
    case "duty":
      return t("costs.r_duty", { value: r.perCc, percent: r.perYearPercent, fuel: fuels(r.exemptFuel) });
    case "fixed_fee":
      return t("costs.r_fixed_fee", { label: r.label, value: r.amount });
    case "no_fixed_fees":
      return t("costs.r_no_fixed_fees");
    case "vat":
      return t("costs.r_vat", { value: r.percent });
  }
}

export default async function CustomsPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const profiles = await listCustomsProfiles(actor);
  const current = await customsOn("GE", today());
  const canEdit = policy.manageCostTables(actor);
  const latest = profiles[0];
  const find = <K extends CustomsRule["kind"]>(kind: K, pred: (r: Extract<CustomsRule, { kind: K }>) => boolean = () => true) =>
    latest?.rules.find((r): r is Extract<CustomsRule, { kind: K }> => r.kind === kind && pred(r as Extract<CustomsRule, { kind: K }>));
  const young = find("excise_rate", (r) => r.ageFrom === 0);
  const old = find("excise_rate", (r) => r.ageTo === null);
  const discount = find("excise_discount");
  const duty = find("duty");
  const num = (name: string, label: string, def: string | number | undefined) => (
    <Field label={label} htmlFor={name}>
      <Input id={name} name={name} inputMode="decimal" defaultValue={def ?? ""} required />
    </Field>
  );

  return (
    <>
      <PageTitle title={t("costs.customs")} />
      <p className="text-sm text-slate-600">
        {t("costs.customsHelp")} {t("costs.ageRule")}
      </p>
      {profiles.map((p) => (
        <Card key={p.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {p.name} · {t("costs.startsOn")} {p.startsOn}
              {p.confirmedAt ? <Badge tone="green">{t("costs.confirmed")}</Badge> : <Badge tone="red">{t("costs.unconfirmed")}</Badge>}
              {current?.id === p.id ? <Badge tone="blue">{t("costs.current")}</Badge> : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {p.rules.map((r, i) => (
                <li key={i}>{ruleText(t, r)}</li>
              ))}
              {p.rules.some((r) => r.kind === "fixed_fee" || r.kind === "no_fixed_fees") ? null : <li className="text-amber-800">{t("costs.r_fixedNotSet")}</li>}
              {p.rules.some((r) => r.kind === "vat") ? null : <li className="text-amber-800">{t("costs.r_vatNotSet")}</li>}
            </ul>
            {canEdit && !p.confirmedAt ? (
              <ActionForm action={confirmCustomsAction}>
                <input type="hidden" name="id" value={p.id} />
                <SubmitButton variant="outline" size="sm">
                  {t("costs.confirm")}
                </SubmitButton>
              </ActionForm>
            ) : null}
          </CardContent>
        </Card>
      ))}

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("costs.newCustoms")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={createCustomsAction}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label={t("costs.startsOn")} htmlFor="startsOn">
                  <Input id="startsOn" name="startsOn" type="date" defaultValue={today()} required />
                </Field>
                {num("youngMaxAge", t("costs.youngMaxAge"), young?.ageTo ?? undefined)}
                {num("youngPerCc", t("costs.youngPerCc"), young?.perCc)}
                {num("oldPerCc", t("costs.oldPerCc"), old?.perCc)}
                {num("hybridPercentOff", t("costs.hybridPercentOff"), discount?.percent)}
                {num("hybridMaxAge", t("costs.hybridMaxAge"), discount?.ageTo ?? undefined)}
                {num("rhdFactor", t("costs.rhdFactor"), find("excise_multiplier")?.factor)}
                {num("electricRhdFlat", t("costs.electricRhdFlat"), find("excise_flat", (r) => r.steering.includes("rhd"))?.amount)}
                {num("dutyPerCc", t("costs.dutyPerCc"), duty?.perCc)}
                {num("dutyPerYearPercent", t("costs.dutyPerYearPercent"), duty?.perYearPercent)}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Field label={t("costs.fixedFees")} htmlFor="fixedFees">
                    <Select id="fixedFees" name="fixedFees" defaultValue="notSet">
                      <option value="notSet">{t("costs.fixedNotSet")}</option>
                      <option value="none">{t("costs.fixedNone")}</option>
                      <option value="list">{t("costs.fixedList")}</option>
                    </Select>
                  </Field>
                  <Field label={t("costs.fixedLines")} htmlFor="fixedFeeLines">
                    <Textarea id="fixedFeeLines" name="fixedFeeLines" className="font-mono" />
                  </Field>
                </div>
                <div className="space-y-2">
                  <Field label={t("costs.vat")} htmlFor="vat">
                    <Select id="vat" name="vat" defaultValue="notSet">
                      <option value="notSet">{t("costs.vatNotSet")}</option>
                      <option value="exempt">{t("costs.vatExempt")}</option>
                      <option value="percent">{t("costs.vatPercentOpt")}</option>
                    </Select>
                  </Field>
                  <Field label={t("costs.vatPercent")} htmlFor="vatPercent">
                    <Input id="vatPercent" name="vatPercent" inputMode="decimal" />
                  </Field>
                  <Hint>{t("costs.vatBase")}</Hint>
                </div>
              </div>
              <SubmitButton>{t("costs.saveVersion")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
