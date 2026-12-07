import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { NotificationsList, type NotificationRow } from "@/components/notifications-list";

export const metadata = { title: "Notifications" };

export default async function AdminNotifications() {
  const user = await requireStaff();
  const rows = await asUser(user.id, (tx) => tx<NotificationRow[]>`
    select n.id, n.kind, n.title, n.body, n.link, n.count, n.read_at, n.created_at, w.name as workspace_name
    from notifications n left join workspaces w on w.id = n.workspace_id where n.user_id = ${user.id}
    order by (n.read_at is null) desc, n.created_at desc limit 200`);
  return (
    <>
      <PageHeader title="Notifications" description="In-app only. Related events are grouped while unread. No emails are sent." />
      <NotificationsList rows={rows} tz="UTC" showWorkspace />
    </>
  );
}
