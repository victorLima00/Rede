create table public.contacts (
  user_low uuid not null references auth.users (id) on delete cascade,
  user_high uuid not null references auth.users (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default clock_timestamp(),
  responded_at timestamptz,
  primary key (user_low, user_high),
  check (user_low < user_high),
  check (requested_by in (user_low, user_high)),
  check ((status = 'pending') = (responded_at is null))
);

create index contacts_low_status_idx on public.contacts (user_low, status);
create index contacts_high_status_idx on public.contacts (user_high, status);

insert into public.contacts (user_low, user_high, requested_by, status, responded_at)
select
  least(a.user_id, b.user_id),
  greatest(a.user_id, b.user_id),
  s.created_by,
  'accepted',
  clock_timestamp()
from public.space_members a
join public.space_members b on b.space_id = a.space_id and b.user_id <> a.user_id
join public.spaces s on s.id = a.space_id
where s.created_by in (a.user_id, b.user_id)
on conflict (user_low, user_high) do nothing;

create or replace function private.link_space_members_as_contacts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.contacts (user_low, user_high, requested_by, status, responded_at)
  select least(new.user_id, sm.user_id), greatest(new.user_id, sm.user_id),
         new.user_id, 'accepted', clock_timestamp()
  from public.space_members sm
  where sm.space_id = new.space_id and sm.user_id <> new.user_id
  on conflict (user_low, user_high) do nothing;
  return new;
end;
$$;

revoke all on function private.link_space_members_as_contacts() from public, anon, authenticated;

create trigger link_space_members_as_contacts
  after insert on public.space_members
  for each row execute function private.link_space_members_as_contacts();

create or replace function public.accept_space_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions
as $$
declare
  caller_id uuid := auth.uid();
  invite_space_id uuid;
  locked_invite public.space_invites%rowtype;
  owner_id uuid;
  low_id uuid;
  high_id uuid;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;

  select si.space_id into invite_space_id
  from public.space_invites si
  where si.token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256');
  if invite_space_id is null then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;

  perform 1 from public.spaces s where s.id = invite_space_id for update;
  select si.* into locked_invite
  from public.space_invites si
  where si.token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256')
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;
  if locked_invite.revoked_at is not null then
    raise exception using errcode = 'P0001', message = 'invite_revoked';
  end if;
  if locked_invite.used_at is not null then
    raise exception using errcode = 'P0001', message = 'invite_used';
  end if;
  if locked_invite.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'invite_expired';
  end if;

  select s.created_by into owner_id from public.spaces s where s.id = invite_space_id;
  if owner_id = caller_id or exists (
    select 1 from public.space_members sm
    where sm.space_id = invite_space_id and sm.user_id = caller_id
  ) then
    raise exception using errcode = 'P0001', message = 'already_in_space';
  end if;

  if exists (select 1 from public.space_members sm where sm.user_id = caller_id) then
    low_id := least(caller_id, owner_id);
    high_id := greatest(caller_id, owner_id);
    insert into public.contacts (user_low, user_high, requested_by, status, responded_at)
    values (low_id, high_id, owner_id, 'accepted', clock_timestamp())
    on conflict (user_low, user_high) do update
    set status = 'accepted', responded_at = clock_timestamp();
  else
    if (select count(*) from public.space_members sm where sm.space_id = invite_space_id) >= 2 then
      raise exception using errcode = 'P0001', message = 'space_full';
    end if;
    insert into public.space_members (space_id, user_id)
    values (invite_space_id, caller_id);
  end if;

  update public.space_invites
  set used_at = clock_timestamp(), used_by = caller_id
  where id = locked_invite.id;
  return invite_space_id;
end;
$$;

create table public.contact_invites (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references auth.users (id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete cascade,
  revoked_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((used_at is null) = (used_by is null))
);

create index contact_invites_inviter_expiry_idx
  on public.contact_invites (inviter_id, expires_at desc);

alter table public.contacts enable row level security;
alter table public.contact_invites enable row level security;

create policy "Users read their contact relationships"
  on public.contacts for select to authenticated
  using (auth.uid() in (user_low, user_high));

revoke all on public.contacts, public.contact_invites from anon, authenticated;
grant select on public.contacts to authenticated;

create or replace function public.ensure_home_space()
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  home_space_id uuid;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));
  select sm.space_id into home_space_id
  from public.space_members sm
  where sm.user_id = caller_id;
  if home_space_id is not null then
    return home_space_id;
  end if;

  insert into public.spaces (name, created_by)
  values ('Meu espaço', caller_id)
  returning id into home_space_id;
  insert into public.space_members (space_id, user_id)
  values (home_space_id, caller_id);
  return home_space_id;
