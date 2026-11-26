import Link from "next/link";
import { requireAdmin, getOperator } from "@/lib/admin/auth";
import { getActiveImpersonation } from "@/lib/admin/impersonation";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdminSidebar } from "./_components/sidebar";
import { ImpersonationBanner } from "./_components/impersonation-banner";

export const metadata = {
  title: "Admin — Kirei",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Bootstrap escape hatch: if there are zero operators, let any logged-in
  // user reach /admin so they can self-promote. The bootstrap page itself
  // re-checks this invariant before inserting.
  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { count } = await (admin as any)
    .from("admin_operators")
    .select("*", { count: "exact", head: true });

  if ((count ?? 0) === 0) {
    const maybeOp = await getOperator();
    void maybeOp;
    return (
      <div className="min-h-screen bg-background text-foreground">
        {children}
      </div>
    );
  }

  const operator = await requireAdmin();
  const impersonation = await getActiveImpersonation();

  return (
    <div className="min-h-screen bg-background text-foreground">
      {impersonation && <ImpersonationBanner session={impersonation} />}
      <div className="flex flex-col lg:flex-row">
        <AdminSidebar operator={operator} />
        <main className="min-h-screen min-w-0 flex-1">
          <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2 sm:px-6">
            <div className="text-sm text-foreground/80">
              <Link href="/admin" className="hover:text-foreground">Admin</Link>
            </div>
            <div className="text-xs text-foreground/80">
              <span className="px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-mono">
                {operator.role}
              </span>
              <span className="ml-3 [overflow-wrap:anywhere]">{operator.display_name || operator.email}</span>
            </div>
          </header>
          <div className="max-w-7xl p-4 sm:p-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
