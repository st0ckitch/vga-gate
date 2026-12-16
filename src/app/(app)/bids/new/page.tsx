import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { dateTimeIn } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { isOwner, isStaff, policy } from "@/server/policy";
import { getBid } from "@/server/services/bids";
import { listClients } from "@/server/services/clients";
import { getLot } from "@/server/services/lots";
import { listOffices } from "@/server/services/users";
import { createBidAction } from "../actions";

export default async function NewBidPage({ searchParams }: { searchParams: Promise<{ lot?: string; parent?: string }> }) {
  const actor = await requirePage(policy.requestBid);
  const sp = await searchParams;
  const t = await getTranslations();
  const locale = await getLocale();
  const { lot } = await getLot(actor, sp.lot ?? "").catch(() => notFound());
  const parent = sp.parent ? await getBid(actor, sp.parent).catch(() => notFound()) : null;
  const staff = isStaff(actor);
  const clients = staff ? await listClients(actor) : [];
  const mine = new Set(actor.roles.map((r) => r.officeId));
  const offices = staff ? (await listOffices()).filter((o) => isOwner(actor) || mine.has(o.id)) : [];
  return (
    <>
      <PageTitle title={t("bids.newFor", { lot: lot.lotNumber })} />
      <p className="text-sm text-slate-600">
        {[lot.year, lot.make, lot.model].filter(Boolean).join(" ")} · {lot.saleAt ? dateTimeIn(lot.saleAt, actor.timeZone, locale) : t("bids.noSale")}
      </p>
      <Card>
        <CardContent>
          <ActionForm action={createBidAction}>
            <input type="hidden" name="lotId" value={lot.id} />
            {parent ? <input type="hidden" name="parentId" value={parent.bid.id} /> : null}
            {parent ? <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{t("bids.raiseOf")}</p> : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("bids.max")} htmlFor="maxAmount">
                <Input id="maxAmount" name="maxAmount" inputMode="decimal" required className="h-12 text-lg" />
              </Field>
              <Field label={t("bids.type")} htmlFor="bidType">
                <Select id="bidType" name="bidType" className="h-12">
                  <option value="pre_bid">{t("bidTypes.pre_bid")}</option>
                  <option value="live">{t("bidTypes.live")}</option>
                </Select>
              </Field>
              {staff ? (
                <Field label={t("bids.client")} htmlFor="clientId">
                  <Select id="clientId" name="clientId">
                    <option value="">{t("bids.noClient")}</option>
                    {clients.map((c) => (
                      <option key={c.userId} value={c.userId}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {offices.length > 1 ? (
                <Field label={t("bids.office")} htmlFor="officeId">
                  <Select id="officeId" name="officeId">
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : offices[0] ? (
                <input type="hidden" name="officeId" value={offices[0].id} />
              ) : null}
            </div>
            <Field label={t("bids.note")} htmlFor="note">
              <Textarea id="note" name="note" maxLength={1000} />
            </Field>
            <SubmitButton size="lg" className="w-full sm:w-auto">
              {t("bids.send")}
            </SubmitButton>
            <Hint>{t("bids.noBidding")}</Hint>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
