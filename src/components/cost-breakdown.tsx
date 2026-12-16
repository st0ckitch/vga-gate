import { getLocale, getTranslations } from "next-intl/server";
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { D } from "@/lib/money";
import type { LineView } from "@/server/services/quotes";

/**
 * The cost breakdown table. The cost and margin columns appear only when the data has them,
 * and the server only puts them there for staff.
 */
export async function CostBreakdown(props: {
  lines: LineView[];
  currency: string;
  total: string;
  incomplete: boolean;
  totalCost?: string | null;
  margin?: string | null;
  rate?: string | null;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const staff = props.lines.some((l) => "cost" in l);
  const label = (l: LineView) => {
    const base = l.key.split(":")[0]!;
    const fixed = ["bid", "us", "sea", "title", "customs", "excise", "duty", "fixed", "vat", "service"];
    if (l.key === "fee") return t("calc.line_fee");
    if (l.key === "fixed") return t("calc.line_fixed");
    return fixed.includes(base) && !l.key.includes(":") ? t(`calc.line_${base}`) : l.label;
  };
  const notSet = <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">{t("app.notSet")}</span>;
  return (
    <Table data-testid="breakdown">
      <thead>
        <tr>
          <Th>{t("calc.line")}</Th>
          <Th className="text-right">{t("calc.amount")}</Th>
          {staff ? <Th className="text-right">{t("costs.cost")}</Th> : null}
          <Th>{t("calc.table")}</Th>
        </tr>
      </thead>
      <tbody>
        {props.lines.map((l) => (
          <tr key={l.key} data-line={l.key}>
            <Td>
              {label(l)}
              {l.detail ? <span className="block text-xs text-slate-500">{l.detail}</span> : null}
            </Td>
            <Td className="whitespace-nowrap text-right">
              {l.amount === null ? notSet : money(l.amount, l.currency, locale)}
              {l.amount !== null && l.currency !== props.currency && props.rate ? (
                <span className="block text-xs text-slate-500">
                  ≈ {money(D(l.amount).div(props.rate).toString(), props.currency, locale)}
                </span>
              ) : null}
            </Td>
            {staff ? <Td className="whitespace-nowrap text-right text-slate-600">{l.cost === null || l.cost === undefined ? notSet : money(l.cost, l.currency, locale)}</Td> : null}
            <Td className="text-xs text-slate-500">{l.source}</Td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-semibold" data-testid="total">
          <Td>{props.incomplete ? t("calc.totalIncomplete") : t("calc.total")}</Td>
          <Td className="whitespace-nowrap text-right">{money(props.total, props.currency, locale)}</Td>
          {staff ? <Td className="whitespace-nowrap text-right">{props.totalCost ? money(props.totalCost, props.currency, locale) : notSet}</Td> : null}
          <Td />
        </tr>
        {staff ? (
          <tr data-testid="margin">
            <Td>{t("costs.margin")}</Td>
            <Td className="whitespace-nowrap text-right">{props.margin ? money(props.margin, props.currency, locale) : notSet}</Td>
            <Td />
            <Td />
          </tr>
        ) : null}
      </tfoot>
    </Table>
  );
}
