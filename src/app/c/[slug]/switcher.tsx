"use client";
import { useRouter } from "next/navigation";

/** Shown only to client users who belong to more than one workspace. */
export function ClientWorkspaceSwitcher({ current, options }: { current: string; options: { slug: string; name: string }[] }) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center">
      <span className="sr-only">Workspace</span>
      <select value={current} onChange={(e) => router.push(`/c/${e.target.value}`)} className="field h-8 max-w-[220px] py-0 text-[13px]">
        {options.map((o) => (
          <option key={o.slug} value={o.slug}>{o.name}</option>
        ))}
      </select>
    </label>
  );
}
