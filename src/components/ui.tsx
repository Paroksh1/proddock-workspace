import Link from "next/link";
import clsx from "clsx";
import { ChevronRight, Info } from "lucide-react";
import type { ReactNode, ComponentProps } from "react";
import type { Tone } from "@/lib/labels";
import { labelOf, toneOf } from "@/lib/labels";
import { InfoTip } from "@/components/client/info-tip";

export { clsx as cx };

const toneClass: Record<Tone, string> = {
  neutral: "bg-paper-2 text-ink-2 border-line-2",
  info: "bg-info-soft text-info border-[#c9d8ea]",
  positive: "bg-pos-soft text-pos border-[#c7dfd0]",
  negative: "bg-neg-soft text-neg border-[#ecc7c1]",
  caution: "bg-caution-soft text-caution border-[#ead8ae]",
  accent: "bg-accent-soft text-accent-ink border-[#efcdbf]",
  muted: "bg-transparent text-mute border-line",
};

const dotClass: Record<Tone, string> = {
  neutral: "bg-ink-2",
  info: "bg-info",
  positive: "bg-pos",
  negative: "bg-neg",
  caution: "bg-caution",
  accent: "bg-accent",
  muted: "bg-faint",
};

export function Pill({ tone = "neutral", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-1.5 py-[1px] text-[12px] font-medium leading-[18px]",
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Compact status: coloured dot + label. Used where many statuses sit in a table. */
export function Status({ map, value, className }: { map: Parameters<typeof labelOf>[0]; value: string | null | undefined; className?: string }) {
  const tone = toneOf(map, value);
  return (
    <span className={clsx("inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-2", className)}>
      <span aria-hidden className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", dotClass[tone])} />
      {labelOf(map, value)}
    </span>
  );
}

export function StatusPill({ map, value }: { map: Parameters<typeof labelOf>[0]; value: string | null | undefined }) {
  return <Pill tone={toneOf(map, value)}>{labelOf(map, value)}</Pill>;
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "accent";
type BtnSize = "sm" | "md";
const btnBase =
  "inline-flex items-center justify-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none select-none";
const btnVariant: Record<BtnVariant, string> = {
  primary: "bg-ink text-white hover:bg-[#33312d] border border-ink",
  accent: "bg-accent text-white hover:bg-accent-ink border border-accent",
  secondary: "bg-surface text-ink border border-line-2 hover:bg-surface-2 hover:border-[#c4bfb2]",
  ghost: "text-ink-2 hover:bg-paper-2 border border-transparent",
  danger: "bg-surface text-neg border border-[#e3bdb7] hover:bg-neg-soft",
};
const btnSize: Record<BtnSize, string> = {
  sm: "h-7 px-2.5 text-[12.5px]",
  md: "h-8.5 px-3.5 text-[13.5px]",
};

export function buttonClass(variant: BtnVariant = "secondary", size: BtnSize = "md", className?: string) {
  return clsx(btnBase, btnVariant[variant], btnSize[size], className);
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ComponentProps<"button"> & { variant?: BtnVariant; size?: BtnSize }) {
  return <button className={buttonClass(variant, size, className)} {...rest} />;
}

export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  className,
  children,
  ...rest
}: { href: string; variant?: BtnVariant; size?: BtnSize; className?: string; children: ReactNode } & Omit<ComponentProps<typeof Link>, "href" | "className">) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}

