"use client";

import { GradientTile } from "./gradient-tile";
import type { GradientName } from "./gradient-tokens";

/**
 * Card-shaped section used inside forms — gradient micro-tile header +
 * title + hint + body. Replaces the pattern of `Card > CardContent >
 * h3.uppercase + form fields`.
 */
interface Props {
  icon?: React.ReactNode;
  gradient?: GradientName;
  title: string;
  hint?: React.ReactNode;
  /** Optional action slot pinned to the top-right of the section header. */
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function FormSection({ icon, gradient = "primary", title, hint, actions, children, className }: Props) {
  return (
    <div className={`min-w-0 rounded-xl border border-border bg-card ${className ?? ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {icon && (
            <GradientTile gradient={gradient} size={32} radius={8}>
              {icon}
            </GradientTile>
          )}
          <div>
            <h3 className="text-base font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</h3>
            {hint && <p className="mt-1 text-sm leading-relaxed text-foreground/80">{hint}</p>}
          </div>
        </div>
        {actions}
      </div>
      <div className="min-w-0 space-y-5 px-4 py-5 sm:px-6">{children}</div>
    </div>
  );
}
