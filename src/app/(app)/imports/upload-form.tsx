"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Sends the file as the raw request body, so the server can stream it to disk. */
export function UploadForm({ labels }: { labels: { choose: string; upload: string; uploading: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = (e.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0];
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/imports/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } });
      const json = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !json.id) setError(json.error ?? "Error");
      else router.push(`/imports/${json.id}`);
    } catch {
      setError("Error");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
      <input name="file" type="file" accept=".csv,.txt,text/csv" required aria-label={labels.choose} className="text-sm" />
      <Button type="submit" disabled={busy}>
        {busy ? labels.uploading : labels.upload}
      </Button>
      {error ? (
        <p role="alert" className="w-full rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
    </form>
  );
}
