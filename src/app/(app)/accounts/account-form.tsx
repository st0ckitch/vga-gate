import { getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Check, Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { AUCTIONS } from "@/server/db/schema";
import { saveAccountAction } from "./actions";

type Values = {
  id?: string;
  auction?: string;
  label?: string;
  officeId?: string;
  buyerNumberMasked?: string | null;
  feeTier?: string | null;
  allowedStates?: string[] | null;
  licenceExpiry?: string | null;
  paymentDeadlineDays?: number | null;
  freeStorageDays?: number | null;
  notes?: string | null;
  active?: boolean;
};

export async function AccountForm({ values, offices, readOnly }: { values: Values; offices: { id: string; name: string }[]; readOnly?: boolean }) {
  const t = await getTranslations();
  const ns = t("app.notSet");
  return (
    <ActionForm action={saveAccountAction}>
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
        <Field label={t("accounts.label")} htmlFor="label">
          <Input id="label" name="label" defaultValue={values.label ?? ""} required maxLength={100} />
        </Field>
        <Field label={t("accounts.auction")} htmlFor="auction">
          <Select id="auction" name="auction" defaultValue={values.auction ?? "copart_us"}>
            {AUCTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`auctions.${a}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("accounts.office")} htmlFor="officeId">
          <Select id="officeId" name="officeId" defaultValue={values.officeId ?? ""} required>
            {offices.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        {readOnly ? (
          <Field label={t("accounts.buyerNumber")}>
            <p className="h-10 py-2 font-mono text-sm">{values.buyerNumberMasked ?? ns}</p>
          </Field>
        ) : (
          <Field label={t("accounts.buyerNumber")} hint={values.id ? t("accounts.buyerNumberKeep") : undefined} htmlFor="buyerNumber">
            <Input id="buyerNumber" name="buyerNumber" autoComplete="off" placeholder={values.buyerNumberMasked ?? ns} maxLength={40} />
          </Field>
        )}
        <Field label={t("accounts.feeTier")} htmlFor="feeTier">
          <Input id="feeTier" name="feeTier" defaultValue={values.feeTier ?? ""} placeholder={ns} maxLength={60} />
        </Field>
        <Field label={t("accounts.licenceExpiry")} htmlFor="licenceExpiry">
          <Input id="licenceExpiry" name="licenceExpiry" type="date" defaultValue={values.licenceExpiry ?? ""} />
        </Field>
        <Field label={t("accounts.paymentDeadlineDays")} htmlFor="paymentDeadlineDays">
          <Input id="paymentDeadlineDays" name="paymentDeadlineDays" inputMode="numeric" defaultValue={values.paymentDeadlineDays ?? ""} placeholder={ns} />
        </Field>
        <Field label={t("accounts.freeStorageDays")} htmlFor="freeStorageDays">
          <Input id="freeStorageDays" name="freeStorageDays" inputMode="numeric" defaultValue={values.freeStorageDays ?? ""} placeholder={ns} />
        </Field>
        <Field label={t("accounts.allowedStates")} hint={t("users.allowedStatesHint")} htmlFor="allowedStates">
          <Input id="allowedStates" name="allowedStates" defaultValue={values.allowedStates?.join(", ") ?? ""} placeholder={ns} />
        </Field>
        <div className="flex items-end pb-2">
          <Check name="active" defaultChecked={values.active ?? true} label={t("accounts.active")} />
        </div>
        <div className="sm:col-span-2">
          <Field label={t("accounts.notes")} htmlFor="notes">
            <Textarea id="notes" name="notes" defaultValue={values.notes ?? ""} maxLength={2000} />
          </Field>
        </div>
      </fieldset>
      {readOnly ? null : (
        <>
          <Hint>{t("accounts.noLogin")}</Hint>
          <SubmitButton>{t("app.save")}</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
