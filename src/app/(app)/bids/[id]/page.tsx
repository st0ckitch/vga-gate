import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BidStatusBadge } from "@/components/bid-status";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { auctionLotUrl } from "@/lib/auction-links";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { approvalContext, getBid, lotBidQueue } from "@/server/services/bids";
import { approveBidAction, awaitingAction, cancelBidAction, lostAction, placedAction, rejectBidAction, submitBidAction, wonAction } from "../actions";

export default async function BidPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(policy.requestBid);
  const { id } = await params;
  const data = await getBid(actor, id).catch(() => notFound());
  const b = data.bid;
  const t = await getTranslations();
  const tl = await getTranslations("limits");
  const locale = await getLocale();
  const usd = (v: string | null) => (v ? money(v, b.currency, locale) : "");
  const who = { requesterId: b.requesterId, clientId: b.clientId, officeId: b.officeId, bidderId: data.staff ? data.bid.bidderId : null };
  const canApprove = b.status === "requested" && policy.approveBid(actor, who);
  const ctx = canApprove ? await approvalContext(actor, id) : null;
  const queue = await lotBidQueue(actor, b.lot.id);
  const canCancel = ["draft", "requested", "approved"].includes(b.status) && policy.cancelBid(actor, who);
  const canPlace = data.staff && b.status === "approved" && policy.recordPlaced(actor, who);
  const canResult = data.staff && (b.status === "placed" || b.status === "awaiting_seller") && policy.recordResult(actor, who);
  const url = auctionLotUrl({ auction: b.lot.auction, lotNumber: b.lot.lotNumber, link: b.lot.link });
  const isMoney = (l: string) => l === "maxBidPerLot" || l === "maxExposure";

  return (
    <>
      <PageTitle title={`${t("bids.lot")} ${b.lot.lotNumber}`}>
        <BidStatusBadge status={b.status} over={b.overLimit} />
      </PageTitle>
      <Card>
        <CardContent className="space-y-2 text-sm">
          <p className="text-base">
            <Link className="text-brand underline" href={`/lots/${b.lot.id}`}>
              {[b.lot.year, b.lot.make, b.lot.model].filter(Boolean).join(" ") || b.lot.lotNumber}
            </Link>{" "}
            · {b.lot.saleAt ? dateTimeIn(b.lot.saleAt, actor.timeZone, locale) : t("bids.noSale")}
          </p>
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.amount")}</dt><dd className="font-semibold">{usd(b.maxAmount)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.type")}</dt><dd>{t(`bidTypes.${b.bidType}`)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.requester")}</dt><dd>{b.requesterName}</dd></div>
            {b.placedAmount ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.placed")}</dt><dd className={b.overLimit && Number(b.placedAmount) > Number(b.maxAmount) ? "font-bold text-red-700" : ""}>{usd(b.placedAmount)}</dd></div> : null}
            {b.finalPrice ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.final")}</dt><dd className={Number(b.finalPrice) > Number(b.maxAmount) ? "font-bold text-red-700" : ""}>{usd(b.finalPrice)}</dd></div> : null}
            {data.staff && data.bid.clientName ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.client")}</dt><dd>{data.bid.clientName}</dd></div> : null}
            {data.staff && data.bid.account ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.account")}</dt><dd>{data.bid.account.label}</dd></div> : null}
            {data.staff && data.bid.bidderName ? <div className="flex justify-between gap-3"><dt className="text-slate-500">{t("bids.assignedTo")}</dt><dd>{data.bid.bidderName}</dd></div> : null}
          </dl>
          {b.note ? <p className="rounded-md bg-slate-50 px-3 py-2">{b.note}</p> : null}
          {data.staff && data.bid.staffNote ? <p className="rounded-md bg-amber-50 px-3 py-2">{t("bids.staffNote")}: {data.bid.staffNote}</p> : null}
          {data.staff && data.bid.limitOverrideReason ? <p className="rounded-md bg-red-50 px-3 py-2 text-red-900">{t("bids.limitOverride")}: {data.bid.limitOverrideReason}</p> : null}
          {data.staff && data.bid.overdueOverrideReason ? <p className="rounded-md bg-red-50 px-3 py-2 text-red-900">{t("bids.overdueOverride")}: {data.bid.overdueOverrideReason}</p> : null}
          {b.rejectReason ? <p role="status" className="rounded-md bg-red-50 px-3 py-2 text-red-900">{t("bids.rejectReason")}: {b.rejectReason}</p> : null}
          {b.overLimit ? <p role="alert" className="rounded-md bg-red-600 px-3 py-2 font-semibold text-white">{t("bids.over")}</p> : null}
          {data.staff && data.bid.purchaseId ? (
            <Link className="text-brand underline" href="/purchases">
              {t("bids.purchase")}
            </Link>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            {["approved", "placed", "awaiting_seller"].includes(b.status) || b.status === "requested" ? (
              <Link href={`/bids/new?lot=${b.lot.id}&parent=${b.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {t("bids.raise")}
              </Link>
            ) : null}
            {canCancel ? (
              <ActionForm action={cancelBidAction} className="space-y-1">
                <input type="hidden" name="id" value={b.id} />
                <SubmitButton variant="outline" size="sm">
                  {t("bids.cancel")}
                </SubmitButton>
              </ActionForm>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {b.status === "draft" ? (
        <Card>
          <CardContent>
            <ActionForm action={submitBidAction}>
              <input type="hidden" name="id" value={b.id} />
              <p className="text-sm text-slate-600">{t("bids.draftHelp")}</p>
              {policy.approveBid(actor, who) ? (
                <Field label={t("bids.overrideReason")} htmlFor="overrideReason">
                  <Input id="overrideReason" name="overrideReason" maxLength={500} />
                </Field>
              ) : null}
              <SubmitButton>{t("bids.sendAgain")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}

      {ctx ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("bids.approveTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {ctx.selfApprovalBlocked ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{t("bids.selfBlocked")}</p> : null}
            <div className="text-sm" data-testid="limits-now">
              <p className="font-medium">{t("bids.limitsNow")}</p>
              <p className="text-slate-600">{t("bids.usage", { active: ctx.usage.activeBids, unpaid: ctx.usage.unpaidPurchases, exposure: money(ctx.usage.exposure, "USD", locale) })}</p>
              {ctx.failures.length === 0 ? (
                <p className="text-emerald-700">{t("bids.limitsOk")}</p>
              ) : (
                <ul className="list-disc pl-5 text-red-800">
                  {ctx.failures.map((f) => (
                    <li key={f.limit}>
                      {f.reason === "exceeded"
                        ? tl("exceeded", { name: tl(`name_${f.limit}`), by: isMoney(f.limit) ? money(f.by ?? "0") : (f.by ?? ""), limit: isMoney(f.limit) ? money(f.limitValue ?? "0") : (f.limitValue ?? "") })
                        : f.reason === "expired"
                          ? tl("expired", { name: tl(`name_${f.limit}`), date: f.limitValue ?? "" })
                          : tl(f.reason, { name: tl(`name_${f.limit}`) })}
                    </li>
                  ))}
                </ul>
              )}
              {ctx.overridden && data.staff ? <p className="text-slate-600">{t("bids.overridden", { reason: data.bid.limitOverrideReason ?? "" })}</p> : null}
            </div>
            {ctx.accounts.length === 0 ? (
              <p className="text-sm text-red-800">{t("bids.noAccounts")}</p>
            ) : (
              <ActionForm action={approveBidAction}>
                <input type="hidden" name="id" value={b.id} />
                <Field label={`${t("bids.account")} · ${t("bids.bidder")}`} htmlFor="assignment">
                  <Select id="assignment" name="assignment" required>
                    {ctx.accounts.flatMap((a) =>
                      a.bidders.length
                        ? a.bidders.map((p) => (
                            <option key={`${a.id}:${p.userId}`} value={`${a.id}:${p.userId}`}>
                              {a.label} · {p.name}
                              {a.overdue ? ` (${t("bids.overdueWarn")})` : ""}
                            </option>
                          ))
                        : [
                            <option key={a.id} value="" disabled>
                              {a.label} · {t("bids.noBidders")}
                            </option>,
                          ],
                    )}
                  </Select>
                </Field>
                {ctx.title.exportable === "ask" ? (
                  <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <p>{t("bids.titleAsk", { state: b.lot.titleState ?? b.lot.state ?? "?", title: b.lot.titleType ?? "?" })}</p>
                    <Check name="titleConfirmed" label={t("bids.titleConfirm")} />
                  </div>
                ) : null}
                {ctx.title.exportable === "no" ? <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-900">{t("errors.titleNotExportable")}</p> : null}
                {ctx.title.note ? <Hint>{t("bids.titleNote", { note: ctx.title.note })}</Hint> : null}
                {ctx.failures.length && !ctx.overridden ? (
                  <Field label={t("bids.limitOverride")} htmlFor="limitOverrideReason">
                    <Input id="limitOverrideReason" name="limitOverrideReason" maxLength={500} />
                  </Field>
                ) : null}
                {ctx.accounts.some((a) => a.overdue) ? (
                  <Field label={t("bids.overdueOverride")} htmlFor="overdueOverrideReason">
                    <Input id="overdueOverrideReason" name="overdueOverrideReason" maxLength={500} />
                  </Field>
                ) : null}
                <Field label={t("bids.staffNote")} htmlFor="staffNote">
                  <Input id="staffNote" name="staffNote" maxLength={1000} />
                </Field>
                <SubmitButton>{t("bids.approve")}</SubmitButton>
              </ActionForm>
            )}
            <ActionForm action={rejectBidAction} className="space-y-2 border-t border-slate-100 pt-4">
              <input type="hidden" name="id" value={b.id} />
              <Field label={t("bids.rejectReason")} htmlFor="reason">
                <Textarea id="reason" name="reason" required minLength={3} maxLength={500} />
              </Field>
              <SubmitButton variant="destructive">{t("bids.reject")}</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}

      {canPlace || canResult ? (
        <Card>
          <CardContent className="space-y-4">
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}>
                {t("bids.open")} ↗
              </a>
            ) : null}
            {canPlace ? (
              <ActionForm action={placedAction}>
                <input type="hidden" name="id" value={b.id} />
                <Field label={t("bids.placedAmount")} htmlFor="amount">
                  <Input id="amount" name="amount" inputMode="decimal" required className="h-12 text-lg" />
                </Field>
                <SubmitButton size="lg" className="w-full">
                  {t("bids.recordPlaced")}
                </SubmitButton>
              </ActionForm>
            ) : null}
            {canResult ? (
              <div className="space-y-3">
                <ActionForm action={wonAction}>
                  <input type="hidden" name="id" value={b.id} />
                  <Field label={t("bids.finalPrice")} htmlFor="finalPrice">
                    <Input id="finalPrice" name="finalPrice" inputMode="decimal" required className="h-12 text-lg" />
                  </Field>
                  <SubmitButton size="lg" className="w-full">
                    {t("bids.recordWon")}
                  </SubmitButton>
                </ActionForm>
                <div className="grid gap-2 sm:grid-cols-2">
                  {b.status === "placed" ? (
                    <ActionForm action={awaitingAction}>
                      <input type="hidden" name="id" value={b.id} />
                      <SubmitButton variant="outline" size="lg" className="w-full">
                        {t("bids.awaiting")}
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                  <ActionForm action={lostAction}>
                    <input type="hidden" name="id" value={b.id} />
                    <SubmitButton variant="outline" size="lg" className="w-full">
                      {t("bids.recordLost")}
                    </SubmitButton>
                  </ActionForm>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {queue.queue.length > 1 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("bids.queue")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm" data-testid="queue">
            <p className="text-slate-600">{t("bids.queueHelp")}</p>
            <ol className="space-y-1">
              {queue.queue.map((q) => (
                <li key={q.position} className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-500">{t("bids.position", { n: q.position })}</span>
                  <BidStatusBadge status={q.status} />
                  {q.own ? (
                    <Link className={q.id === b.id ? "font-semibold" : "text-brand underline"} href={`/bids/${q.id}`}>
                      {q.requesterName} · {usd(q.maxAmount)}
                    </Link>
                  ) : (
                    <span className="text-slate-500">{t("bids.someoneElse")}</span>
                  )}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("bids.timeline")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="space-y-2 border-l-2 border-slate-200 pl-4 text-sm" data-testid="timeline">
            {b.events.map((e, i) => (
              <li key={i}>
                <Badge>{t(`bids.s_${e.toStatus}`)}</Badge> <span className="text-slate-500">{dateTimeIn(e.at, actor.timeZone, locale)}</span>
                {e.actorName ? ` · ${e.actorName === "system" ? t("log.system") : e.actorName}` : ""}
                {e.note ? <span className="block text-slate-600">{e.note === "automatic" ? t("bids.auto") : e.note}</span> : null}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </>
  );
}
