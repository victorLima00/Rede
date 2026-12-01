create table public.commitment_messages (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (
    char_length(btrim(body)) between 1 and 500
    and body !~ '^[[:space:]]*$'
  ),
  created_at timestamptz not null default clock_timestamp()
);

create index commitment_messages_latest_idx
  on public.commitment_messages (commitment_id, created_at desc);

create table public.commitment_status_events (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  from_status text not null check (from_status in ('pending', 'confirmed', 'declined', 'cancelled', 'completed')),
  to_status text not null check (to_status in ('pending', 'confirmed', 'declined', 'cancelled', 'completed')),
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

create index commitment_status_events_timeline_idx
  on public.commitment_status_events (commitment_id, created_at);

alter table public.commitment_messages enable row level security;
alter table public.commitment_status_events enable row level security;

create policy "Space members read commitment messages"
  on public.commitment_messages for select to authenticated
  using (
    exists (
      select 1
      from public.commitments c
      where c.id = commitment_id and private.is_space_member(c.space_id)
    )
  );

create policy "Space members read commitment status events"
  on public.commitment_status_events for select to authenticated
  using (
    exists (
      select 1
      from public.commitments c
      where c.id = commitment_id and private.is_space_member(c.space_id)
    )
  );

revoke all on public.commitment_messages, public.commitment_status_events from anon, authenticated;
grant select on public.commitment_messages, public.commitment_status_events to authenticated;

create or replace function private.record_commitment_status_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.commitment_status_events (
    commitment_id, from_status, to_status, actor_id
  )
  values (
    new.id, old.status, new.status, new.last_action_by
  );
  return new;
end;
$$;

revoke all on function private.record_commitment_status_event() from public, anon, authenticated;

create trigger record_commitment_status_event
  after update of status on public.commitments
  for each row
  when (old.status is distinct from new.status)
  execute function private.record_commitment_status_event();

create or replace function private.touch_commitment_after_message()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.commitments
  set updated_at = clock_timestamp()
  where id = new.commitment_id;
  return new;
end;
$$;

revoke all on function private.touch_commitment_after_message() from public, anon, authenticated;

create trigger touch_commitment_after_message
  after insert on public.commitment_messages
  for each row execute function private.touch_commitment_after_message();

create or replace function public.send_commitment_message(p_commitment_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  safe_body text := regexp_replace(coalesce(p_body, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  new_message_id uuid;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id and private.is_space_member(c.space_id)
  for update;
  if not found
    or caller_id not in (current_commitment.creator_id, current_commitment.recipient_id) then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'commitment_closed';
  end if;
  if safe_body ~ '^[[:space:]]*$' or char_length(safe_body) not between 1 and 500 then
    raise exception using errcode = 'P0001', message = 'invalid_message';
  end if;

  insert into public.commitment_messages (commitment_id, sender_id, body)
  values (p_commitment_id, caller_id, safe_body)
  returning id into new_message_id;
  return new_message_id;
end;
$$;

create or replace function public.latest_commitment_messages(p_commitment_ids uuid[])
returns table (
  commitment_id uuid,
  sender_id uuid,
  body text,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select distinct on (m.commitment_id)
    m.commitment_id, m.sender_id, m.body, m.created_at
  from public.commitment_messages m
  where m.commitment_id = any(p_commitment_ids)
  order by m.commitment_id, m.created_at desc, m.id desc;
$$;

revoke all on function public.send_commitment_message(uuid, text) from public, anon, authenticated;
revoke all on function public.latest_commitment_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.send_commitment_message(uuid, text) to authenticated;
grant execute on function public.latest_commitment_messages(uuid[]) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commitments'
  ) then
    alter publication supabase_realtime add table public.commitments;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commitment_messages'
  ) then
    alter publication supabase_realtime add table public.commitment_messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commitment_status_events'
  ) then
    alter publication supabase_realtime add table public.commitment_status_events;
  end if;
end;
$$;
