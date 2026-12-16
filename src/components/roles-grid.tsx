import { getTranslations } from "next-intl/server";
import { Check } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import type { Role } from "@/server/db/schema";
import type { ActorRole } from "@/server/policy";

/**
 * Checkboxes posted as name="role", value="role:officeId".
 * `grantable` only decides what is shown as editable. The server checks every role again.
 */
export async function RolesGrid({
  offices,
  selected,
  grantable,
  ownerAllowed,
  disabled,
}: {
  offices: { id: string; name: string }[];
  selected: ActorRole[];
  grantable: (r: ActorRole) => boolean;
  ownerAllowed: boolean;
  disabled?: boolean;
}) {
  const t = await getTranslations();
  const roles: Role[] = ["manager", "bidder", "accountant", "client"];
  const has = (role: Role, officeId: string | null) => selected.some((s) => s.role === role && s.officeId === officeId);
  return (
    <div className="space-y-3">
      {ownerAllowed || has("owner", null) ? (
        <Check name="role" value="owner:" defaultChecked={has("owner", null)} disabled={disabled || !ownerAllowed} label={t("roles.owner")} />
      ) : null}
      {offices.length === 0 ? (
        <p className="text-sm text-slate-500">{t("users.noOffices")}</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>{t("users.office")}</Th>
              {roles.map((r) => (
                <Th key={r}>{t(`roles.${r}`)}</Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {offices.map((o) => (
              <tr key={o.id}>
                <Td>{o.name}</Td>
                {roles.map((r) => {
                  const can = grantable({ role: r, officeId: o.id });
                  const on = has(r, o.id);
                  return (
                    <Td key={r}>
                      {/* a checked box the actor cannot change is still posted, so it is not removed by accident */}
                      {on && (!can || disabled) ? <input type="hidden" name="role" value={`${r}:${o.id}`} /> : null}
                      <input
                        type="checkbox"
                        className="size-4 accent-brand"
                        name={on && (!can || disabled) ? undefined : "role"}
                        value={`${r}:${o.id}`}
                        defaultChecked={on}
                        disabled={disabled || !can}
                        aria-label={`${t(`roles.${r}`)} · ${o.name}`}
                      />
                    </Td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
