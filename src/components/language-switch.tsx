import { getLocale } from "next-intl/server";
import { setLocaleAction } from "@/app/locale-action";

/** Two plain buttons. Works without JavaScript. */
export async function LanguageSwitch() {
  const current = await getLocale();
  return (
    <form action={setLocaleAction} className="flex gap-1 text-sm">
      {(
        [
          ["en", "English"],
          ["ka", "ქართული"],
        ] as const
      ).map(([code, label]) => (
        <button
          key={code}
          name="locale"
          value={code}
          aria-pressed={current === code}
          className={`rounded px-2 py-1 ${current === code ? "bg-slate-200 font-semibold" : "hover:bg-slate-100"}`}
        >
          {label}
        </button>
      ))}
    </form>
  );
}
