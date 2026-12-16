import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import { z } from "zod";
import { ForbiddenError } from "@/lib/errors";
import { D, type Decimal } from "@/lib/money";
import { db } from "../db/client";
import { auctionAccount, bidRequest, invoice, lot, office, purchase, purchaseCost, quote, user } from "../db/schema";
import { type Actor, isOwner, officesWith, policy } from "../policy";
import { parse } from "./common";

export const REPORT_GROUPS = ["person", "office", "account", "auction", "month"] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export type ReportRow = {
  key: string;
  label: string;
  requested: number;
  approved: number;
  placed: number;
  won: number;
  /** won / placed, in percent. null when nothing was placed */
  winRate: string | null;
  /** final prices of won cars */
  spend: string;
  /** invoiced minus real cost, over the purchases that have both. null when none has */
  margin: string | null;
  /** owed to the auction on won cars */
  unpaid: string;
  /** real cost as a percentage of the estimate, over the lines that have both. null when none */
  estimateAccuracy: string | null;
};

const input = z.object({ group: z.enum(REPORT_GROUPS).default("month"), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

/**
 * By person, office, account, auction or month. The period is by the date the request was made.
 * The owner sees everything; a manager or accountant sees their own offices.
 */
export async function report(actor: Actor, raw: unknown): Promise<{ group: ReportGroup; from: string; to: string; rows: ReportRow[]; totals: ReportRow }> {
  if (!policy.seeReports(actor)) throw new ForbiddenError();
  const v = parse(input, raw);
  const offices = isOwner(actor) ? null : [...new Set([...officesWith(actor, "manager"), ...officesWith(actor, "accountant")])];
  if (offices !== null && offices.length === 0) throw new ForbiddenError();
  const until = new Date(Date.parse(v.to + "T00:00:00Z") + 86400000);

  const rows = await db
    .select({
      id: bidRequest.id, status: bidRequest.status, approvedAt: bidRequest.approvedAt, placedAt: bidRequest.placedAt, createdAt: bidRequest.createdAt,
      requesterId: bidRequest.requesterId, requesterName: user.name, officeId: bidRequest.officeId, officeName: office.name,
      accountId: bidRequest.accountId, accountLabel: auctionAccount.label, auction: lot.auction,
      purchaseId: purchase.id, amount: purchase.amount, auctionFees: purchase.auctionFees, paidAt: purchase.paidAt, quoteId: purchase.quoteId,
    })
    .from(bidRequest)
    .innerJoin(lot, eq(lot.id, bidRequest.lotId))
    .innerJoin(user, eq(user.id, bidRequest.requesterId))
    .leftJoin(office, eq(office.id, bidRequest.officeId))
    .leftJoin(auctionAccount, eq(auctionAccount.id, bidRequest.accountId))
    .leftJoin(purchase, eq(purchase.bidRequestId, bidRequest.id))
    .where(and(ne(bidRequest.status, "draft"), gte(bidRequest.createdAt, new Date(v.from + "T00:00:00Z")), lt(bidRequest.createdAt, until), offices ? inArray(bidRequest.officeId, offices) : undefined));

  const purchaseIds = rows.map((r) => r.purchaseId).filter((x): x is string => !!x);
  const quoteIds = rows.map((r) => r.quoteId).filter((x): x is string => !!x);
  const [costs, invoices, quotes] = await Promise.all([
    purchaseIds.length ? db.select().from(purchaseCost).where(inArray(purchaseCost.purchaseId, purchaseIds)) : [],
    purchaseIds.length ? db.select({ purchaseId: invoice.purchaseId, total: sql<string>`sum(${invoice.total})::text` }).from(invoice).where(and(inArray(invoice.purchaseId, purchaseIds), eq(invoice.status, "sent"))).groupBy(invoice.purchaseId) : [],
    quoteIds.length ? db.select({ id: quote.id, lines: quote.lines }).from(quote).where(inArray(quote.id, quoteIds)) : [],
  ]);

  type Acc = { label: string; requested: number; approved: number; placed: number; won: number; spend: Decimal; unpaid: Decimal; margin: Decimal | null; est: Decimal; real: Decimal };
  const empty = (label: string): Acc => ({ label, requested: 0, approved: 0, placed: 0, won: 0, spend: D(0), unpaid: D(0), margin: null, est: D(0), real: D(0) });
  const groups = new Map<string, Acc>();
  const total = empty("");
  const keyOf = (r: (typeof rows)[number]): [string, string] => {
    switch (v.group) {
      case "person": return [r.requesterId, r.requesterName];
      case "office": return [r.officeId ?? "-", r.officeName ?? "–"];
      case "account": return [r.accountId ?? "-", r.accountLabel ?? "–"];
      case "auction": return [r.auction, r.auction];
      case "month": return [r.createdAt.toISOString().slice(0, 7), r.createdAt.toISOString().slice(0, 7)];
    }
  };

  for (const r of rows) {
    const [key, label] = keyOf(r);
    if (!groups.has(key)) groups.set(key, empty(label));
    for (const a of [groups.get(key)!, total]) {
      a.requested++;
      if (r.approvedAt) a.approved++;
      if (r.placedAt) a.placed++;
      if (r.status === "won") a.won++;
      if (!r.purchaseId || !r.amount) continue;
      a.spend = a.spend.plus(r.amount);
      if (!r.paidAt) a.unpaid = a.unpaid.plus(r.amount).plus(r.auctionFees ?? 0);
      const real = costs.filter((c) => c.purchaseId === r.purchaseId);
      const invoiced = invoices.find((i) => i.purchaseId === r.purchaseId)?.total;
      // margin: what the client was invoiced, minus the car and every real cost in the same currency
      if (invoiced && real.length) {
        const realUsd = real.filter((c) => c.currency === "USD" && c.key !== "bid").reduce((s, c) => s.plus(c.amount), D(r.amount));
        a.margin = (a.margin ?? D(0)).plus(D(invoiced).minus(realUsd));
      }
      // estimate against real cost, over the lines that have both
      const lines = quotes.find((q) => q.id === r.quoteId)?.lines ?? [];
      for (const c of real) {
        const line = lines.find((l) => l.key === c.key && l.currency === c.currency);
        const est = line?.cost ?? line?.amount;
        if (!est) continue;
        a.est = a.est.plus(est);
        a.real = a.real.plus(c.amount);
      }
    }
  }
  const finish = (key: string, a: Acc): ReportRow => ({
    key, label: a.label, requested: a.requested, approved: a.approved, placed: a.placed, won: a.won,
    winRate: a.placed ? D(a.won).div(a.placed).times(100).toFixed(1) : null,
    spend: a.spend.toFixed(2), margin: a.margin ? a.margin.toFixed(2) : null, unpaid: a.unpaid.toFixed(2),
    estimateAccuracy: a.est.gt(0) ? a.real.div(a.est).times(100).toFixed(1) : null,
  });
  const out = [...groups.entries()].map(([k, a]) => finish(k, a)).sort((a, b) => a.label.localeCompare(b.label));
  return { group: v.group, from: v.from, to: v.to, rows: out, totals: finish("total", total) };
}

export async function reportExcel(r: Awaited<ReturnType<typeof report>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Report");
  ws.addRow([`By ${r.group}`, `${r.from} to ${r.to}`]).font = { bold: true };
  ws.addRow([r.group, "Requested", "Approved", "Placed", "Won", "Win rate %", "Spend USD", "Margin USD", "Unpaid USD", "Real cost as % of estimate"]).font = { bold: true };
  const n = (v: string | null) => (v === null ? "" : Number(v));
  for (const x of [...r.rows, { ...r.totals, label: "Total" }]) ws.addRow([x.label, x.requested, x.approved, x.placed, x.won, n(x.winRate), n(x.spend), n(x.margin), n(x.unpaid), n(x.estimateAccuracy)]);
  ws.columns.forEach((c) => (c.width = 16));
  ws.getColumn(1).width = 28;
  for (const c of [7, 8, 9]) ws.getColumn(c).numFmt = "#,##0.00";
  return Buffer.from(await wb.xlsx.writeBuffer());
}
