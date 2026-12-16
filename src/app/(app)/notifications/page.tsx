import { getLocale, getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { dateTimeIn } from "@/lib/format";
import { requireSession } from "@/server/auth/session";
import { notificationText } from "@/server/notification-text";
import { listNotifications, markAllRead } from "@/server/services/notifications";

async function markReadAction() {
  "use server";
  const actor = await requireSession();
  await markAllRead(actor);
  revalidatePath("/notifications");
}

export default async function NotificationsPage() {
  const actor = await requireSession();
  const t = await getTranslations();
  const locale = await getLocale();
  const items = await listNotifications(actor);
  return (
    <>
      <PageTitle title={t("notifications.title")}>
        {items.some((i) => !i.readAt) ? (
          <form action={markReadAction}>
            <Button variant="outline" size="sm">
              {t("notifications.markRead")}
            </Button>
          </form>
        ) : null}
      </PageTitle>
      <Card>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-slate-500">{t("notifications.empty")}</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {items.map((n) => (
                <li key={n.id} className={`flex flex-wrap items-baseline justify-between gap-2 py-2 ${n.readAt ? "text-slate-500" : "font-medium"}`}>
                  <span>
                    {notificationText(t, n.type, n.data, actor.timeZone, locale)}{" "}
                    {n.link ? (
                      <Link className="font-normal text-brand underline" href={n.link}>
                        {t("notifications.open")}
                      </Link>
                    ) : null}
                  </span>
                  <span className="text-xs font-normal text-slate-400">{dateTimeIn(n.createdAt, actor.timeZone, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
