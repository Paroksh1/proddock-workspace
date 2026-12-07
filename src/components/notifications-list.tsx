import Link from "next/link";
import { EmptyState } from "@/components/ui";
import { formatDateTime, timeAgo } from "@/lib/format";
import { MarkReadButton } from "@/components/client/mark-read";

export interface NotificationRow { id: string; kind: string; title: string; body: string | null; link: string | null; count: number; read_at: string | null; created_at: string; workspace_name: string | null }

export function NotificationsList({ rows, tz, showWorkspace }: { rows: NotificationRow[]; tz: string; showWorkspace?: boolean }) {
  if (rows.length === 0) return <EmptyState title="No notifications." />;
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-[13px] text-mute">
        <span>{unread} unread</span>
        {unread > 0 && <MarkReadButton id="all" label="Mark all as read" />}
      </div>
      <ul className="panel divide-y divide-line">
        {rows.map((n) => (
          <li key={n.id} className={n.read_at ? "px-4 py-3" : "bg-accent-soft/30 px-4 py-3"}>
            <div className="flex items-start gap-3">
              <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-accent"}`} />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px]">
                  {n.link ? <Link href={n.link} className="font-medium hover:underline">{n.title}</Link> : <span className="font-medium">{n.title}</span>}
                  {n.count > 1 && <span className="tabular ml-1.5 rounded-[4px] bg-paper-2 px-1 text-[11.5px] text-mute">×{n.count}</span>}
                </p>
                {n.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">{n.body}</p>}
                <p className="mt-0.5 text-[12px] text-faint" title={formatDateTime(n.created_at, tz)}>{showWorkspace && n.workspace_name ? `${n.workspace_name} · ` : ""}{timeAgo(n.created_at)}</p>
              </div>
              {!n.read_at && <MarkReadButton id={n.id} label="Mark read" />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
