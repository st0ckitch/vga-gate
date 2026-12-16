import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";

const tones = { draft: "neutral", requested: "amber", approved: "blue", rejected: "red", cancelled: "neutral", expired: "neutral", placed: "blue", awaiting_seller: "amber", won: "green", lost: "neutral" } as const;

export async function BidStatusBadge({ status, over }: { status: string; over?: boolean }) {
  const t = await getTranslations("bids");
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={tones[status as keyof typeof tones] ?? "neutral"}>{t(`s_${status}`)}</Badge>
      {over ? <Badge tone="red">{t("over")}</Badge> : null}
    </span>
  );
}
