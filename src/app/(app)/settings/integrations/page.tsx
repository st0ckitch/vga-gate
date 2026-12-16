import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, Field, Hint, Input, Select } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { dateTimeIn } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { API_SCOPES, WEBHOOK_EVENTS } from "@/server/db/schema";
import { policy } from "@/server/policy";
import { listApiKeys } from "@/server/services/api-keys";
import { getSettings } from "@/server/services/settings";
import { listUsers } from "@/server/services/users";
import { listWebhooks } from "@/server/services/webhooks";
import { createKeyAction, createWebhookAction, revokeKeyAction, toggleWebhookAction } from "../../extras-actions";

export default async function IntegrationsPage() {
  const actor = await requirePage(policy.seeSettings);
  const s = await getSettings();
  if (!s.featureApi && !s.featureWebhooks) notFound();
  const t = await getTranslations();
  const locale = await getLocale();
  const [keys, users, hooks] = await Promise.all([listApiKeys(actor), listUsers(actor), listWebhooks(actor)]);
  const dTone = { pending: "amber", delivered: "green", failed: "red" } as const;
  return (
    <>
      <PageTitle title={t("integrations.title")} />
      {s.featureApi ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("integrations.keys")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-600">
              {t("integrations.keysHelp")} {t("integrations.noBids")}{" "}
              <Link className="text-brand underline" href="/api-docs">
                {t("integrations.docs")}
              </Link>
            </p>
            {keys.length ? (
              <Table data-testid="api-keys">
                <thead>
                  <tr>
                    <Th>{t("integrations.name")}</Th>
                    <Th>{t("integrations.prefix")}</Th>
                    <Th>{t("integrations.actsAs")}</Th>
                    <Th>{t("integrations.scopes")}</Th>
                    <Th>{t("integrations.lastUsed")}</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id}>
                      <Td>{k.name}</Td>
                      <Td className="font-mono text-xs">{k.prefix}…</Td>
                      <Td>{k.actsAsName}</Td>
                      <Td className="text-xs">{k.scopes.join(", ")}</Td>
                      <Td className="whitespace-nowrap">{k.lastUsedAt ? dateTimeIn(k.lastUsedAt, actor.timeZone, locale) : t("integrations.never")}</Td>
                      <Td>
                        {k.revokedAt ? (
                          <Badge>{t("integrations.revoked")}</Badge>
                        ) : (
                          <ActionForm action={revokeKeyAction} className="space-y-1">
                            <input type="hidden" name="id" value={k.id} />
                            <SubmitButton variant="outline" size="sm">
                              {t("integrations.revoke")}
                            </SubmitButton>
                          </ActionForm>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
            <ActionForm action={createKeyAction} className="space-y-3 border-t border-slate-100 pt-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("integrations.name")} htmlFor="keyName">
                  <Input id="keyName" name="name" required maxLength={80} />
                </Field>
                <Field label={t("integrations.actsAs")} htmlFor="actsAs">
                  <Select id="actsAs" name="actsAs" required>
                    {users.filter((u) => u.status === "active").map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium text-slate-700">{t("integrations.scopes")}</legend>
                <div className="flex flex-wrap gap-4">
                  {API_SCOPES.map((sc) => (
                    <Check key={sc} name="scopes" value={sc} label={sc} />
                  ))}
                </div>
              </fieldset>
              <SubmitButton>{t("integrations.create")}</SubmitButton>
              <Hint>{t("integrations.newKey")}</Hint>
            </ActionForm>
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-slate-500">{t("integrations.apiOff")}</p>
      )}

      {s.featureWebhooks ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("integrations.hooks")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-600">{t("integrations.hooksHelp")}</p>
            {hooks.hooks.length ? (
              <ul className="space-y-2 text-sm" data-testid="webhooks">
                {hooks.hooks.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{h.url}</span>
                    <Badge tone={h.active ? "green" : "neutral"}>{h.active ? t("integrations.active") : t("integrations.paused")}</Badge>
                    <span className="text-xs text-slate-500">{h.events.join(", ")}</span>
                    <ActionForm action={toggleWebhookAction} className="space-y-1">
                      <input type="hidden" name="id" value={h.id} />
                      <input type="hidden" name="active" value={h.active ? "0" : "1"} />
                      <SubmitButton variant="ghost" size="sm">
                        {h.active ? t("integrations.pause") : t("integrations.resume")}
                      </SubmitButton>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            ) : null}
            <ActionForm action={createWebhookAction} className="space-y-3 border-t border-slate-100 pt-4">
              <Field label={t("integrations.url")} htmlFor="url">
                <Input id="url" name="url" type="url" required placeholder="https://" />
              </Field>
              <fieldset>
                <legend className="mb-1 text-sm font-medium text-slate-700">{t("integrations.events")}</legend>
                <div className="flex flex-wrap gap-4">
                  {WEBHOOK_EVENTS.map((e) => (
                    <Check key={e} name="events" value={e} defaultChecked label={e} />
                  ))}
                </div>
              </fieldset>
              <SubmitButton>{t("integrations.addHook")}</SubmitButton>
              <Hint>{t("integrations.newSecret")}</Hint>
            </ActionForm>
            {hooks.recent.length ? (
              <details>
                <summary className="cursor-pointer text-sm text-brand">{t("integrations.deliveries")}</summary>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t("integrations.events")}</Th>
                      <Th>{t("imports.status")}</Th>
                      <Th>{t("integrations.attempts")}</Th>
                      <Th />
                    </tr>
                  </thead>
                  <tbody>
                    {hooks.recent.map((d) => (
                      <tr key={d.id}>
                        <Td>{d.event}</Td>
                        <Td>
                          <Badge tone={dTone[d.status]}>{t(`integrations.d_${d.status}`)}</Badge>
                        </Td>
                        <Td>{d.attempts}</Td>
                        <Td className="text-xs text-slate-500">{d.lastError}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </details>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-slate-500">{t("integrations.hooksOff")}</p>
      )}
    </>
  );
}
