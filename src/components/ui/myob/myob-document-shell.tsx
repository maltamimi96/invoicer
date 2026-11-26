"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, PanelLeft } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useFocusMode } from "@/components/layout/focus-mode";

/**
 * MYOB-style document canvas: a sticky top action bar (title + actions + a
 * focus toggle that hides the app nav) over a single centered white "sheet".
 * A mobile bottom bar mirrors the primary actions.
 *
 * Layout targets (from the plan): sheet max-width 1160px; action bar 56px;
 * sheet padding 32px desktop / 16px mobile; 28px rhythm between blocks.
 */
export interface MyobDocumentShellProps {
  title: React.ReactNode;
  backHref?: string;
  /** Desktop action-bar buttons (right-aligned). */
  actions?: React.ReactNode;
  /** Actions surfaced in the mobile sticky bottom bar. */
  mobileActions?: React.ReactNode;
  /** Show the Focus toggle (default true). */
  focusToggle?: boolean;
  children: React.ReactNode;
}

export function MyobDocumentShell({
  title,
  backHref,
  actions,
  mobileActions,
  focusToggle = true,
  children,
}: MyobDocumentShellProps) {
  const { focus, toggle } = useFocusMode();

  return (
    <div className="mx-auto w-full max-w-[1160px]">
      {/* Sticky action bar */}
      <div className="mb-6 flex min-w-0 flex-wrap items-center gap-3 border-b border-border bg-background py-3 md:sticky md:top-0 md:z-10">
        <div className="flex min-w-0 items-center gap-2">
          {backHref && (
            <Link
              href={backHref}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              aria-label="Back"
            >
              <ChevronLeft className="h-4 w-4" />
            </Link>
          )}
          <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{title}</h1>
        </div>
        <div className="hidden flex-wrap items-center gap-2 md:ml-auto md:flex">
          {focusToggle && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(focus && "text-primary")}
              onClick={toggle}
              aria-pressed={focus}
              title={focus ? "Exit focus mode" : "Focus mode"}
            >
              <PanelLeft className="h-4 w-4" />
            </Button>
          )}
          {actions}
        </div>
      </div>

      {/* Document sheet */}
      <div className="mb-24 min-w-0 space-y-7 rounded-xl border border-border bg-card p-4 sm:p-7 md:mb-8">
        {children}
      </div>

      {/* Mobile sticky bottom bar */}
      {mobileActions && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex min-h-16 flex-wrap items-center gap-2 border-t border-border bg-background px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden">
          {mobileActions}
        </div>
      )}
    </div>
  );
}

/**
 * The MYOB header block: customer column (flexes) + a fixed 320px meta column,
 * stacking below the `lg` breakpoint.
 */
export function MyobHeaderBlock({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-5 border-b border-border pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
      <div className="space-y-4">{left}</div>
      <div className="space-y-4">{right}</div>
    </div>
  );
}
