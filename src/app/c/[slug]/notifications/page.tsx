import { asUser } from "@/lib/db";
import { portal } from "@/server/portal";
import { PageHeader } from "@/components/ui";
import { NotificationsList, type NotificationRow } from "@/components/notifications-list";

export const metadata = { title: "Notifications" };

export default async function ClientNotifications({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { user, ws } = await portal(slug);
  const rows = await asUser(user.id, (tx) => tx<NotificationRow[]>`
    select n.id, n.kind, n.title, n.body, n.link, n.count, n.read_at, n.created_at, null as workspace_name
    from notifications n where n.user_id = ${user.id} and (n.workspace_id = ${ws.id} or n.workspace_id is null)
    order by (n.read_at is null) desc, n.created_at desc limit 200`);
  return (
    <>
      <PageHeader title="Notifications" description="Updates from ProdDock inside this workspace. They are shown here only: no emails or push notifications are sent." />
      <NotificationsList rows={rows} tz={ws.timezone} />
    </>
  );
}
