import { LanguageSwitch } from "@/components/language-switch";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-4 p-4">
      <div className="flex items-center justify-between">
        <span className="text-lg font-semibold text-brand-dark">Auction Desk</span>
        <LanguageSwitch />
      </div>
      {children}
    </main>
  );
}
