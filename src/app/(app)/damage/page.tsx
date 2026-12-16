import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Hint, Input } from "@/components/ui/form";
import { dateTimeIn } from "@/lib/format";
import { requirePage } from "@/server/auth/session";
import { policy } from "@/server/policy";
import { damageAvailable, listDamageReports } from "@/server/services/damage";
import { damageAction } from "../extras-actions";

export default async function DamagePage({ searchParams }: { searchParams: Promise<{ lot?: string }> }) {
  const actor = await requirePage(policy.seeLots);
  // no key, switched off, or a cap of 0: the page does not exist
  if (!(await damageAvailable())) notFound();
  const t = await getTranslations();
  const locale = await getLocale();
  const reports = await listDamageReports(actor);
  const lotId = (await searchParams).lot ?? "";
  return (
    <>
      <PageTitle title={t("damage.title")} />
      <p role="note" className="rounded-md bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
        {t("damage.disclaimerLong")}
      </p>
      <Card>
        <CardContent>
          <ActionForm action={damageAction}>
            <input type="hidden" name="lotId" value={lotId} />
            <Field label={t("damage.photos")} htmlFor="photos">
              <input id="photos" name="photos" type="file" multiple required accept=".jpg,.jpeg,.png,.webp" className="text-sm" />
            </Field>
            <Field label={t("damage.note")} htmlFor="note">
              <Input id="note" name="note" maxLength={500} />
            </Field>
            <SubmitButton>{t("damage.run")}</SubmitButton>
            <Hint>{t("damage.sending")}</Hint>
          </ActionForm>
        </CardContent>
      </Card>
      {reports.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("damage.earlier")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {reports.map((r) => (
                <li key={r.id}>
                  <Link className="text-brand underline" href={`/damage/${r.id}`}>
                    {dateTimeIn(r.createdAt, actor.timeZone, locale)}
                  </Link>{" "}
                  · {t("damage.photoCount", { count: r.photoCount })}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
