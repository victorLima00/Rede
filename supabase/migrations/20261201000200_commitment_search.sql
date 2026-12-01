create or replace function public.search_commitments(
  p_query text default null,
  p_person_id uuid default null,
  p_created_from timestamptz default null,
  p_created_before timestamptz default null
)
returns table (
  id uuid,
  space_id uuid,
  creator_id uuid,
  recipient_id uuid,
  body text,
  due_at timestamptz,
  status text,
  last_action_by uuid,
  last_action_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  latest_message_id uuid,
  latest_message_body text,
  latest_message_sender_id uuid,
  latest_message_created_at timestamptz,
  matched_message_id uuid,
  matched_message_body text,
  matched_message_sender_id uuid,
  matched_message_created_at timestamptz
)
language sql
stable
security invoker
set search_path = pg_catalog, public, auth
as $$
  with query_term as (
    select nullif(btrim(coalesce(p_query, '')), '') as value
  )
  select
    c.id, c.space_id, c.creator_id, c.recipient_id, c.body, c.due_at,
    c.status, c.last_action_by, c.last_action_at, c.created_at, c.updated_at,
    latest.id, latest.body, latest.sender_id, latest.created_at,
    matched.id, matched.body, matched.sender_id, matched.created_at
  from public.commitments c
  cross join query_term q
  left join lateral (
    select m.id, m.body, m.sender_id, m.created_at
    from public.commitment_messages m
    where m.commitment_id = c.id
    order by m.created_at desc, m.id desc
    limit 1
  ) latest on true
  left join lateral (
    select m.id, m.body, m.sender_id, m.created_at
    from public.commitment_messages m
    where m.commitment_id = c.id
      and q.value is not null
      and strpos(lower(m.body), lower(q.value)) > 0
    order by m.created_at desc, m.id desc
    limit 1
  ) matched on true
  where private.is_space_member(c.space_id)
    and (p_person_id is null or p_person_id in (c.creator_id, c.recipient_id))
    and (p_created_from is null or c.created_at >= p_created_from)
    and (p_created_before is null or c.created_at < p_created_before)
    and (
      q.value is null
      or strpos(lower(c.body), lower(q.value)) > 0
      or matched.id is not null
    )
  order by c.updated_at desc, c.created_at desc
  limit 1000;
$$;

revoke all on function public.search_commitments(text, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.search_commitments(text, uuid, timestamptz, timestamptz)
  to authenticated;
