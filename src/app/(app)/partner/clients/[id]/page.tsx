import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Check, Field, Input } from "@/components/ui/form";
import { requireSession } from "@/server/auth/session";
import { AUCTIONS, BID_TYPES } from "@/server/db/schema";
import { partnerClientLimits } from "@/server/services/partners";
import { partnerLimitsAction } from "../../../extras-actions";

const n = (v: string | null | undefined) => (v == null ? "" : String(Number(v)));

export default async function PartnerClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireSession();
  // another partner's client, or nobody's: "not found"
  const { client, limits: l } = await partnerClientLimits(actor, (await params).id).catch(() => notFound());
  const t = await getTranslations();
  return (
    <>
      <PageTitle title={t("partners.limitsFor", { name: client.name })} />
      <p className="text-sm text-slate-600">
        {t("partners.limitsHelp")} {t("users.limitsHelp")}
      </p>
      <Card>
        <CardContent>
          <ActionForm action={partnerLimitsAction}>
            <input type="hidden" name="clientId" value={client.userId} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("users.maxBidPerLot")} htmlFor="maxBidPerLot">
                <Input id="maxBidPerLot" name="maxBidPerLot" inputMode="decimal" defaultValue={n(l?.maxBidPerLot)} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxExposure")} htmlFor="maxExposure">
                <Input id="maxExposure" name="maxExposure" inputMode="decimal" defaultValue={n(l?.maxExposure)} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxActiveBids")} htmlFor="maxActiveBids">
                <Input id="maxActiveBids" name="maxActiveBids" inputMode="numeric" defaultValue={l?.maxActiveBids ?? ""} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxUnpaidPurchases")} htmlFor="maxUnpaidPurchases">
                <Input id="maxUnpaidPurchases" name="maxUnpaidPurchases" inputMode="numeric" defaultValue={l?.maxUnpaidPurchases ?? ""} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.validUntil")} htmlFor="validUntil">
                <Input id="validUntil" name="validUntil" type="date" defaultValue={l?.validUntil ?? ""} />
              </Field>
              <Field label={t("users.allowedStates")} hint={t("users.allowedStatesHint")} htmlFor="allowedStates">
                <Input id="allowedStates" name="allowedStates" defaultValue={l?.allowedStates?.join(", ") ?? ""} placeholder={t("app.notSet")} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {AUCTIONS.map((a) => (
                <Check key={a} name="allowedAuctions" value={a} defaultChecked={l?.allowedAuctions?.includes(a)} label={t(`auctions.${a}`)} />
              ))}
            </div>
            <div className="flex gap-4">
              {BID_TYPES.map((b) => (
                <Check key={b} name="bidTypes" value={b} defaultChecked={l?.bidTypes?.includes(b)} label={t(`bidTypes.${b}`)} />
              ))}
            </div>
            <SubmitButton>{t("users.saveLimits")}</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
