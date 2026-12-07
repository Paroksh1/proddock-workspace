-- Private attachment storage. No storage.objects policies are granted to client roles:
-- the server authorises each download against public.attachments (RLS) and then issues a
-- short-lived signed URL with the service key.
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 10485760)
on conflict (id) do nothing;
