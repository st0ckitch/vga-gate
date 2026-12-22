import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { LanguageSwitch } from "@/components/language-switch";
import { SignOutButton } from "@/components/sign-out-button";
import { requireSession } from "@/server/auth/session";
import { type Actor, hasRole, isStaff, policy } from "@/server/policy";
import { damageAvailable } from "@/server/services/damage";
import { getSettings, type SettingValues } from "@/server/services/settings";

/** The menu mirrors the policy, but every page checks again on its own. */
function menu(a: Actor, s: SettingValues, damage: boolean) {
  return [
    { href: "/dashboard", key: "dashboard", show: true },
    { href: "/lots", key: "lots", show: policy.seeLots(a) },
    { href: "/watchlist", key: "watchlist", show: policy.seeLots(a) },
    { href: "/bids/todo", key: "todo", show: hasRole(a, "bidder") },
    { href: "/bids/approvals", key: "approvals", show: policy.seeApprovals(a) },
    { href: "/bids", key: "bids", show: policy.requestBid(a) },
    { href: "/purchases", key: "purchases", show: policy.seePurchases(a) },
    { href: "/invoices", key: "invoices", show: policy.seeInvoices(a) },
    { href: "/reports", key: "reports", show: policy.seeReports(a) },
    { href: "/calculator", key: "calculator", show: policy.useCalculator(a) },
    { href: "/damage", key: "damage", show: damage && policy.seeLots(a) },
    { href: "/helper", key: "helper", show: s.featureBrowserHelper && policy.seeLots(a) },
    { href: "/partner", key: "partner", show: s.partnersEnabled && policy.actAsPartner(a) && !isStaff(a) },
    { href: "/imports", key: "imports", show: policy.importLots(a) },
    { href: "/costs", key: "costs", show: policy.seeCostTables(a) },
    { href: "/notifications", key: "notifications", show: true },
    { href: "/users", key: "users", show: policy.seeUsers(a) },
    { href: "/offices", key: "offices", show: policy.seeOffices(a) },
    { href: "/clients", key: "clients", show: isStaff(a) },
    { href: `/clients/${a.userId}`, key: "myDetails", show: hasRole(a, "client") },
    { href: "/accounts", key: "accounts", show: policy.seeAccounts(a) },
    { href: "/log", key: "log", show: policy.seeLog(a) },
    { href: "/partners", key: "partners", show: s.partnersEnabled && policy.managePartners(a) },
    { href: "/settings/integrations", key: "integrations", show: (s.featureApi || s.featureWebhooks) && policy.seeSettings(a) },
    { href: "/settings", key: "settings", show: policy.seeSettings(a) },
    { href: "/profile", key: "profile", show: true },
  ].filter((m) => m.show);
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireSession();
  const t = await getTranslations();
  const items = menu(actor, await getSettings(), await damageAvailable());
  const label = (key: string) => (key === "myDetails" ? t("dashboard.myDetails") : t(`nav.${key}`));
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-slate-200 bg-white md:w-60 md:shrink-0 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href="/dashboard" className="text-lg font-semibold text-brand-dark">
            Auction Desk
          </Link>
          <div className="md:hidden">
            <SignOutButton label={t("nav.signOut")} />
          </div>
        </div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {items.map((m) => (
            <Link key={m.href} href={m.href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm hover:bg-slate-100">
              {label(m.key)}
            </Link>
          ))}
        </nav>
        <div className="hidden space-y-3 border-t border-slate-100 px-4 py-3 md:block">
          <p className="truncate text-xs text-slate-500" title={actor.email}>
            {actor.name}
          </p>
          <LanguageSwitch />
          <SignOutButton label={t("nav.signOut")} />
        </div>
      </aside>
      <main className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-6">{children}</main>
    </div>
  );
}
