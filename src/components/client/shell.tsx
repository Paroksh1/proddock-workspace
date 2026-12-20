"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import clsx from "clsx";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  Bell, Building2, CalendarClock, CheckCheck, ChevronsUpDown, ClipboardList, FileText, Flag, Gauge, Layers,
  LayoutGrid, LogOut, Mail, Menu, MessagesSquare, Search, Settings, SlidersHorizontal, Users, X, KeyRound, Eye, Sun, FileUp, ShieldCheck, ShieldAlert } from "lucide-react";

const ICONS = {
  hq: Gauge, clients: Building2, campaigns: Flag, prospects: Users, batches: Layers, approvals: CheckCheck,
  outreach: Mail, responses: MessagesSquare, meetings: CalendarClock, reports: FileText, notifications: Bell,
  settings: Settings, overview: LayoutGrid, review: ClipboardList, campaign: SlidersHorizontal, today: Sun, import: FileUp, qualification: ShieldCheck, compliance: ShieldAlert,
} as const;
export type IconKey = keyof typeof ICONS;

export interface NavItem {
  href: string;
  label: string;
  icon: IconKey;
  count?: number;
  exact?: boolean;
}

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <ul className="space-y-0.5">
      {items.map((i) => {
        const Icon = ICONS[i.icon];
        const active = i.exact ? path === i.href : path === i.href || path.startsWith(i.href + "/");
        return (
          <li key={i.href}>
            <Link
              href={i.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "group flex items-center gap-2.5 rounded-[6px] px-2.5 py-[7px] text-[13.5px] transition-colors",
                active ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--line)]" : "text-ink-2 hover:bg-paper-2",
              )}
            >
              <Icon aria-hidden className={clsx("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint group-hover:text-mute")} />
              <span className="flex-1 truncate">{i.label}</span>
              {i.count ? (
                <span className={clsx("tabular rounded-[4px] px-1.5 text-[11.5px] font-medium", active ? "bg-accent-soft text-accent-ink" : "bg-paper-2 text-mute")}>
                  {i.count}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function UserMenu({ name, role, extra }: { name: string; role: string; extra?: { href: string; label: string }[] }) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left hover:bg-paper-2">
        <span aria-hidden className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[10.5px] font-semibold text-white">
          {name.split(/\s+/).slice(0, 2).map((s) => s[0]).join("").toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-medium">{name}</span>
          <span className="block truncate text-[11.5px] text-mute">{role}</span>
        </span>
        <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 text-faint" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content side="top" align="start" sideOffset={6} className="z-50 min-w-[220px] rounded-[8px] border border-line bg-surface p-1 shadow-xl">
          {extra?.map((e) => (
            <Dropdown.Item key={e.href} asChild>
              <Link href={e.href} className="flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-paper-2">
                <Eye aria-hidden className="h-3.5 w-3.5 text-faint" /> {e.label}
              </Link>
            </Dropdown.Item>
          ))}
          <Dropdown.Item asChild>
            <Link href="/account/password" className="flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-paper-2">
              <KeyRound aria-hidden className="h-3.5 w-3.5 text-faint" /> Change password
            </Link>
          </Dropdown.Item>
          <Dropdown.Separator className="my-1 h-px bg-line" />
          <form action="/auth/signout" method="post">
            <Dropdown.Item asChild>
              <button type="submit" className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[13px] outline-none data-[highlighted]:bg-paper-2">
                <LogOut aria-hidden className="h-3.5 w-3.5 text-faint" /> Sign out
              </button>
            </Dropdown.Item>
          </form>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

/**
 * App frame: fixed sidebar on desktop, slide-in drawer on small screens.
 */
export function AppFrame({
  brand,
  nav,
  secondaryNav,
  footer,
  topbar,
  banner,
  children,
}: {
  brand: ReactNode;
  nav: NavItem[];
  secondaryNav?: NavItem[];
  footer: ReactNode;
  topbar?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const path = usePathname();
  // The drawer belongs to the page it was opened on, so navigating closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const setOpen = (v: boolean) => setOpenOn(v ? path : null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenOn(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="px-3 pb-3 pt-4">{brand}</div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-3">
        <NavList items={nav} onNavigate={() => setOpen(false)} />
        {secondaryNav && secondaryNav.length > 0 && (
          <>
            <div className="mx-2.5 my-3 h-px bg-line" />
            <NavList items={secondaryNav} onNavigate={() => setOpen(false)} />
          </>
        )}
      </nav>
      <div className="border-t border-line px-2 py-2">{footer}</div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:pl-[244px]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[244px] border-r border-line bg-paper lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-[rgba(29,28,26,0.3)]" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[86%] max-w-[300px] border-r border-line bg-paper shadow-2xl">
            <button onClick={() => setOpen(false)} className="absolute right-2 top-3 rounded p-1.5 text-mute hover:bg-paper-2" aria-label="Close navigation">
              <X className="h-4 w-4" />
            </button>
            {sidebar}
          </div>
        </div>
      )}
      <div className="no-print sticky top-0 z-20 border-b border-line bg-paper/95 backdrop-blur supports-[backdrop-filter]:bg-paper/85">
        <div className="flex h-12 items-center gap-2 px-3 sm:px-5">
          <button onClick={() => setOpen(true)} className="-ml-1 rounded p-1.5 text-ink-2 hover:bg-paper-2 lg:hidden" aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">{topbar}</div>
        </div>
      </div>
      {banner}
      <main id="main" className="mx-auto w-full max-w-[1320px] px-3 py-5 sm:px-6 sm:py-6">
        {children}
      </main>
    </div>
  );
}

export function SearchBox({ action, placeholder, defaultValue }: { action: string; placeholder: string; defaultValue?: string }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <form
      role="search"
      className="relative w-full max-w-[420px]"
      onSubmit={(e) => {
        e.preventDefault();
        const q = new FormData(e.currentTarget).get("q");
        router.push(`${action}?q=${encodeURIComponent(String(q ?? ""))}`);
      }}
    >
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
      <label htmlFor="global-search" className="sr-only">Search</label>
      <input
        id="global-search"
        name="q"
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="h-8 w-full rounded-[6px] border border-line bg-surface pl-8 pr-12 text-[13px] outline-none transition-colors placeholder:text-faint focus:border-ink-2"
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1 font-mono text-[10.5px] text-faint sm:block">⌘K</kbd>
    </form>
  );
}

export function WorkspaceSwitcher({
  current,
  options,
  onSelect,
  allLabel,
}: {
  current: string;
  options: { value: string; label: string }[];
  onSelect: (value: string) => Promise<void>;
  allLabel?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Workspace</span>
      <select
        value={current}
        disabled={pending}
        onChange={async (e) => {
          setPending(true);
          try {
            await onSelect(e.target.value);
            // Land on the section's own page with no filters: a record, campaign or batch from the
            // previous client would otherwise stay on screen or empty the new client's lists.
            const section = pathname.split("/").slice(0, 3).join("/") || "/";
            router.replace(section);
            router.refresh();
          } finally {
            setPending(false);
          }
        }}
        className="field h-8 max-w-[220px] py-0 text-[13px]"
      >
        {allLabel && <option value="all">{allLabel}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

export function BellLink({ href, count }: { href: string; count: number }) {
  return (
    <Link href={href} className="relative inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-ink-2 hover:bg-paper-2" aria-label={count ? `Notifications, ${count} unread` : "Notifications"}>
      <Bell aria-hidden className="h-4 w-4" />
      {count > 0 && (
        <span className="tabular absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
