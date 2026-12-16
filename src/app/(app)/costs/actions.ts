"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { AppError } from "@/lib/errors";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { assignPriceList, confirmCustomsProfile, createCustomsVersion, createFeeTable, createPriceList, createPriceListVersion, saveTitleRule, setManualRate } from "@/server/services/cost-tables";
import { importPriceListWorkbook } from "@/server/services/price-list-excel";

const fields = (d: FormData, names: string[]) => Object.fromEntries(names.map((n) => [n, str(d, n)]));

export async function createFeeTableAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await createFeeTable(actor, fields(data, ["kind", "auction", "name", "feeTier", "paymentMethod", "bidType", "startsOn", "steps"]));
    revalidatePath("/costs/fees");
  });
}

export async function createPriceListAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = await createPriceList(actor, str(data, "name"));
    redirect(`/costs/price-lists/${id}`);
  });
}

/** "a; b; c" lines to rows */
function lines(text: string, width: number): string[][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l, i) => {
      const parts = l.split(/[;\t]/).map((p) => p.trim());
      if (parts.length > width) throw new AppError("stepLine", { line: i + 1 });
      return Array.from({ length: width }, (_, k) => parts[k] ?? "");
    });
}

export async function createVersionAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const days = (v: string) => (v === "" ? null : Number(v));
    await createPriceListVersion(actor, str(data, "priceListId"), {
      startsOn: str(data, "startsOn"),
      serviceFeeFixed: str(data, "serviceFeeFixed"),
      serviceFeePercent: str(data, "serviceFeePercent"),
      note: str(data, "note"),
      routes: [
        ...lines(str(data, "us"), 6).map((r) => ({ leg: "us", fromState: r[0], fromYard: r[1], viaPort: r[2], toPort: "", cost: r[3], price: r[4], days: days(r[5]!) })),
        ...lines(str(data, "sea"), 5).map((r) => ({ leg: "sea", fromState: "", fromYard: "", viaPort: r[0], toPort: r[1], cost: r[2], price: r[3], days: days(r[4]!) })),
      ],
      extras: lines(str(data, "extras"), 5).map((r) => ({ code: r[0], label: r[1], mode: r[2], cost: r[3], price: r[4] })),
    });
    revalidatePath("/costs", "layout");
  });
}

export async function importExcelAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("notExcel");
    if (file.size > 20 * 1024 * 1024 || !/\.xlsx$/i.test(file.name)) throw new AppError("notExcel");
    await importPriceListWorkbook(actor, str(data, "priceListId"), await file.arrayBuffer(), str(data, "startsOn") || null);
    revalidatePath("/costs", "layout");
  });
}

export async function assignPriceListAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await assignPriceList(actor, str(data, "clientId"), str(data, "priceListId") || null);
    revalidatePath("/clients", "layout");
  });
}

export async function createCustomsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await createCustomsVersion(
      actor,
      fields(data, ["startsOn", "youngMaxAge", "youngPerCc", "oldPerCc", "hybridPercentOff", "hybridMaxAge", "rhdFactor", "electricRhdFlat", "dutyPerCc", "dutyPerYearPercent", "fixedFees", "fixedFeeLines", "vat", "vatPercent"]),
    );
    revalidatePath("/costs/customs");
  });
}

export async function confirmCustomsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await confirmCustomsProfile(actor, str(data, "id"));
    revalidatePath("/costs", "layout");
  });
}

export async function saveTitleAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await saveTitleRule(actor, fields(data, ["state", "titleType", "exportable", "extraCost", "extraDays", "note", "startsOn"]));
    revalidatePath("/costs/titles");
  });
}

export async function setRateAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setManualRate(actor, fields(data, ["day", "rate"]));
    revalidatePath("/costs/rates");
  });
}
