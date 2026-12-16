"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { authClient } from "@/lib/auth-client";

export function VerifyForm() {
  const t = useTranslations();
  const router = useRouter();
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setBusy(true);
    setError("");
    const res = backup ? await authClient.twoFactor.verifyBackupCode({ code }) : await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (res.error) {
      setError(res.error.status === 429 ? t("errors.tooManyAttempts") : t("errors.codeWrong"));
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={backup ? t("auth.backupCode") : t("auth.code")} hint={backup ? undefined : t("auth.twoFactorHint")} htmlFor="code">
        <Input id="code" name="code" inputMode={backup ? "text" : "numeric"} autoComplete="one-time-code" autoFocus required />
      </Field>
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={busy}>
        {t("auth.verify")}
      </Button>
      {!backup ? (
        <button type="button" className="text-sm text-brand underline" onClick={() => setBackup(true)}>
          {t("auth.useBackup")}
        </button>
      ) : null}
    </form>
  );
}
