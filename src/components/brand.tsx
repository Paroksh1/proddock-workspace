export function BrandMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="#1d1c1a" />
      <path d="M9 23V9h7.2c3.4 0 5.6 2 5.6 5s-2.2 5-5.6 5H12.6" fill="none" stroke="#f6f4ef" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="23" cy="23" r="2.2" fill="#b4441f" />
    </svg>
  );
}

export function Wordmark({ sub }: { sub?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <BrandMark />
      <span className="leading-none">
        <span className="block text-[13.5px] font-semibold tracking-[-0.01em] text-ink">ProdDock Workspace</span>
        {sub && <span className="mt-0.5 block text-[11.5px] text-mute">{sub}</span>}
      </span>
    </span>
  );
}
