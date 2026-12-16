import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { NotFoundError } from "@/lib/errors";
import { requirePage } from "@/server/auth/session";
import { BIDDER_STATUSES } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { getAccount, listBidderCandidates } from "@/server/services/accounts";
import { listOffices } from "@/server/services/users";
import { AccountForm } from "../account-form";
import { revealBuyerNumberAction, saveBidderAction } from "../actions";
import { healthWarnings } from "../health";

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.seeAccounts);
  const { id } = await params;
  const acc = await getAccount(actor, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const t = await getTranslations();
  const f = await getFormatter();
  const canManage = policy.manageAccounts(actor);
  const [offices, candidates] = await Promise.all([listOffices(), canManage ? listBidderCandidates(actor) : Promise.resolve([])]);
  const warnings = healthWarnings(acc.health, t);
  const tone = { pending: "amber", confirmed: "green", revoked: "neutral" } as const;

  return (
    <>
      <PageTitle title={acc.label}>
        <Badge tone="blue">{t(`auctions.${acc.auction}`)}</Badge>
      </PageTitle>

      <Card>
        <CardHeader>
          <CardTitle>{t("accounts.health")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-1 text-sm" data-testid="health">
            {warnings.map((w) => (
              <li key={w.text} className="flex items-start gap-2">
                <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${w.tone === "red" ? "bg-red-600" : w.tone === "amber" ? "bg-amber-500" : "bg-emerald-500"}`} />
                <span>{w.text}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("accounts.edit")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <AccountForm values={acc} offices={offices} readOnly={!canManage} />
          {policy.revealBuyerNumber(actor) && acc.buyerNumberMasked ? (
            <ActionForm action={revealBuyerNumberAction} className="space-y-2 border-t border-slate-100 pt-4">
              <input type="hidden" name="id" value={acc.id} />
              <SubmitButton variant="outline" size="sm">
                {t("accounts.reveal")}
              </SubmitButton>
              <Hint>{t("accounts.revealNote")}</Hint>
            </ActionForm>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("accounts.bidders")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-600">{t("accounts.biddersHelp")}</p>
          {acc.bidders.length === 0 ? (
            <p className="text-sm text-slate-500">{t("accounts.noBidders")}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t("accounts.person")}</Th>
                  <Th>{t("accounts.approvedOn")}</Th>
                  <Th>{t("accounts.bidderStatus")}</Th>
                </tr>
              </thead>
              <tbody>
                {acc.bidders.map((b) => (
                  <tr key={b.id}>
                    <Td>
                      {b.name}
                      <span className="block text-xs text-slate-500">{b.email}</span>
                    </Td>
                    <Td>{b.approvedOn ? f.dateTime(new Date(b.approvedOn + "T00:00:00Z"), { dateStyle: "medium", timeZone: "UTC" }) : t("app.notSet")}</Td>
                    <Td>
                      <Badge tone={tone[b.status]}>{t(`accounts.${b.status}`)}</Badge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {canManage ? (
            candidates.length === 0 ? (
              <p className="text-sm text-slate-500">{t("accounts.noCandidates")}</p>
            ) : (
              <ActionForm action={saveBidderAction} className="space-y-4 border-t border-slate-100 pt-4">
                <input type="hidden" name="accountId" value={acc.id} />
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t("accounts.person")} htmlFor="userId">
                    <Select id="userId" name="userId" required>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.email})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("accounts.approvedOn")} htmlFor="approvedOn">
                    <Input id="approvedOn" name="approvedOn" type="date" />
                  </Field>
                  <Field label={t("accounts.bidderStatus")} htmlFor="status">
                    <Select id="status" name="status" defaultValue="pending">
                      {BIDDER_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {t(`accounts.${s}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <SubmitButton variant="outline">{t("accounts.addBidder")}</SubmitButton>
              </ActionForm>
            )
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
