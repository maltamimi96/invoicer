"use client";

import Link from "next/link";
import { ChevronRight } from "@/components/ui/icons";
import { AnimatedPress } from "./animated-press";
import { GradientTile } from "./gradient-tile";
import type { GradientName } from "./gradient-tokens";

/**
 * Mobile-style card-list row — replaces table rows on the new dashboard
 * widgets. Gradient avatar tile + title + meta + optional trailing value
 * + chevron. Wraps in a Link when `href` is set.
 */
interface CardListRowProps {
  href?: string;
  gradient?: GradientName;
  icon?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
}

export function CardListRow({ href, gradient = "primary", icon, title, meta, trailing }: CardListRowProps) {
  const inner = (
    <AnimatedPress
      className="flex items-center gap-3 p-3 rounded-md bg-card border border-border/70 hover:border-primary/30 transition-colors"
    >
      {icon && (
        <GradientTile gradient={gradient} size={32} radius={8}>
          {icon}
        </GradientTile>
      )}
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{title}</div>
        {meta && <div className="text-xs leading-relaxed text-foreground/80 mt-0.5 [overflow-wrap:anywhere]">{meta}</div>}
      </div>
      {trailing && <div className="text-sm font-semibold text-foreground max-w-[40%] text-right tabular-nums [overflow-wrap:anywhere]">{trailing}</div>}
      {href && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
    </AnimatedPress>
  );

  if (href) return <Link href={href} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{inner}</Link>;
  return inner;
}
