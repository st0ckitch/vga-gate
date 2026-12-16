import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { dateInZone } from "@/lib/dates";
import { AUCTIONS, type lot } from "@/server/db/schema";
import { saveLotAction } from "./actions";

type Values = Partial<typeof lot.$inferSelect>;

export async function LotForm({ values }: { values: Values }) {
  const t = await getTranslations();
  const zone = values.saleTimeZone ?? "";
  const saleDate = values.saleAt && zone ? dateInZone(values.saleAt, zone) : "";
  const saleTime = values.saleAt && zone ? new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(values.saleAt) : "";
  const f = (name: string, label: string, def: string | number | null | undefined, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} htmlFor={name} hint={hint}>
      <Input id={name} name={name} defaultValue={def ?? ""} {...props} />
    </Field>
  );
  return (
    <ActionForm action={saveLotAction}>
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <Hint>{t("lots.manualHelp")}</Hint>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("lots.auction")} htmlFor="auction">
          <Select id="auction" name="auction" defaultValue={values.auction ?? "iaai_us"}>
            {AUCTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`auctions.${a}`)}
              </option>
            ))}
          </Select>
        </Field>
        {f("lotNumber", t("lots.lotNumber"), values.lotNumber, { required: true, maxLength: 40 })}
        {f("itemId", t("lots.itemId"), values.itemId, { maxLength: 40 }, t("lots.itemIdHint"))}
        <div className="sm:col-span-2 lg:col-span-3">{f("link", t("lots.link"), values.link, { type: "url", placeholder: "https://" })}</div>
        {f("vin", t("lots.vin"), values.vin, { maxLength: 17 })}
        {f("year", t("lots.year"), values.year, { inputMode: "numeric" })}
        {f("make", t("lots.make"), values.make)}
        {f("model", t("lots.model"), values.model)}
        {f("engineCc", t("lots.engineCc"), values.engineCc, { inputMode: "numeric" })}
        {f("fuel", t("lots.fuel"), values.fuel)}
        <Field label={t("lots.steering")} htmlFor="steering">
          <Select id="steering" name="steering" defaultValue={values.steering ?? ""}>
            <option value="">{t("app.notSet")}</option>
            <option value="lhd">{t("lots.lhd")}</option>
            <option value="rhd">{t("lots.rhd")}</option>
            <option value="converted">{t("lots.converted")}</option>
          </Select>
        </Field>
        {f("titleType", t("lots.titleType"), values.titleType)}
        {f("state", t("lots.state"), values.state, { maxLength: 2 })}
        {f("yardName", t("lots.yard"), values.yardName)}
        {f("primaryDamage", t("lots.damage"), values.primaryDamage)}
        {f("odometer", t("lots.odometer"), values.odometer, { inputMode: "numeric" })}
        {f("saleDate", t("lots.saleDate"), saleDate, { type: "date" })}
        {f("saleTime", t("lots.saleClock"), saleTime, { type: "time" })}
        {f("saleTimeZone", t("lots.saleZone"), zone, { placeholder: "America/Chicago" }, t("lots.saleZoneHint"))}
        <div className="sm:col-span-2 lg:col-span-3">
          <Field label={t("lots.notes")} htmlFor="notes">
            <Textarea id="notes" name="notes" defaultValue={values.notes ?? ""} maxLength={2000} />
          </Field>
        </div>
      </div>
      <SubmitButton>{t("app.save")}</SubmitButton>
    </ActionForm>
  );
}
