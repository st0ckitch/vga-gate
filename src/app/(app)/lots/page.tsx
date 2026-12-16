import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { dateTimeIn, money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { importFreshness, listSavedSearches, readFilters, searchLots } from "@/server/services/lots";
import { deleteSearchAction, saveSearchAction } from "./actions";

type SP = Record<string, string | string[] | undefined>;

export default async function LotsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requirePage(policy.seeLots);
  const sp = await searchParams;
  const t = await getTranslations();
  const locale = await getLocale();
  const filters = readFilters(sp);
  const after = typeof sp.after === "string" ? sp.after : undefined;
  const [{ rows, next }, saved, fresh] = await Promise.all([
    searchLots(actor, filters, after),
    listSavedSearches(actor),
    policy.importLots(actor) ? importFreshness() : Promise.resolve(null),
  ]);
  const query = new URLSearchParams(Object.entries(filters).map(([k, v]) => [k, String(v)]));
  const val = (k: keyof typeof filters) => (filters[k] === undefined ? "" : String(filters[k]));
  const text = (k: keyof typeof filters, type = "text") => (
    <Field label={t(`lots.${k}`)} htmlFor={k}>
      <Input id={k} name={k} type={type} defaultValue={val(k)} />
    </Field>
  );

  return (
    <>
      <PageTitle title={t("lots.title")}>
        {policy.manageLots(actor) ? (
          <Link href="/lots/new" className={buttonVariants({ variant: "outline" })}>
            {t("lots.new")}
          </Link>
        ) : null}
      </PageTitle>

      {fresh?.stale ? (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {fresh.lastAt ? t("lots.stale", { hours: fresh.hours ?? 0 }) : t("lots.neverImported")}{" "}
          <Link href="/imports" className="underline">
            {t("nav.imports")}
          </Link>
        </p>
      ) : null}

      <Card>
        <CardContent>
          <form method="get" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">{text("q")}</div>
              <Field label={t("lots.auction")} htmlFor="auction">
                <Select id="auction" name="auction" defaultValue={val("auction")}>
                  <option value="">{t("lots.any")}</option>
                  {AUCTIONS.map((a) => (
                    <option key={a} value={a}>
                      {t(`auctions.${a}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("lots.listed")} htmlFor="listed">
                <Select id="listed" name="listed" defaultValue={val("listed")}>
                  <option value="">{t("lots.listedYes")}</option>
                  <option value="no">{t("lots.listedNo")}</option>
                  <option value="all">{t("lots.listedAll")}</option>
                </Select>
              </Field>
              {text("make")}
              {text("model")}
              {text("yearFrom", "number")}
              {text("yearTo", "number")}
            </div>
            <details open={Object.keys(filters).some((k) => !["q", "auction", "listed", "make", "model", "yearFrom", "yearTo"].includes(k))}>
              <summary className="cursor-pointer text-sm font-medium text-brand">+</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {text("state")}
                {text("yard")}
                {text("damage")}
                {text("titleType")}
                {text("odoFrom", "number")}
                {text("odoTo", "number")}
                {text("saleFrom", "date")}
                {text("saleTo", "date")}
                {text("fuel")}
                {text("drive")}
                <Field label={t("lots.keys")} htmlFor="keys">
                  <Select id="keys" name="keys" defaultValue={val("keys")}>
                    <option value="">{t("lots.any")}</option>
                    <option value="yes">{t("app.yes")}</option>
                    <option value="no">{t("app.no")}</option>
                  </Select>
                </Field>
                {text("runAndDrive")}
                {text("priceFrom", "number")}
                {text("priceTo", "number")}
              </div>
            </details>
            <div className="flex gap-2">
              <Button type="submit">{t("lots.search")}</Button>
              <Link href="/lots" className={buttonVariants({ variant: "ghost" })}>
                {t("lots.reset")}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("lots.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("lots.lot")}</Th>
                <Th>{t("lots.car")}</Th>
                <Th>{t("lots.sale")}</Th>
                <Th>{t("lots.state")}</Th>
                <Th>{t("lots.damage")}</Th>
                <Th>{t("lots.odometer")}</Th>
                <Th className="text-right">{t("lots.highBid")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <Link className="font-medium text-brand underline" href={`/lots/${r.id}`}>
                      {r.lotNumber}
                    </Link>
                    <span className="block text-xs text-slate-500">{t(`auctions.${r.auction}`)}</span>
                    {r.listed ? null : <Badge tone="amber">{t("lots.noLongerListed")}</Badge>}
                  </Td>
                  <Td>
                    {[r.year, r.make, r.model].filter(Boolean).join(" ") || "–"}
                    <span className="block font-mono text-xs text-slate-500">{r.vin}</span>
                  </Td>
                  <Td className="whitespace-nowrap">{r.saleAt ? dateTimeIn(r.saleAt, actor.timeZone, locale) : t("app.notSet")}</Td>
                  <Td>
                    {r.state}
                    <span className="block text-xs text-slate-500">{r.yardName}</span>
                  </Td>
                  <Td>{r.primaryDamage}</Td>
                  <Td>{r.odometer?.toLocaleString("en") ?? ""}</Td>
                  <Td className="whitespace-nowrap text-right">{r.highBid && Number(r.highBid) > 0 ? money(r.highBid, "USD", locale) : "–"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {next ? (
        <Link className={buttonVariants({ variant: "outline" })} href={`/lots?${new URLSearchParams([...query, ["after", next]])}`}>
          {t("lots.next")}
        </Link>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("lots.savedSearches")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {saved.length ? (
            <ul className="space-y-2 text-sm">
              {saved.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2">
                  <Link className="font-medium text-brand underline" href={`/lots?${new URLSearchParams(s.filters)}`}>
                    {s.name}
                  </Link>
                  <Badge tone={s.alert ? "green" : "neutral"}>{s.alert ? t("lots.alertOn") : t("lots.alertOff")}</Badge>
                  <form action={deleteSearchAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <Button variant="ghost" size="sm">
                      {t("lots.delete")}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          ) : null}
          {query.size ? (
            <ActionForm action={saveSearchAction} className="flex flex-wrap items-end gap-3 space-y-0">
              <input type="hidden" name="query" value={query.toString()} />
              <Field label={t("lots.searchName")} htmlFor="searchName">
                <Input id="searchName" name="name" required maxLength={80} />
              </Field>
              <div className="pb-2">
                <Check name="alert" defaultChecked label={t("lots.alertMe")} />
              </div>
              <SubmitButton variant="outline">{t("lots.saveSearch")}</SubmitButton>
            </ActionForm>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
