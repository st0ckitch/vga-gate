import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BidStatusBadge } from "@/components/bid-status";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requireSession } from "@/server/auth/session";
import { partnerHome } from "@/server/services/partners";
import { partnerInviteAction } from "../extras-actions";

export default async function PartnerPage() {
  const actor = await requireSession();
  // not a partner, or partners switched off: the page does not exist
  const h = await partnerHome(actor).catch(() => notFound());
  const t = await getTranslations();
  const locale = await getLocale();
  const cap = (v: string | null) => (v === null ? t("app.notSet") : money(v, "USD", locale));
  const name = (id: string | null) => h.clients.find((c) => c.userId === id)?.name ?? "";
  return (
    <>
      <PageTitle title={`${t("partners.mine")} · ${h.partner.name}`} />
      <p className="text-sm text-slate-600">{t("partners.caps", { clients: h.partner.maxClients ?? t("app.notSet"), bid: cap(h.partner.maxBidPerLotCap), exposure: cap(h.partner.maxExposureCap) })}</p>
      <Card>
        {h.clients.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("partners.noClients")}</p>
          </CardContent>
        ) : (
          <Table data-testid="partner-clients">
            <thead>
              <tr>
                <Th>{t("partners.client")}</Th>
                <Th>{t("users.maxBidPerLot")}</Th>
                <Th>{t("users.maxExposure")}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {h.clients.map((c) => (
                <tr key={c.userId}>
                  <Td>
                    {c.name}
                    <span className="block text-xs text-slate-500">{c.email}</span>
                  </Td>
                  <Td>{cap(c.maxBidPerLot)}</Td>
                  <Td>{cap(c.maxExposure)}</Td>
                  <Td>
                    <Link className="text-brand underline" href={`/partner/clients/${c.userId}`}>
                      {t("partners.limits")}
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("partners.invite")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ActionForm action={partnerInviteAction} className="flex flex-wrap items-end gap-3 space-y-0" resetOnSuccess>
            <Field label={t("users.name")} htmlFor="name">
              <Input id="name" name="name" required maxLength={120} />
            </Field>
            <Field label={t("users.email")} htmlFor="email">
              <Input id="email" name="email" type="email" required />
            </Field>
            <SubmitButton>{t("users.sendInvite")}</SubmitButton>
          </ActionForm>
          {h.pending.length ? (
            <p className="text-sm text-slate-600">
              {t("partners.pending")}: {h.pending.map((p) => p.email).join(", ")}
            </p>
          ) : null}
        </CardContent>
      </Card>
      {h.bids.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("partners.requests")}</CardTitle>
          </CardHeader>
          <Table>
            <tbody>
              {h.bids.map((b) => (
                <tr key={b.id}>
                  <Td>{name(b.clientId)}</Td>
                  <Td>{b.lotNumber}</Td>
                  <Td>{money(b.maxAmount, "USD", locale)}</Td>
                  <Td>
                    <BidStatusBadge status={b.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
      {h.purchases.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("partners.purchases")}</CardTitle>
          </CardHeader>
          <Table>
            <tbody>
              {h.purchases.map((p) => (
                <tr key={p.id}>
                  <Td>{name(p.clientId)}</Td>
                  <Td>{p.lotNumber}</Td>
                  <Td>{money(p.amount, "USD", locale)}</Td>
                  <Td>{t(`purchases.st_${p.stage}`)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </>
  );
}
