-- Clients may only see attachments that belong to a prospect they can see in its published form.
drop policy attachments_select on public.attachments;
create policy attachments_select on public.attachments for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and client_visible and archived_at is null
      and exists (select 1 from public.prospects p where p.id = prospect_id and p.current_version_id is not null and p.archived_at is null))
);
