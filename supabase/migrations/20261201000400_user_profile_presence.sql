create table public.profile_details (
  user_id uuid primary key references auth.users (id) on delete cascade,
  description text not null default '' check (char_length(btrim(description)) <= 500),
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.profile_details (user_id)
select p.user_id from public.profiles p
on conflict (user_id) do nothing;

create or replace function private.create_profile_details_for_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.profile_details (user_id)
  values (new.user_id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function private.create_profile_details_for_user() from public, anon, authenticated;

create trigger create_profile_details_for_user
  after insert on public.profiles
  for each row execute function private.create_profile_details_for_user();

alter table public.profile_details enable row level security;

create policy "Users read their own and accepted contacts' profile details"
  on public.profile_details for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.contacts c
      where c.status = 'accepted'
        and (
          (c.user_low = (select auth.uid()) and c.user_high = profile_details.user_id)
          or (c.user_high = (select auth.uid()) and c.user_low = profile_details.user_id)
        )
    )
  );

revoke all on public.profile_details from anon, authenticated;
grant select on public.profile_details to authenticated;

create table public.user_presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default clock_timestamp()
);

alter table public.user_presence enable row level security;

revoke all on public.user_presence from anon, authenticated;

create or replace function public.save_my_profile(p_display_name text, p_description text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  safe_display_name text := regexp_replace(coalesce(p_display_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  safe_description text := regexp_replace(coalesce(p_description, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if safe_display_name ~ '^[[:space:]]*$' or char_length(safe_display_name) not between 1 and 50 then
    raise exception using errcode = 'P0001', message = 'invalid_profile_name';
  end if;
  if char_length(safe_description) > 500 then
    raise exception using errcode = 'P0001', message = 'invalid_profile_description';
  end if;

  update public.profiles
  set display_name = safe_display_name
  where user_id = caller_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;

  insert into public.profile_details (user_id, description, updated_at)
  values (caller_id, safe_description, clock_timestamp())
  on conflict (user_id) do update
  set description = excluded.description,
      updated_at = excluded.updated_at;
end;
$$;

create or replace function public.touch_my_presence()
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  seen_at timestamptz := clock_timestamp();
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  insert into public.user_presence (user_id, last_seen_at)
  values (caller_id, seen_at)
  on conflict (user_id) do update
  set last_seen_at = excluded.last_seen_at;
  return seen_at;
end;
$$;

create or replace function public.get_contact_presence(p_user_ids uuid[])
returns table (user_id uuid, is_online boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  return query
  select presence.user_id,
         presence.last_seen_at >= statement_timestamp() - interval '90 seconds'
           and presence.last_seen_at <= statement_timestamp()
  from public.user_presence presence
  where presence.user_id = any(coalesce(p_user_ids, '{}'::uuid[]))
    and (
      presence.user_id = caller_id
      or exists (
        select 1 from public.contacts c
        where c.status = 'accepted'
          and (
            (c.user_low = caller_id and c.user_high = presence.user_id)
            or (c.user_high = caller_id and c.user_low = presence.user_id)
          )
      )
    );
end;
$$;

revoke all on function public.save_my_profile(text, text) from public, anon, authenticated;
revoke all on function public.touch_my_presence() from public, anon, authenticated;
revoke all on function public.get_contact_presence(uuid[]) from public, anon, authenticated;
grant execute on function public.save_my_profile(text, text) to authenticated;
grant execute on function public.touch_my_presence() to authenticated;
grant execute on function public.get_contact_presence(uuid[]) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profile_details'
  ) then
    alter publication supabase_realtime add table public.profile_details;
  end if;
end;
$$;
