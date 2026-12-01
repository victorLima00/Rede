create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (
    char_length(btrim(display_name)) between 1 and 50
    and display_name !~ '^[[:space:]]*$'
  ),
  created_at timestamptz not null default now()
);

create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (
    char_length(btrim(name)) between 1 and 40
    and name !~ '^[[:space:]]*$'
  ),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.space_members (
  space_id uuid not null references public.spaces (id) on delete cascade,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (space_id, user_id)
);

create table public.space_invites (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((used_at is null) = (used_by is null))
);

create table public.commitments (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  creator_id uuid not null references auth.users (id),
  recipient_id uuid not null references auth.users (id),
  body text not null check (
    char_length(btrim(body)) between 1 and 200
    and body !~ '^[[:space:]]*$'
  ),
  due_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'declined', 'cancelled', 'completed')),
  last_action_by uuid not null references auth.users (id),
  last_action_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (creator_id <> recipient_id)
);

insert into public.profiles (user_id, display_name)
select
  u.id,
  coalesce(
    nullif(left(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), 50), ''),
    'Pessoa'
  )
from auth.users u
on conflict (user_id) do nothing;

create index space_members_space_id_idx on public.space_members (space_id);
create index commitments_space_updated_idx on public.commitments (space_id, updated_at desc);
create index commitments_recipient_status_idx on public.commitments (recipient_id, status);
create index space_invites_space_expiry_idx on public.space_invites (space_id, expires_at desc);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  profile_name text;
begin
  profile_name := left(
    regexp_replace(coalesce(new.raw_user_meta_data ->> 'display_name', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    50
  );
  if profile_name ~ '^[[:space:]]*$' then
    profile_name := 'Pessoa';
  end if;
  insert into public.profiles (user_id, display_name)
  values (new.id, profile_name)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

create or replace function private.is_space_member(p_space_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.space_members sm
    where sm.space_id = p_space_id and sm.user_id = auth.uid()
  );
$$;

create or replace function public.create_space(p_name text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  new_space_id uuid;
  safe_name text := regexp_replace(coalesce(p_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if safe_name ~ '^[[:space:]]*$' or char_length(safe_name) not between 1 and 40 then
    raise exception using errcode = 'P0001', message = 'invalid_space_name';
  end if;
  if exists (select 1 from public.space_members where user_id = caller_id) then
    raise exception using errcode = 'P0001', message = 'already_in_space';
  end if;

  insert into public.spaces (name, created_by)
  values (safe_name, caller_id)
  returning id into new_space_id;
  insert into public.space_members (space_id, user_id)
  values (new_space_id, caller_id);
  return new_space_id;
end;
$$;

create or replace function public.create_space_invite()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions
as $$
declare
  caller_id uuid := auth.uid();
  caller_space_id uuid;
  invite_token text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  select sm.space_id into caller_space_id
  from public.space_members sm
  where sm.user_id = caller_id;
  if caller_space_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  perform 1 from public.spaces s where s.id = caller_space_id for update;
  if (select count(*) from public.space_members sm where sm.space_id = caller_space_id) >= 2 then
    raise exception using errcode = 'P0001', message = 'space_full';
  end if;

  update public.space_invites
  set revoked_at = clock_timestamp()
  where space_id = caller_space_id
    and used_at is null
    and revoked_at is null;

  invite_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.space_invites (space_id, token_hash, expires_at)
  values (
    caller_space_id,
    extensions.digest(convert_to(invite_token, 'UTF8'), 'sha256'),
    clock_timestamp() + interval '48 hours'
  );
  return invite_token;
end;
$$;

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
  if exists (select 1 from public.space_members sm where sm.user_id = caller_id) then
    raise exception using errcode = 'P0001', message = 'already_in_space';
  end if;
  if (select count(*) from public.space_members sm where sm.space_id = invite_space_id) >= 2 then
    raise exception using errcode = 'P0001', message = 'space_full';
  end if;

  insert into public.space_members (space_id, user_id)
  values (invite_space_id, caller_id);
  update public.space_invites
  set used_at = clock_timestamp(), used_by = caller_id
  where id = locked_invite.id;
  return invite_space_id;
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
declare
  caller_id uuid := auth.uid();
  new_commitment_id uuid;
  safe_body text := regexp_replace(coalesce(p_body, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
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
  if p_recipient_id = caller_id
    or not exists (
      select 1 from public.space_members sm
      where sm.space_id = p_space_id and sm.user_id = p_recipient_id
    )
    or (select count(*) from public.space_members sm where sm.space_id = p_space_id) <> 2 then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  insert into public.commitments (
    space_id, creator_id, recipient_id, body, due_at, status, last_action_by
  )
  values (p_space_id, caller_id, p_recipient_id, safe_body, p_due_at, 'pending', caller_id)
  returning id into new_commitment_id;
  return new_commitment_id;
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
  next_status text;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id and private.is_space_member(c.space_id)
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if caller_id <> current_commitment.recipient_id then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  if p_action = 'confirm' and current_commitment.status = 'pending' then
    next_status := 'confirmed';
  elsif p_action = 'decline' and current_commitment.status in ('pending', 'confirmed') then
    next_status := 'declined';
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
  where c.id = p_commitment_id and private.is_space_member(c.space_id)
  for update;
  if not found or caller_id <> current_commitment.creator_id then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  if p_action = 'cancel' and current_commitment.status in ('pending', 'confirmed', 'declined') then
    next_status := 'cancelled';
  elsif p_action = 'complete' and current_commitment.status = 'confirmed' then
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

alter table public.profiles enable row level security;
alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
alter table public.space_invites enable row level security;
alter table public.commitments enable row level security;

create policy "Profiles are visible to self and space partner"
  on public.profiles for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.space_members mine
      join public.space_members partner on partner.space_id = mine.space_id
      where mine.user_id = (select auth.uid()) and partner.user_id = profiles.user_id
    )
  );
create policy "Users update only their own profile"
  on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Members read their space"
  on public.spaces for select to authenticated
  using (private.is_space_member(id));
create policy "Members read their membership list"
  on public.space_members for select to authenticated
  using (private.is_space_member(space_id));
create policy "Members read their commitments"
  on public.commitments for select to authenticated
  using (private.is_space_member(space_id));

revoke all on public.profiles, public.spaces, public.space_members, public.space_invites, public.commitments
  from anon, authenticated;
grant select on public.profiles, public.spaces, public.space_members, public.commitments to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant usage on schema public to authenticated, anon;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;
revoke all on function private.is_space_member(uuid) from public, anon, authenticated;
revoke all on function public.create_space(text) from public, anon, authenticated;
revoke all on function public.create_space_invite() from public, anon, authenticated;
revoke all on function public.accept_space_invite(text) from public, anon, authenticated;
revoke all on function public.create_commitment(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.respond_to_commitment(uuid, text) from public, anon, authenticated;
revoke all on function public.manage_commitment(uuid, text) from public, anon, authenticated;
grant execute on function private.is_space_member(uuid) to authenticated;
grant execute on function public.create_space(text) to authenticated;
grant execute on function public.create_space_invite() to authenticated;
grant execute on function public.accept_space_invite(text) to authenticated;
grant execute on function public.create_commitment(uuid, uuid, text, timestamptz) to authenticated;
grant execute on function public.respond_to_commitment(uuid, text) to authenticated;
grant execute on function public.manage_commitment(uuid, text) to authenticated;
