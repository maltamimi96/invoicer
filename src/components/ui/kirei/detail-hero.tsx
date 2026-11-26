"use client";

import Link from "next/link";
import { ArrowLeft } from "@/components/ui/icons";
import { GradientTile } from "./gradient-tile";
import { KireiPill } from "./pill";
import { AnimatedPress } from "./animated-press";
import { FadeIn } from "./fade-in";
import type { GradientName } from "./gradient-tokens";

/**
 * Detail-page hero — gradient icon tile + eyebrow ref + title + status pill,
 * with a slot for primary actions on the right and an optional secondary
 * subtitle row. Mirrors the mobile detail-screen hero.
 */
interface Props {
  /** Optional back-link target. Falls back to a router-back button-style. */
  backHref?: string;
  /** Eyebrow text (typically the entity number / ref). */
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Status tone — same vocabulary as KireiPill. */
  status?: string;
  /** Optional override label for the status pill (defaults to humanised tone). */
  statusLabel?: React.ReactNode;
  /** Gradient for the leading tile. */
  gradient?: GradientName;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}

export function DetailHero({
  backHref, eyebrow, title, subtitle, status, statusLabel, gradient = "primary", icon, actions,
}: Props) {
  return (
    <FadeIn>
      <div className="flex min-w-0 flex-wrap items-center gap-3 border-b border-border pb-5">
        {backHref && (
          <Link href={backHref} aria-label="Back to list" className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <AnimatedPress className="inline-flex items-center justify-center h-11 w-11 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
              <ArrowLeft className="w-4 h-4" />
            </AnimatedPress>
          </Link>
        )}
        {icon && (
          <GradientTile gradient={gradient} size={36} radius={9}>
            {icon}
          </GradientTile>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            {eyebrow && <span className="font-mono text-xs text-muted-foreground">{eyebrow}</span>}
            {status && <KireiPill tone={status}>{statusLabel}</KireiPill>}
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight [overflow-wrap:anywhere] mt-0.5">{title}</h1>
          {subtitle && <p className="mt-1 text-sm leading-relaxed text-foreground/80">{subtitle}</p>}
        </div>
        {actions && <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
      </div>
    </FadeIn>
  );
}
