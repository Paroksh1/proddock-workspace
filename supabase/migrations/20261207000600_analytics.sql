-- Daily activity series with the same filters as app.campaign_metrics (category, country, city, score).
drop function if exists app.metrics_daily(uuid, uuid, date, date, text);

create or replace function app.metrics_daily(
  p_ws uuid, p_campaign uuid, p_from date, p_to date, p_tz text, p_filters jsonb default '{}'::jsonb
) returns table (day date, published bigint, approved bigint, initial_sent bigint, follow_ups bigint,
                 responses bigint, meetings bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.has_workspace_access(p_ws) then raise exception 'PERMISSION: no workspace access'; end if;
  if p_to < p_from or p_to - p_from > 800 then raise exception 'INVALID: date range too long'; end if;
  return query
  with days as (select generate_series(p_from, p_to, interval '1 day')::date as d),
  base as (select p.id, p.first_published_at from prospects p
           where p.workspace_id = p_ws and p.archived_at is null
             and (p_campaign is null or p.campaign_id = p_campaign)
             and (p_filters->>'category' is null or p.category = p_filters->>'category')
             and (p_filters->>'country' is null or p.country = p_filters->>'country')
             and (p_filters->>'city' is null or p.city = p_filters->>'city')
             and (p_filters->>'min_score' is null or p.score_total >= (p_filters->>'min_score')::numeric)
             and (p_filters->>'max_score' is null or p.score_total <= (p_filters->>'max_score')::numeric)),
  pub as (select (first_published_at at time zone p_tz)::date as d, count(*) as n from base
          where first_published_at is not null group by 1),
  appr as (select (x.decided_at at time zone p_tz)::date as d, count(distinct x.prospect_id) as n
           from approval_decisions x join base b on b.id = x.prospect_id where x.decision = 'approved' group by 1),
  ev as (select (e.occurred_at at time zone p_tz)::date as d,
                count(*) filter (where e.kind = 'initial') as ini, count(*) filter (where e.kind = 'follow_up') as fu
         from outreach_events e join base b on b.id = e.prospect_id group by 1),
  rs as (select (r.received_at at time zone p_tz)::date as d, count(*) as n
         from responses r join base b on b.id = r.prospect_id where r.category <> 'out_of_office' group by 1),
  mt as (select (m.confirmed_at at time zone p_tz)::date as d, count(*) as n
         from meetings m join base b on b.id = m.prospect_id where m.confirmed_at is not null group by 1)
  select days.d, coalesce(pub.n, 0), coalesce(appr.n, 0), coalesce(ev.ini, 0), coalesce(ev.fu, 0), coalesce(rs.n, 0), coalesce(mt.n, 0)
  from days left join pub on pub.d = days.d left join appr on appr.d = days.d left join ev on ev.d = days.d
       left join rs on rs.d = days.d left join mt on mt.d = days.d
  order by days.d;
end $$;

revoke execute on function app.metrics_daily(uuid, uuid, date, date, text, jsonb) from anon, public;
grant execute on function app.metrics_daily(uuid, uuid, date, date, text, jsonb) to authenticated, service_role;
