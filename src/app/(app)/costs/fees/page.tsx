import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input, Select, Textarea } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { AUCTIONS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { listFeeTables, today } from "@/server/services/cost-tables";
import { createFeeTableAction } from "../actions";

export default async function FeesPage() {
  const actor = await requirePage(policy.seeCostTables);
  const t = await getTranslations();
  const locale = await getLocale();
  const tables = await listFeeTables(actor);
  return (
    <>
      <PageTitle title={t("costs.fees")} />
      {tables.length === 0 ? <p className="text-sm text-slate-500">{t("costs.noTables")}</p> : null}
      {tables.map((tb) => (
        <Card key={tb.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {tb.name}
              <Badge tone="blue">{t(`auctions.${tb.auction}`)}</Badge>
              <Badge>{tb.kind === "fee" ? t("costs.kindFee") : t("costs.kindBidStep")}</Badge>
              {[tb.feeTier, tb.paymentMethod, tb.bidType && t(`bidTypes.${tb.bidType}`)].filter(Boolean).map((x) => (
                <Badge key={x}>{x}</Badge>
              ))}
              <span className="text-sm font-normal text-slate-500">
                {t("costs.startsOn")} {tb.startsOn}
              </span>
            </CardTitle>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>{t("costs.from")}</Th>
                <Th>{t("costs.to")}</Th>
                <Th>{t("costs.fixed")}</Th>
                <Th>{t("costs.percent")}</Th>
              </tr>
            </thead>
            <tbody>
              {tb.steps.map((s, i) => (
                <tr key={i}>
                  <Td>{money(s.from, tb.currency, locale)}</Td>
                  <Td>{s.to ? money(s.to, tb.currency, locale) : t("costs.andAbove")}</Td>
                  <Td>{s.fixed ? money(s.fixed, tb.currency, locale) : ""}</Td>
                  <Td>{s.percent ? Number(s.percent) : ""}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ))}
      {policy.manageCostTables(actor) ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("costs.addTable")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={createFeeTableAction}>
              <p className="text-sm text-slate-600">{t("costs.feesHelp")}</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label={t("costs.kind")} htmlFor="kind">
                  <Select id="kind" name="kind">
                    <option value="fee">{t("costs.kindFee")}</option>
                    <option value="bid_step">{t("costs.kindBidStep")}</option>
                  </Select>
                </Field>
                <Field label={t("lots.auction")} htmlFor="auction">
                  <Select id="auction" name="auction">
                    {AUCTIONS.map((a) => (
                      <option key={a} value={a}>
                        {t(`auctions.${a}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("costs.feeName")} htmlFor="name">
                  <Input id="name" name="name" required maxLength={80} />
                </Field>
                <Field label={t("costs.startsOn")} htmlFor="startsOn">
                  <Input id="startsOn" name="startsOn" type="date" defaultValue={today()} required />
                </Field>
                <Field label={t("costs.feeTier")} htmlFor="feeTier">
                  <Input id="feeTier" name="feeTier" placeholder={t("costs.anyValue")} />
                </Field>
                <Field label={t("costs.paymentMethod")} htmlFor="paymentMethod">
                  <Input id="paymentMethod" name="paymentMethod" placeholder={t("costs.anyValue")} />
                </Field>
                <Field label={t("costs.bidType")} htmlFor="bidType">
                  <Select id="bidType" name="bidType">
                    <option value="">{t("costs.anyValue")}</option>
                    <option value="pre_bid">{t("bidTypes.pre_bid")}</option>
                    <option value="live">{t("bidTypes.live")}</option>
                  </Select>
                </Field>
              </div>
              <Field label={t("costs.steps")} htmlFor="steps" hint={t("costs.bidStepHelp")}>
                <Textarea id="steps" name="steps" required rows={6} className="font-mono" placeholder={"0; 1000; 200\n1000; 2000; 300\n2000; ; 400"} />
              </Field>
              <SubmitButton>{t("costs.addTable")}</SubmitButton>
              <Hint>{t("costs.oldVersionsKept")}</Hint>
            </ActionForm>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