end;
$$;

create or replace function public.request_contact_by_email(p_email text)
returns table (user_id uuid, display_name text, request_status text)
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  target_id uuid;
  target_name text;
  low_id uuid;
  high_id uuid;
  existing public.contacts%rowtype;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if p_email is null or btrim(p_email) = '' then
    raise exception using errcode = 'P0001', message = 'invalid_email';
  end if;

  select u.id, p.display_name into target_id, target_name
  from auth.users u
  join public.profiles p on p.user_id = u.id
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if target_id is null or target_id = caller_id then
    return;
  end if;

  low_id := least(caller_id, target_id);
  high_id := greatest(caller_id, target_id);
  select c.* into existing from public.contacts c
  where c.user_low = low_id and c.user_high = high_id
  for update;

  if not found then
    insert into public.contacts (user_low, user_high, requested_by, status)
    values (low_id, high_id, caller_id, 'pending')
    on conflict (user_low, user_high) do nothing;
    if found then
      request_status := 'pending';
    else
      select c.* into existing from public.contacts c
      where c.user_low = low_id and c.user_high = high_id
      for update;
      if existing.status = 'accepted' then
        request_status := 'accepted';
      elsif existing.status = 'pending' then
        request_status := case when existing.requested_by = caller_id then 'pending' else 'incoming' end;
      else
        update public.contacts
        set requested_by = caller_id, status = 'pending',
            created_at = clock_timestamp(), responded_at = null
        where user_low = low_id and user_high = high_id;
        request_status := 'pending';
      end if;
    end if;
  elsif existing.status = 'accepted' then
    request_status := 'accepted';
  elsif existing.status = 'pending' then
    request_status := case when existing.requested_by = caller_id then 'pending' else 'incoming' end;
  else
    update public.contacts
    set requested_by = caller_id, status = 'pending', created_at = clock_timestamp(), responded_at = null
    where user_low = low_id and user_high = high_id;
    request_status := 'pending';
  end if;

  user_id := target_id;
  display_name := target_name;
  return next;
end;
$$;

