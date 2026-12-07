import "server-only";
import type { Tx } from "@/lib/db";
import type { ProspectOpt } from "./forms";

export async function loadMeetingProspects(tx: Tx, ws: string | null): Promise<ProspectOpt[]> {
  return tx<ProspectOpt[]>`
    select p.id, w.name || ' · ' || p.organisation_name as label, w.timezone,
      coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'description', o.description)) from opportunities o where o.prospect_id = p.id and o.archived_at is null), '[]'::jsonb) as opportunities
    from prospects p join workspaces w on w.id = p.workspace_id
    where p.archived_at is null and p.current_version_id is not null and (${ws}::uuid is null or p.workspace_id = ${ws})
      and (exists (select 1 from outreach_events e where e.prospect_id = p.id) or exists (select 1 from responses r where r.prospect_id = p.id))
    order by w.name, p.organisation_name`;
}
