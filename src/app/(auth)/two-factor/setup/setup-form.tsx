"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { authClient } from "@/lib/auth-client";

export function SetupForm() {
  const t = useTranslations();
  const router = useRouter();
  const [step, setStep] = useState<"password" | "scan">("password");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await authClient.twoFactor.enable({ password: String(new FormData(e.currentTarget).get("password")) });
    setBusy(false);
    if (res.error || !res.data || res.data.method !== "totp") {
      setError(res.error?.status === 429 ? t("errors.tooManyAttempts") : t("errors.signInFailed"));
      return;
    }
    setSecret(new URL(res.data.totpURI).searchParams.get("secret") ?? "");
    setBackupCodes(res.data.backupCodes);
    setQr(await QRCode.toDataURL(res.data.totpURI, { margin: 1, width: 220 }));
    setStep("scan");
  }

  async function verify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await authClient.twoFactor.verifyTotp({ code: String(new FormData(e.currentTarget).get("code")).trim() });
    setBusy(false);
    if (res.error) {
      setError(res.error.status === 429 ? t("errors.tooManyAttempts") : t("errors.codeWrong"));
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  const alert = error ? (
    <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
      {error}
    </p>
  ) : null;

  if (step === "password") {
    return (
      <form onSubmit={start} className="space-y-4">
        <Field label={t("auth.setupStep1")} htmlFor="password">
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </Field>
        {alert}
        <Button type="submit" className="w-full" disabled={busy}>
          {t("auth.continue")}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-4">
      <p className="text-sm font-medium">{t("auth.setupStep2")}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr ? <img src={qr} alt="QR" width={220} height={220} className="mx-auto" /> : null}
      <p className="text-sm">
        {t("auth.setupKey")}: <code data-testid="totp-secret" className="break-all rounded bg-slate-100 px-1">{secret}</code>
      </p>
      <details className="rounded-md border border-slate-200 p-3 text-sm" open>
        <summary className="cursor-pointer font-medium">{t("auth.backupCodes")}</summary>
        <p className="mt-1 text-xs text-slate-500">{t("auth.backupCodesHint")}</p>
        <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs">
          {backupCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </details>
      <Field label={t("auth.setupStep3")} htmlFor="code">
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
      </Field>
      {alert}
      <Button type="submit" className="w-full" disabled={busy}>
        {t("auth.verify")}
      </Button>
    </form>
  );
}