create or replace function public.respond_to_contact_request(p_contact_user_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  low_id uuid;
  high_id uuid;
begin
  if caller_id is null or p_contact_user_id is null or p_contact_user_id = caller_id then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  low_id := least(caller_id, p_contact_user_id);
  high_id := greatest(caller_id, p_contact_user_id);

  update public.contacts
  set status = case when p_accept then 'accepted' else 'declined' end,
      responded_at = clock_timestamp()
  where user_low = low_id
    and user_high = high_id
    and status = 'pending'
    and requested_by <> caller_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'contact_request_not_found';
  end if;
end;
$$;

create or replace function public.create_contact_invite()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions
as $$
declare
  caller_id uuid := auth.uid();
  invite_token text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  update public.contact_invites
  set revoked_at = clock_timestamp()
  where inviter_id = caller_id and used_at is null and revoked_at is null;

  invite_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.contact_invites (inviter_id, token_hash, expires_at)
  values (
    caller_id,
    extensions.digest(convert_to(invite_token, 'UTF8'), 'sha256'),
    clock_timestamp() + interval '48 hours'
  );
  return invite_token;
end;
$$;

create or replace function public.accept_contact_invite(p_token text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions
as $$
declare
  caller_id uuid := auth.uid();
  locked_invite public.contact_invites%rowtype;
  low_id uuid;
  high_id uuid;
begin
  if caller_id is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;

  select ci.* into locked_invite
  from public.contact_invites ci
  where ci.token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256')
  for update;
  if not found or locked_invite.revoked_at is not null or locked_invite.used_at is not null
    or locked_invite.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'invite_invalid';
  end if;
  if locked_invite.inviter_id = caller_id then
    raise exception using errcode = 'P0001', message = 'invite_self';
  end if;

  low_id := least(caller_id, locked_invite.inviter_id);
  high_id := greatest(caller_id, locked_invite.inviter_id);
  insert into public.contacts (user_low, user_high, requested_by, status, responded_at)
  values (low_id, high_id, locked_invite.inviter_id, 'accepted', clock_timestamp())
  on conflict (user_low, user_high) do update
  set status = 'accepted', responded_at = clock_timestamp();

  update public.contact_invites
  set used_at = clock_timestamp(), used_by = caller_id
  where id = locked_invite.id;
end;
$$;

create table public.commitment_participants (
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('creator', 'recipient')),
  access_status text not null check (access_status in ('active', 'invited', 'declined')),
  response_status text not null check (response_status in ('pending', 'confirmed', 'declined')),
  added_by uuid not null references auth.users (id),
  added_at timestamptz not null default clock_timestamp(),
  joined_at timestamptz,
  primary key (commitment_id, user_id),
  check ((access_status = 'active') = (joined_at is not null)),
  check (role <> 'creator' or (access_status = 'active' and response_status = 'confirmed'))
);

create index commitment_participants_user_idx
  on public.commitment_participants (user_id, access_status, commitment_id);
create index commitment_participants_commitment_idx
  on public.commitment_participants (commitment_id, access_status, user_id);

insert into public.commitment_participants (
  commitment_id, user_id, role, access_status, response_status, added_by, joined_at
)
select c.id, c.creator_id, 'creator', 'active', 'confirmed', c.creator_id, c.created_at
from public.commitments c
on conflict do nothing;

insert into public.commitment_participants (
  commitment_id, user_id, role, access_status, response_status, added_by, joined_at
)
select
  c.id, c.recipient_id, 'recipient', 'active',
  case when c.status = 'confirmed' then 'confirmed'
       when c.status = 'declined' then 'declined'
       else 'pending' end,
  c.creator_id, c.created_at
from public.commitments c
on conflict do nothing;

create table public.commitment_participant_events (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  subject_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (event_type in (
    'recipient_invited', 'participant_joined', 'invite_declined', 'response_confirmed', 'response_declined'
  )),
  created_at timestamptz not null default clock_timestamp()
);

create index commitment_participant_events_timeline_idx
  on public.commitment_participant_events (commitment_id, created_at, id);

alter table public.commitment_participants enable row level security;
alter table public.commitment_participant_events enable row level security;

create or replace function private.is_commitment_participant(p_commitment_id uuid, p_include_invited boolean default false)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.commitment_participants cp
    where cp.commitment_id = p_commitment_id
      and cp.user_id = auth.uid()
      and (cp.access_status = 'active' or (p_include_invited and cp.access_status = 'invited'))
  );
$$;

drop policy "Members read their commitments" on public.commitments;
create policy "Participants read their commitments"
  on public.commitments for select to authenticated
  using (private.is_commitment_participant(id, true));

drop policy "Profiles are visible to self and space partner" on public.profiles;
create policy "Profiles are visible to self, contacts, and conversation participants"
  on public.profiles for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.contacts c
      where c.status in ('accepted', 'pending')
        and (c.user_low = (select auth.uid()) and c.user_high = profiles.user_id
          or c.user_high = (select auth.uid()) and c.user_low = profiles.user_id)
    )
    or exists (
      select 1
      from public.commitment_participants mine
      join public.commitment_participants peer on peer.commitment_id = mine.commitment_id
      where mine.user_id = (select auth.uid())
        and mine.access_status = 'active'
        and peer.user_id = profiles.user_id
        and peer.access_status in ('active', 'invited')
    )
    or exists (
      select 1
      from public.space_members mine
      join public.space_members peer on peer.space_id = mine.space_id
      where mine.user_id = (select auth.uid()) and peer.user_id = profiles.user_id
    )
  );

