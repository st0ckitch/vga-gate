import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { listLog, LOG_PAGE } from "@/server/services/log";

function Values({ v }: { v: unknown }) {
  if (!v || typeof v !== "object" || Object.keys(v).length === 0) return <span className="text-slate-400">–</span>;
  return (
    <dl className="space-y-0.5 text-xs">
      {Object.entries(v).map(([k, val]) => (
        <div key={k} className="flex gap-1">
          <dt className="font-medium text-slate-500">{k}:</dt>
          <dd className="break-all">{val === null ? "–" : typeof val === "object" ? JSON.stringify(val) : String(val)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function LogPage({ searchParams }: { searchParams: Promise<{ type?: string; before?: string }> }) {
  const actor = await requirePage(policy.seeLog);
  const t = await getTranslations();
  const f = await getFormatter();
  const sp = await searchParams;
  const before = sp.before && /^\d+$/.test(sp.before) ? Number(sp.before) : undefined;
  const type = sp.type && /^[a-z_]{1,40}$/.test(sp.type) ? sp.type : undefined;
  const rows = await listLog(actor, { entityType: type, before });
  const types = ["user", "user_limit", "invitation", "auction_account", "authorised_bidder", "client", "office", "setting"];
  const last = rows.at(-1);
  return (
    <>
      <PageTitle title={t("log.title")} />
      <p className="text-sm text-slate-500">{t("log.immutable")}</p>
      <nav aria-label={t("log.filter")} className="flex flex-wrap gap-2 text-sm">
        <Link href="/log" className={`rounded px-2 py-1 ${!type ? "bg-slate-200 font-semibold" : "hover:bg-slate-100"}`}>
          {t("app.all")}
        </Link>
        {types.map((x) => (
          <Link key={x} href={`/log?type=${x}`} className={`rounded px-2 py-1 ${type === x ? "bg-slate-200 font-semibold" : "hover:bg-slate-100"}`}>
            {x}
          </Link>
        ))}
      </nav>
      <Card>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-slate-500">{t("log.empty")}</p>
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("log.when")}</Th>
                <Th>{t("log.who")}</Th>
                <Th>{t("log.action")}</Th>
                <Th>{t("log.old")}</Th>
                <Th>{t("log.new")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-action={r.action}>
                  <Td className="whitespace-nowrap">{f.dateTime(r.at, { dateStyle: "medium", timeStyle: "medium" })}</Td>
                  <Td>{r.actorName ?? t("log.system")}</Td>
                  <Td>
                    <code className="text-xs">{r.action}</code>
                    <span className="block text-xs text-slate-400">{r.entityId}</span>
                  </Td>
                  <Td>
                    <Values v={r.oldValues} />
                  </Td>
                  <Td>
                    <Values v={r.newValues} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {rows.length === LOG_PAGE && last ? (
        <Link className="text-sm text-brand underline" href={`/log?before=${last.id}${type ? `&type=${type}` : ""}`}>
          {t("log.older")}
        </Link>
      ) : null}
    </>
  );
}
