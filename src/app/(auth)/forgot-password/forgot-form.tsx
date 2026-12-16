"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { authClient } from "@/lib/auth-client";

export function ForgotForm() {
  const t = useTranslations();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    await authClient.requestPasswordReset({ email: String(new FormData(e.currentTarget).get("email")), redirectTo: "/reset-password" });
    setBusy(false);
    // the same answer whether or not the address has an account
    setDone(true);
  }

  if (done) return <p role="status" className="text-sm">{t("auth.forgotSent")}</p>;
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={t("auth.email")} htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="username" required />
      </Field>
      <Button type="submit" className="w-full" disabled={busy}>
        {t("auth.forgotSend")}
      </Button>
    </form>
  );
}