drop policy "Space members read commitment messages" on public.commitment_messages;
create policy "Active commitment participants read messages"
  on public.commitment_messages for select to authenticated
  using (private.is_commitment_participant(commitment_id, false));

drop policy "Space members read commitment status events" on public.commitment_status_events;
create policy "Active commitment participants read status events"
  on public.commitment_status_events for select to authenticated
  using (private.is_commitment_participant(commitment_id, false));

create policy "Participants read commitment participant rows"
  on public.commitment_participants for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_commitment_participant(commitment_id, false)
  );
create policy "Active participants read participant events"
  on public.commitment_participant_events for select to authenticated
  using (private.is_commitment_participant(commitment_id, false));

revoke all on public.commitment_participants, public.commitment_participant_events from anon, authenticated;
grant select on public.commitment_participants, public.commitment_participant_events to authenticated;
grant usage on schema private to authenticated;
revoke all on function private.is_commitment_participant(uuid, boolean) from public, anon, authenticated;
grant execute on function private.is_commitment_participant(uuid, boolean) to authenticated;

create or replace function public.create_group_commitment(
  p_space_id uuid,
  p_recipient_ids uuid[],
  p_body text,
  p_due_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  recipient_ids uuid[];
  new_commitment_id uuid;
  safe_body text := regexp_replace(coalesce(p_body, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  recipient_id uuid;
begin
  if caller_id is null or not private.is_space_member(p_space_id) then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if safe_body ~ '^[[:space:]]*$' or char_length(safe_body) not between 1 and 200 then
    raise exception using errcode = 'P0001', message = 'invalid_text';
  end if;
  if p_due_at is not null and p_due_at <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'due_date_must_be_future';
  end if;
  if coalesce(cardinality(p_recipient_ids), 0) = 0 or array_position(p_recipient_ids, null) is not null then
    raise exception using errcode = 'P0001', message = 'invalid_recipients';
  end if;

  select array_agg(distinct recipient order by recipient)
  into recipient_ids
  from unnest(p_recipient_ids) recipient;
  if caller_id = any(recipient_ids) or exists (
    select 1
    from unnest(recipient_ids) requested(user_id)
    left join public.contacts c
      on c.user_low = least(caller_id, requested.user_id)
      and c.user_high = greatest(caller_id, requested.user_id)
      and c.status = 'accepted'
    where c.user_low is null
  ) then
    raise exception using errcode = 'P0001', message = 'contacts_required';
  end if;

  insert into public.commitments (
    space_id, creator_id, recipient_id, body, due_at, status, last_action_by
  )
  values (p_space_id, caller_id, recipient_ids[1], safe_body, p_due_at, 'pending', caller_id)
  returning id into new_commitment_id;

  insert into public.commitment_participants (
    commitment_id, user_id, role, access_status, response_status, added_by, joined_at
  )
  values (new_commitment_id, caller_id, 'creator', 'active', 'confirmed', caller_id, clock_timestamp());

  foreach recipient_id in array recipient_ids loop
    insert into public.commitment_participants (
      commitment_id, user_id, role, access_status, response_status, added_by, joined_at
    )
    values (new_commitment_id, recipient_id, 'recipient', 'active', 'pending', caller_id, clock_timestamp());
    insert into public.commitment_participant_events (commitment_id, actor_id, subject_id, event_type)
    values (new_commitment_id, caller_id, recipient_id, 'recipient_invited');
  end loop;

  return new_commitment_id;
end;
$$;

create or replace function public.create_commitment(
  p_space_id uuid,
  p_recipient_id uuid,
  p_body text,
  p_due_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if auth.uid() is null or p_recipient_id = auth.uid() then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  return public.create_group_commitment(p_space_id, array[p_recipient_id], p_body, p_due_at);
end;
$$;

create or replace function public.respond_to_commitment(p_commitment_id uuid, p_action text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  current_response text;
  next_response text;
  next_status text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id and private.is_commitment_participant(c.id, false)
  for update;
  if not found or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select cp.response_status into current_response
  from public.commitment_participants cp
  where cp.commitment_id = p_commitment_id
    and cp.user_id = caller_id
    and cp.role = 'recipient'
    and cp.access_status = 'active'
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  if p_action = 'confirm' and current_response = 'pending' then
    next_response := 'confirmed';
  elsif p_action = 'decline' and current_response in ('pending', 'confirmed') then
    next_response := 'declined';
  else
    raise exception using errcode = 'P0001', message = 'invalid_transition';
  end if;

  update public.commitment_participants
  set response_status = next_response
  where commitment_id = p_commitment_id and user_id = caller_id;
  insert into public.commitment_participant_events (commitment_id, actor_id, subject_id, event_type)
  values (
    p_commitment_id, caller_id, caller_id,
    case when next_response = 'confirmed' then 'response_confirmed' else 'response_declined' end
  );

  if exists (
    select 1 from public.commitment_participants
    where commitment_id = p_commitment_id and role = 'recipient'
      and (access_status = 'invited'
        or (access_status = 'active' and response_status = 'pending'))
  ) then
    next_status := 'pending';
  elsif exists (
    select 1 from public.commitment_participants
    where commitment_id = p_commitment_id and role = 'recipient'
      and response_status = 'declined'
  ) then
    next_status := 'declined';
  else
    next_status := 'confirmed';
  end if;

  update public.commitments
  set status = next_status, last_action_by = caller_id,
      last_action_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = p_commitment_id;
  return p_commitment_id;
end;
$$;

create or replace function public.respond_to_commitment_invite(p_commitment_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  next_status text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id
  for update;
  if not found or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'commitment_invite_not_found';
  end if;

  update public.commitment_participants cp
  set access_status = case when p_accept then 'active' else 'declined' end,
      response_status = case when p_accept then 'pending' else 'declined' end,
      joined_at = case when p_accept then clock_timestamp() else null end
  from public.commitments c
  where cp.commitment_id = p_commitment_id
    and cp.user_id = caller_id
    and cp.role = 'recipient'
    and cp.access_status = 'invited'
    and cp.commitment_id = c.id;
  if not found then
    raise exception using errcode = 'P0001', message = 'commitment_invite_not_found';
  end if;

  insert into public.commitment_participant_events (commitment_id, actor_id, subject_id, event_type)
  values (
    p_commitment_id, caller_id, caller_id,
    case when p_accept then 'participant_joined' else 'invite_declined' end
  );
  if exists (
    select 1 from public.commitment_participants
    where commitment_id = p_commitment_id and role = 'recipient'
      and (access_status = 'invited'
        or (access_status = 'active' and response_status = 'pending'))
  ) then
    next_status := 'pending';
  elsif exists (
    select 1 from public.commitment_participants
    where commitment_id = p_commitment_id and role = 'recipient'
      and response_status = 'declined'
  ) then
    next_status := 'declined';
  else
    next_status := 'confirmed';
  end if;
  update public.commitments
  set status = next_status,
      last_action_by = caller_id, last_action_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where id = p_commitment_id;
end;
$$;

create or replace function public.add_commitment_participants(p_commitment_id uuid, p_user_ids uuid[])
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  target_id uuid;
begin
  if caller_id is null or coalesce(cardinality(p_user_ids), 0) = 0
    or array_position(p_user_ids, null) is not null then
    raise exception using errcode = 'P0001', message = 'invalid_recipients';
  end if;
  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id
  for update;
  if not found or caller_id <> current_commitment.creator_id
    or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  for target_id in select distinct unnest(p_user_ids) loop
    if target_id = caller_id or not exists (
      select 1 from public.contacts c
      where c.user_low = least(caller_id, target_id)
        and c.user_high = greatest(caller_id, target_id)
        and c.status = 'accepted'
    ) or exists (
      select 1 from public.commitment_participants cp
      where cp.commitment_id = p_commitment_id and cp.user_id = target_id
    ) then
      raise exception using errcode = 'P0001', message = 'invalid_recipients';
    end if;
  end loop;

  for target_id in select distinct unnest(p_user_ids) loop
    insert into public.commitment_participants (
      commitment_id, user_id, role, access_status, response_status, added_by
    )
    values (p_commitment_id, target_id, 'recipient', 'invited', 'pending', caller_id);
    insert into public.commitment_participant_events (commitment_id, actor_id, subject_id, event_type)
    values (p_commitment_id, caller_id, target_id, 'recipient_invited');
  end loop;
  update public.commitments
  set status = 'pending', updated_at = clock_timestamp(),
      last_action_by = caller_id, last_action_at = clock_timestamp()
  where id = p_commitment_id;
end;
$$;

create or replace function public.manage_commitment(p_commitment_id uuid, p_action text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  next_status text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id
  for update;
  if not found or caller_id <> current_commitment.creator_id then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  if p_action = 'cancel' and current_commitment.status in ('pending', 'confirmed', 'declined') then
    next_status := 'cancelled';
  elsif p_action = 'complete' and current_commitment.status = 'confirmed'
    and not exists (
      select 1 from public.commitment_participants cp
      where cp.commitment_id = p_commitment_id and cp.role = 'recipient'
        and (cp.access_status = 'invited'
          or (cp.access_status = 'active' and cp.response_status <> 'confirmed'))
    ) then
    next_status := 'completed';
  else
    raise exception using errcode = 'P0001', message = 'invalid_transition';
  end if;

  update public.commitments
  set status = next_status, last_action_by = caller_id,
      last_action_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = p_commitment_id;
  return p_commitment_id;
end;
$$;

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
  where c.id = p_commitment_id and private.is_commitment_participant(c.id, false)
  for update;
  if not found then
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
  where private.is_commitment_participant(c.id, true)
    and (p_person_id is null or exists (
      select 1 from public.commitment_participants cp
      where cp.commitment_id = c.id and cp.user_id = p_person_id
    ))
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

revoke all on function public.ensure_home_space() from public, anon, authenticated;
revoke all on function public.request_contact_by_email(text) from public, anon, authenticated;
revoke all on function public.respond_to_contact_request(uuid, boolean) from public, anon, authenticated;
revoke all on function public.create_contact_invite() from public, anon, authenticated;
revoke all on function public.accept_contact_invite(text) from public, anon, authenticated;
revoke all on function public.create_group_commitment(uuid, uuid[], text, timestamptz) from public, anon, authenticated;
revoke all on function public.create_commitment(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.respond_to_commitment(uuid, text) from public, anon, authenticated;
revoke all on function public.respond_to_commitment_invite(uuid, boolean) from public, anon, authenticated;
revoke all on function public.add_commitment_participants(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.manage_commitment(uuid, text) from public, anon, authenticated;
revoke all on function public.send_commitment_message(uuid, text) from public, anon, authenticated;
revoke all on function public.search_commitments(text, uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.ensure_home_space() to authenticated;
grant execute on function public.request_contact_by_email(text) to authenticated;
grant execute on function public.respond_to_contact_request(uuid, boolean) to authenticated;
grant execute on function public.create_contact_invite() to authenticated;
grant execute on function public.accept_contact_invite(text) to authenticated;
grant execute on function public.create_group_commitment(uuid, uuid[], text, timestamptz) to authenticated;
grant execute on function public.create_commitment(uuid, uuid, text, timestamptz) to authenticated;
grant execute on function public.respond_to_commitment(uuid, text) to authenticated;
grant execute on function public.respond_to_commitment_invite(uuid, boolean) to authenticated;
grant execute on function public.add_commitment_participants(uuid, uuid[]) to authenticated;
grant execute on function public.manage_commitment(uuid, text) to authenticated;
grant execute on function public.send_commitment_message(uuid, text) to authenticated;
grant execute on function public.search_commitments(text, uuid, timestamptz, timestamptz) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'contacts'
  ) then
    alter publication supabase_realtime add table public.contacts;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commitment_participants'
  ) then
    alter publication supabase_realtime add table public.commitment_participants;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'commitment_participant_events'
  ) then
    alter publication supabase_realtime add table public.commitment_participant_events;
  end if;
end;
$$;
