import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import type { ActorRole } from "@/server/policy";

export async function RoleBadges({ roles, offices }: { roles: ActorRole[]; offices: { id: string; name: string }[] }) {
  const t = await getTranslations("roles");
  const name = (id: string | null) => offices.find((o) => o.id === id)?.name;
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Badge key={r.role + (r.officeId ?? "")} tone={r.role === "owner" ? "blue" : "neutral"}>
          {t(r.role)}
          {r.officeId && name(r.officeId) ? ` · ${name(r.officeId)}` : ""}
        </Badge>
      ))}
    </span>
  );
}
