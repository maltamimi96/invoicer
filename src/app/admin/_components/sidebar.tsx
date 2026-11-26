"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Operator } from "@/lib/admin/roles";
import { canManageOperators } from "@/lib/admin/roles";

const NAV: { href: string; label: string; superadminOnly?: boolean }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/tenants", label: "Tenants" },
  { href: "/admin/metrics", label: "Metrics" },
  { href: "/admin/audit", label: "Audit log" },
  { href: "/admin/operators", label: "Operators", superadminOnly: true },
];

export function AdminSidebar({ operator }: { operator: Operator }) {
  const pathname = usePathname();

  const items = NAV.filter(
    (n) => !n.superadminOnly || canManageOperators(operator.role),
  );

  return (
    <aside className="flex min-w-0 shrink-0 flex-col border-b border-border bg-card lg:min-h-screen lg:w-56 lg:border-r lg:border-b-0">
      <div className="flex min-h-12 items-center border-b border-border px-4 lg:h-14">
        <span className="font-semibold text-sm tracking-tight">Kirei Admin</span>
      </div>
      <nav aria-label="Admin navigation" className="flex flex-wrap gap-1 p-2 lg:flex-col">
        {items.map((n) => {
          const active = n.href === "/admin" ? pathname === "/admin" : pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                active
                  ? "bg-foreground font-medium text-background"
                  : "text-foreground/80 hover:bg-muted hover:text-foreground"
              }`}
            >
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-border px-3 py-2 lg:mt-auto">
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-foreground/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          ← Back to app
        </Link>
      </div>
    </aside>
  );
}
