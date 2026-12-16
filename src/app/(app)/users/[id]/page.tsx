import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { RoleBadges } from "@/components/role-badges";
import { RolesGrid } from "@/components/roles-grid";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { NotFoundError } from "@/lib/errors";
import { requireSession } from "@/server/auth/session";
import { AUCTIONS, BID_TYPES } from "@/server/db/schema";
import { isOwner, officeScope, policy } from "@/server/policy";
import { getLimits } from "@/server/services/limits";
import { getUser, listOffices } from "@/server/services/users";
import { listAccounts, listBidderCandidates } from "@/server/services/accounts";
import { Select } from "@/components/ui/form";
import { endSessionsAction, setLimitsAction, setRolesAction, setStatusAction } from "../actions";

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireSession();
  const { id } = await params;
  const u = await getUser(actor, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const t = await getTranslations();
  const f = await getFormatter();
  const offices = await listOffices();
  const limits = await getLimits(actor, id);
  const canRoles = policy.editUserRoles(actor, u.target);
  const canLimits = policy.editLimits(actor);
  const [accounts, bidders] = canLimits ? await Promise.all([listAccounts(actor), listBidderCandidates(actor)]) : [[], []];
  const scope = officeScope(actor, "manager");
  const targetIsOwner = u.roles.some((r) => r.role === "owner");
  // show the offices the actor works with, plus any the person already has a role in
  const gridOffices = offices.filter((o) => scope === null || scope.includes(o.id) || u.roles.some((r) => r.officeId === o.id));
  const money = (v: string | null) => (v === null ? "" : String(Number(v)));

  return (
    <>
      <PageTitle title={u.name} />
      <Card>
        <CardHeader>
          <CardTitle>{t("users.details")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>{u.email}</p>
          <p className="flex flex-wrap items-center gap-2">
            {u.status === "active" ? <Badge tone="green">{t("users.active")}</Badge> : <Badge tone="red">{t("users.disabled")}</Badge>}
            <span>
              {t("users.twoFactor")}: {u.twoFactorEnabled ? t("users.on") : t("users.off")}
            </span>
            <span className="text-slate-500">
              {t("users.since")}: {f.dateTime(u.createdAt, { dateStyle: "medium" })}
            </span>
          </p>
          {policy.disableUser(actor, u.target) ? (
            <ActionForm action={setStatusAction} className="space-y-2 pt-2">
              <input type="hidden" name="userId" value={u.id} />
              <input type="hidden" name="status" value={u.status === "active" ? "disabled" : "active"} />
              <SubmitButton variant={u.status === "active" ? "destructive" : "outline"} size="sm">
                {u.status === "active" ? t("users.disable") : t("users.enable")}
              </SubmitButton>
              <Hint>{t("users.disableHint")}</Hint>
            </ActionForm>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("users.roles")}</CardTitle>
        </CardHeader>
        <CardContent>
          {canRoles ? (
            <ActionForm action={setRolesAction}>
              <input type="hidden" name="userId" value={u.id} />
              <RolesGrid offices={gridOffices} selected={u.roles} grantable={(r) => policy.grantRoles(actor, [r])} ownerAllowed={isOwner(actor)} />
              <SubmitButton>{t("users.saveRoles")}</SubmitButton>
            </ActionForm>
          ) : (
            <RoleBadges roles={u.roles} offices={offices} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("users.limits")}</CardTitle>
        </CardHeader>
        <CardContent>
          {targetIsOwner ? <p className="mb-3 rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{t("users.ownerExempt")}</p> : null}
          <ActionForm action={setLimitsAction}>
            <input type="hidden" name="userId" value={u.id} />
            <p className="text-sm text-slate-600">{t("users.limitsHelp")}</p>
            <fieldset disabled={!canLimits} className="grid gap-4 sm:grid-cols-2">
              <Field label={t("users.maxBidPerLot")} htmlFor="maxBidPerLot">
                <Input id="maxBidPerLot" name="maxBidPerLot" inputMode="decimal" defaultValue={money(limits.maxBidPerLot)} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxExposure")} htmlFor="maxExposure">
                <Input id="maxExposure" name="maxExposure" inputMode="decimal" defaultValue={money(limits.maxExposure)} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxActiveBids")} htmlFor="maxActiveBids">
                <Input id="maxActiveBids" name="maxActiveBids" inputMode="numeric" defaultValue={limits.maxActiveBids ?? ""} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.maxUnpaidPurchases")} htmlFor="maxUnpaidPurchases">
                <Input id="maxUnpaidPurchases" name="maxUnpaidPurchases" inputMode="numeric" defaultValue={limits.maxUnpaidPurchases ?? ""} placeholder={t("app.notSet")} />
              </Field>
              <Field label={t("users.autoApproveAmount")} hint={t("users.autoApproveHint")} htmlFor="autoApproveAmount">
                <Input id="autoApproveAmount" name="autoApproveAmount" inputMode="decimal" defaultValue={money(limits.autoApproveAmount)} />
              </Field>
              <Field label={t("users.validUntil")} htmlFor="validUntil">
                <Input id="validUntil" name="validUntil" type="date" defaultValue={limits.validUntil ?? ""} />
              </Field>
              <Field label={t("users.allowedStates")} hint={t("users.allowedStatesHint")} htmlFor="allowedStates">
                <Input id="allowedStates" name="allowedStates" defaultValue={limits.allowedStates?.join(", ") ?? ""} placeholder={t("app.notSet")} />
              </Field>
              {canLimits ? (
                <>
                  <Field label={t("users.defaultAccount")} htmlFor="defaultAccountId">
                    <Select id="defaultAccountId" name="defaultAccountId" defaultValue={limits.defaultAccountId ?? ""}>
                      <option value="">{t("app.notSet")}</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("users.defaultBidder")} htmlFor="defaultBidderId">
                    <Select id="defaultBidderId" name="defaultBidderId" defaultValue={limits.defaultBidderId ?? ""}>
                      <option value="">{t("app.notSet")}</option>
                      {bidders.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </>
              ) : null}
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">{t("users.allowedAuctions")}</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {AUCTIONS.map((a) => (
                      <Check key={a} name="allowedAuctions" value={a} defaultChecked={limits.allowedAuctions?.includes(a)} label={t(`auctions.${a}`)} />
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">{t("users.bidTypes")}</p>
                  <div className="flex gap-4">
                    {BID_TYPES.map((b) => (
                      <Check key={b} name="bidTypes" value={b} defaultChecked={limits.bidTypes?.includes(b)} label={t(`bidTypes.${b}`)} />
                    ))}
                  </div>
                </div>
              </div>
            </fieldset>
            {canLimits ? <SubmitButton>{t("users.saveLimits")}</SubmitButton> : <Hint>{t("users.limitsReadOnly")}</Hint>}
          </ActionForm>
        </CardContent>
      </Card>

      {policy.endSessions(actor, u.target) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("users.sessions")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {u.sessions.length === 0 ? (
              <p className="text-sm text-slate-500">{t("users.noSessions")}</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>{t("users.sessionStarted")}</Th>
                    <Th>{t("users.ip")}</Th>
                    <Th>{t("users.device")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {u.sessions.map((s) => (
                    <tr key={s.id}>
                      <Td className="whitespace-nowrap">{f.dateTime(s.createdAt, { dateStyle: "medium", timeStyle: "short" })}</Td>
                      <Td>{s.ipAddress || "–"}</Td>
                      <Td className="max-w-xs truncate">{s.userAgent || "–"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <ActionForm action={endSessionsAction}>
              <input type="hidden" name="userId" value={u.id} />
              <SubmitButton variant="outline" size="sm">
                {t("users.endSessions")}
              </SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
