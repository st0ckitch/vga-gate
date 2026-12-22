import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { getSettings } from "@/server/services/settings";

export default async function HelperPage() {
  await requirePage(policy.seeLots);
  if (!(await getSettings()).featureBrowserHelper) notFound();
  const t = await getTranslations("helper");
  return (
    <>
      <PageTitle title={t("title")} />
      <Card>
        <CardContent className="space-y-4 text-sm">
          <p>{t("what")}</p>
          <a href="/api/helper" download className={buttonVariants()}>
            {t("download")}
          </a>
          <ol className="list-decimal space-y-1 pl-5">
            {(["s1", "s2", "s3", "s4", "s5"] as const).map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ol>
          <p className="text-slate-500">{t("limits")}</p>
        </CardContent>
      </Card>
    </>
  );
}