export interface Crumb {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1 text-[12.5px] text-mute">
      {items.map((c, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronRight aria-hidden className="h-3 w-3 text-faint" />}
          {c.href ? (
            <Link href={c.href} className="hover:text-ink">
              {c.label}
            </Link>
          ) : (
            <span className="text-ink-2" aria-current="page">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  description,
  crumbs,
  actions,
  meta,
}: {
  title: ReactNode;
  description?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="mb-5">
      {crumbs && crumbs.length > 0 && <Breadcrumbs items={crumbs} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold leading-tight text-ink">{title}</h1>
          {description && <p className="mt-1 max-w-3xl text-[13.5px] text-mute">{description}</p>}
          {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
        </div>
        {actions && <div className="no-print flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={clsx("panel", className)}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[14px] font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-[12.5px] text-mute">{description}</p>}
          </div>
          {actions && <div className="no-print flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={clsx("px-4 py-3.5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  children,
  action,
  compact,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={clsx("flex flex-col items-start gap-1.5", compact ? "py-3" : "py-8 sm:px-2")}>
      <p className="text-[13.5px] font-medium text-ink-2">{title}</p>
      {children && <div className="max-w-xl text-[13px] text-mute">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  definition,
  href,
  emphasis,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  definition?: string;
  href?: string;
  emphasis?: boolean;
}) {
  const body = (
    <div className={clsx("flex h-full flex-col justify-between gap-1 px-4 py-3", href && "transition-colors hover:bg-surface-2")}>
      <div className="flex items-center gap-1 text-[12.5px] text-mute">
        <span>{label}</span>
        {definition && <InfoTip text={definition} />}
      </div>
      <div className={clsx("tabular text-[22px] font-semibold leading-tight", emphasis ? "text-accent-ink" : "text-ink")}>{value}</div>
      {hint && <div className="text-[12px] text-faint">{hint}</div>}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}

/** A row of stats separated by hairlines, inside one panel. */
export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 | 6 }) {
  const c = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5", 6: "sm:grid-cols-3 lg:grid-cols-6" }[cols];
  return (
    <div className={clsx("panel grid grid-cols-2 overflow-hidden [&>*]:border-line [&>*]:border-b [&>*]:border-r", c)}>
      {children}
    </div>
  );
}

export function DefinitionList({ items, cols = 2 }: { items: { label: string; value: ReactNode; wide?: boolean }[]; cols?: 1 | 2 | 3 }) {
  const visible = items.filter((i) => i.value !== null && i.value !== undefined && i.value !== "" && i.value !== false);
  if (visible.length === 0) return <p className="text-[13px] text-faint">Not recorded.</p>;
  return (
    <dl className={clsx("grid gap-x-6 gap-y-3", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-3")}>
      {visible.map((i) => (
        <div key={i.label} className={clsx("min-w-0", i.wide && "sm:col-span-full")}>
          <dt className="text-[12px] text-mute">{i.label}</dt>
          <dd className="mt-0.5 whitespace-pre-line break-words text-[13.5px] text-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ tone = "info", title, children, className }: { tone?: Tone; title?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div role={tone === "negative" ? "alert" : "status"} className={clsx("flex gap-2.5 rounded-[6px] border px-3 py-2.5 text-[13px]", toneClass[tone], className)}>
      <Info aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={clsx(title && "mt-0.5", "opacity-90")}>{children}</div>}
      </div>
    </div>
  );
}

export function SampleBadge() {
  return (
    <Pill tone="caution" title="Development demonstration data. Not real research or activity.">
      Sample data
    </Pill>
  );
}

export function Avatar({ name, staff, size = 24 }: { name: string; staff?: boolean; size?: number }) {
  const ini = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join("");
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        staff ? "bg-ink text-white" : "bg-accent-soft text-accent-ink",
      )}
    >
      {ini || "?"}
    </span>
  );
}

export function TabLinks({ tabs, current }: { tabs: { key: string; label: string; href: string; count?: number }[]; current: string }) {
  return (
    <div className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          role="tab"
          aria-selected={t.key === current}
          className={clsx(
            "-mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-[13px] font-medium",
            t.key === current ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink",
          )}
        >
          {t.label}
          {t.count !== undefined && (
            <span className={clsx("tabular rounded-[4px] px-1 text-[11.5px]", t.key === current ? "bg-accent-soft text-accent-ink" : "bg-paper-2 text-mute")}>{t.count}</span>
          )}
        </Link>
      ))}
    </div>
  );
}

export function ExternalLink({ href, children, className }: { href: string | null; children: ReactNode; className?: string }) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={clsx("link break-words", className)}>
      {children}
    </a>
  );
}

export function Pagination({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="no-print mt-3 flex items-center justify-between text-[12.5px] text-mute">
      <span className="tabular">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex gap-1.5">
        {page > 1 ? <LinkButton size="sm" href={hrefFor(page - 1)}>Previous</LinkButton> : <span className={buttonClass("secondary", "sm", "opacity-40")}>Previous</span>}
        {page < pages ? <LinkButton size="sm" href={hrefFor(page + 1)}>Next</LinkButton> : <span className={buttonClass("secondary", "sm", "opacity-40")}>Next</span>}
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[3px] border border-line-2 bg-surface px-1 font-mono text-[11px] text-mute">{children}</kbd>;
}
