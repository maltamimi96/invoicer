import { Breadcrumbs, type Crumb } from "@/components/layout/breadcrumbs";

interface Props {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /**
   * Ancestors of this page, nearest last. The page's own title is not a crumb.
   * Passed explicitly because a URL segment is not the word a person
   * recognises — a hunt's crumb is its name, not its uuid.
   */
  trail?: Crumb[];
}

export function PageHeader({ title, subtitle, actions, trail }: Props) {
  return (
    <header className="mb-6 min-w-0 border-b border-border pb-5 sm:mb-8">
      {trail?.length ? <Breadcrumbs trail={trail} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-2 max-w-prose text-sm leading-relaxed text-foreground/80">{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
