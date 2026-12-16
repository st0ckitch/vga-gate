import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export const LOCALES = ["en", "ka"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = "locale";

export default getRequestConfig(async () => {
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale: Locale = c === "ka" ? "ka" : "en";
  return { locale, messages: (await import(`../../messages/${locale}.json`)).default, timeZone: "Asia/Tbilisi" };
});
