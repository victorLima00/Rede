alter table public.commitment_participants
  add column push_enabled boolean not null default false,
  add column reminder_minutes integer[] not null default '{}',
  add constraint commitment_participants_reminder_minutes_check
    check (
      reminder_minutes <@ array[5, 10, 15, 30, 60, 180, 360, 1440]::integer[]
      and array_position(reminder_minutes, null) is null
    );

alter table public.push_notification_outbox
  add column cancelled_at timestamptz;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'push_notification_outbox'
      and column_name = 'delivered_at'
  ) then
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'push_notification_outbox'
        and column_name = 'completed_at'
    ) then
      raise exception 'push_notification_outbox_has_both_delivered_at_and_completed_at';
    end if;
    alter table public.push_notification_outbox rename column delivered_at to completed_at;
  elsif not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'push_notification_outbox'
      and column_name = 'completed_at'
  ) then
    raise exception 'push_notification_outbox_requires_delivered_at_or_completed_at';
  end if;
end;
$$;

drop index public.push_notification_outbox_pending_idx;
create index push_notification_outbox_pending_idx
  on public.push_notification_outbox (created_at, locked_until)
  where completed_at is null and failed_at is null and cancelled_at is null;

drop index public.push_notification_outbox_reminder_unique_idx;
create unique index push_notification_outbox_reminder_unique_idx
  on public.push_notification_outbox (commitment_id, recipient_id, reminder_minutes)
  where event_type = 'reminder' and cancelled_at is null;

alter table public.push_notification_outbox
  drop constraint if exists push_notification_outbox_reminder_minutes_check;
alter table public.push_notification_outbox
  add constraint push_notification_outbox_reminder_minutes_check
  check (reminder_minutes in (5, 10, 15, 30, 60, 180, 360, 1440));

create table public.commitment_due_date_proposals (
  id uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  proposed_by uuid references auth.users (id) on delete set null,
  current_due_at timestamptz,
  proposed_due_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  check (current_due_at is distinct from proposed_due_at),
  check ((status = 'pending') = (resolved_at is null))
);

create unique index commitment_due_date_proposals_one_pending_idx
  on public.commitment_due_date_proposals (commitment_id)
  where status = 'pending';
create index commitment_due_date_proposals_timeline_idx
  on public.commitment_due_date_proposals (commitment_id, created_at, id);

create table public.commitment_due_date_proposal_responses (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.commitment_due_date_proposals (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  decision text not null check (decision in ('accepted', 'rejected')),
  created_at timestamptz not null default clock_timestamp()
);

create unique index commitment_due_date_proposal_responses_user_idx
  on public.commitment_due_date_proposal_responses (proposal_id, user_id)
  where user_id is not null;
create index commitment_due_date_proposal_responses_proposal_idx
  on public.commitment_due_date_proposal_responses (proposal_id, created_at);

create table public.commitment_due_date_proposal_events (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.commitment_due_date_proposals (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event_type text not null check (event_type in ('proposed', 'edited', 'approved', 'rejected', 'accepted', 'cancelled')),
  created_at timestamptz not null default clock_timestamp()
);

create index commitment_due_date_proposal_events_timeline_idx
  on public.commitment_due_date_proposal_events (proposal_id, created_at, id);

alter table public.commitment_due_date_proposals enable row level security;
alter table public.commitment_due_date_proposal_responses enable row level security;
alter table public.commitment_due_date_proposal_events enable row level security;

create policy "Participants read deadline proposals"
  on public.commitment_due_date_proposals for select to authenticated
  using (private.is_commitment_participant(commitment_id, false));
create policy "Participants read deadline proposal responses"
  on public.commitment_due_date_proposal_responses for select to authenticated
  using (
    exists (
      select 1
      from public.commitment_due_date_proposals proposal
      where proposal.id = proposal_id
        and private.is_commitment_participant(proposal.commitment_id, false)
    )
  );
create policy "Participants read deadline proposal events"
  on public.commitment_due_date_proposal_events for select to authenticated
  using (
    exists (
      select 1
      from public.commitment_due_date_proposals proposal
      where proposal.id = proposal_id
        and private.is_commitment_participant(proposal.commitment_id, false)
    )
  );

revoke all on public.commitment_due_date_proposals,
  public.commitment_due_date_proposal_responses,
  public.commitment_due_date_proposal_events from public, anon, authenticated;
grant select on public.commitment_due_date_proposals,
  public.commitment_due_date_proposal_responses,
  public.commitment_due_date_proposal_events to authenticated;

create or replace function private.normalize_commitment_reminder_minutes(p_minutes integer[])
returns integer[]
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  normalized integer[];
begin
  if p_minutes is null or array_position(p_minutes, null) is not null
    or exists (
      select 1 from unnest(p_minutes) as values_to_check(minute)
      where minute not in (5, 10, 15, 30, 60, 180, 360, 1440)
    ) then
    raise exception using errcode = 'P0001', message = 'invalid_reminder_periods';
  end if;

  select coalesce(array_agg(distinct minute order by minute), '{}'::integer[])
  into normalized
  from unnest(p_minutes) as values_to_sort(minute);
  return normalized;
end;
$$;

revoke all on function private.normalize_commitment_reminder_minutes(integer[]) from public, anon, authenticated;

create or replace function public.set_commitment_notification_preferences(
  p_commitment_id uuid,
  p_push_enabled boolean,
  p_reminder_minutes integer[]
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  caller_id uuid := auth.uid();
  normalized_minutes integer[];
begin
  if caller_id is null or p_push_enabled is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  normalized_minutes := private.normalize_commitment_reminder_minutes(p_reminder_minutes);
  if not p_push_enabled then
    normalized_minutes := '{}'::integer[];
  end if;

  update public.commitment_participants
  set push_enabled = p_push_enabled,
      reminder_minutes = normalized_minutes
  where commitment_id = p_commitment_id
    and user_id = caller_id
    and access_status = 'active';
  if not found then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  update public.push_notification_outbox
  set cancelled_at = clock_timestamp(), locked_until = null
  where commitment_id = p_commitment_id
    and recipient_id = caller_id
    and cancelled_at is null
    and (
      (
        event_type = 'reminder'
        and (not p_push_enabled or reminder_minutes <> all(normalized_minutes))
      )
      or (
        not p_push_enabled
        and event_type <> 'invitation'
        and completed_at is null
        and failed_at is null
      )
    );
end;
$$;

revoke all on function public.set_commitment_notification_preferences(uuid, boolean, integer[]) from public, anon;
grant execute on function public.set_commitment_notification_preferences(uuid, boolean, integer[]) to authenticated;

create or replace function public.create_group_commitment_with_preferences(
  p_space_id uuid,
  p_recipient_ids uuid[],
  p_body text,
  p_due_at timestamptz,
  p_push_enabled boolean,
  p_reminder_minutes integer[]
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  new_commitment_id uuid;
begin
  if p_push_enabled is null then
    raise exception using errcode = 'P0001', message = 'invalid_notification_preferences';
  end if;
  new_commitment_id := public.create_group_commitment(
    p_space_id, p_recipient_ids, p_body, p_due_at
  );
  perform public.set_commitment_notification_preferences(
    new_commitment_id, p_push_enabled, p_reminder_minutes
  );
  return new_commitment_id;
end;
$$;

revoke all on function public.create_group_commitment_with_preferences(uuid, uuid[], text, timestamptz, boolean, integer[]) from public, anon;
grant execute on function public.create_group_commitment_with_preferences(uuid, uuid[], text, timestamptz, boolean, integer[]) to authenticated;

create or replace function public.respond_to_commitment_with_preferences(
  p_commitment_id uuid,
  p_action text,
  p_push_enabled boolean,
  p_reminder_minutes integer[]
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  response_id uuid;
begin
  if p_action <> 'confirm' or p_push_enabled is null then
    raise exception using errcode = 'P0001', message = 'invalid_notification_preferences';
  end if;
  perform public.set_commitment_notification_preferences(
    p_commitment_id, p_push_enabled, p_reminder_minutes
  );
  response_id := public.respond_to_commitment(p_commitment_id, p_action);
  return response_id;
end;
$$;

revoke all on function public.respond_to_commitment_with_preferences(uuid, text, boolean, integer[]) from public, anon;
grant execute on function public.respond_to_commitment_with_preferences(uuid, text, boolean, integer[]) to authenticated;

create or replace function public.respond_to_commitment_invite_with_preferences(
  p_commitment_id uuid,
  p_accept boolean,
  p_push_enabled boolean,
  p_reminder_minutes integer[]
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if p_accept then
    if p_push_enabled is null then
      raise exception using errcode = 'P0001', message = 'invalid_notification_preferences';
    end if;
    perform public.respond_to_commitment_invite(p_commitment_id, true);
    perform public.set_commitment_notification_preferences(
      p_commitment_id, p_push_enabled, p_reminder_minutes
    );
  else
    perform public.respond_to_commitment_invite(p_commitment_id, false);
  end if;
end;
$$;

revoke all on function public.respond_to_commitment_invite_with_preferences(uuid, boolean, boolean, integer[]) from public, anon;
grant execute on function public.respond_to_commitment_invite_with_preferences(uuid, boolean, boolean, integer[]) to authenticated;

create or replace function private.enqueue_commitment_message_push()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.push_notification_outbox (
    recipient_id, commitment_id, source_id, event_type
  )
  select cp.user_id, new.commitment_id, new.id, 'message'
  from public.commitment_participants cp
  where cp.commitment_id = new.commitment_id
    and cp.access_status = 'active'
    and cp.push_enabled
    and cp.user_id <> new.sender_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

create or replace function private.enqueue_commitment_status_push()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.push_notification_outbox (
    recipient_id, commitment_id, source_id, event_type
  )
  select cp.user_id, new.commitment_id, new.id, 'status'
  from public.commitment_participants cp
  where cp.commitment_id = new.commitment_id
    and cp.access_status = 'active'
    and cp.push_enabled
    and cp.user_id <> new.actor_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

create or replace function private.enqueue_commitment_participant_push()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.event_type = 'recipient_invited' then
    insert into public.push_notification_outbox (
      recipient_id, commitment_id, source_id, event_type
    )
    select new.subject_id, new.commitment_id, new.id, 'invitation'
    where exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = new.subject_id
    );
  end if;

  insert into public.push_notification_outbox (
    recipient_id, commitment_id, source_id, event_type
  )
  select cp.user_id, new.commitment_id, new.id, 'participant'
  from public.commitment_participants cp
  where cp.commitment_id = new.commitment_id
    and cp.access_status = 'active'
    and cp.push_enabled
    and cp.user_id <> new.actor_id
    and cp.user_id <> new.subject_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

revoke all on function private.enqueue_commitment_message_push() from public, anon, authenticated;
revoke all on function private.enqueue_commitment_status_push() from public, anon, authenticated;
revoke all on function private.enqueue_commitment_participant_push() from public, anon, authenticated;

create or replace function public.enqueue_due_commitment_reminders()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  inserted_count integer;
begin
  insert into public.push_notification_outbox (
    recipient_id, commitment_id, event_type, reminder_minutes
  )
  select cp.user_id, c.id, 'reminder', reminder.minutes
  from public.commitments c
  join public.commitment_participants cp
    on cp.commitment_id = c.id
    and cp.access_status = 'active'
    and cp.push_enabled
  join public.push_subscriptions subscription on subscription.user_id = cp.user_id
  cross join lateral unnest(cp.reminder_minutes) as reminder(minutes)
  where c.status in ('pending', 'confirmed')
    and c.due_at <= clock_timestamp() + make_interval(mins => reminder.minutes)
    and c.due_at > clock_timestamp() + make_interval(mins => reminder.minutes) - interval '2 minutes'
  on conflict (commitment_id, recipient_id, reminder_minutes)
    where event_type = 'reminder' and cancelled_at is null
    do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

create or replace function public.claim_push_notifications(p_limit integer default 100)
returns table (
  id uuid,
  recipient_id uuid,
  commitment_id uuid,
  event_type text,
  reminder_minutes integer
)
language sql
security definer
set search_path = pg_catalog, public
as $$
  with candidates as (
    select outbox.id
    from public.push_notification_outbox outbox
    where outbox.completed_at is null
      and outbox.failed_at is null
      and outbox.cancelled_at is null
      and (outbox.locked_until is null or outbox.locked_until <= clock_timestamp())
    order by outbox.created_at, outbox.id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 100), 100))
  )
  update public.push_notification_outbox outbox
  set locked_until = clock_timestamp() + interval '5 minutes',
      attempts = outbox.attempts + 1
  from candidates
  where outbox.id = candidates.id
  returning outbox.id, outbox.recipient_id, outbox.commitment_id,
    outbox.event_type, outbox.reminder_minutes;
$$;

drop function if exists public.complete_push_notification(uuid, boolean);

create function public.complete_push_notification(p_id uuid, p_should_retry boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.push_notification_outbox
  set completed_at = case when not p_should_retry then clock_timestamp() else completed_at end,
      failed_at = case when p_should_retry and attempts >= 5 then clock_timestamp() else failed_at end,
      locked_until = null
  where id = p_id and completed_at is null and failed_at is null;
  if not found then
    raise exception using errcode = 'P0001', message = 'push_notification_not_found';
  end if;
end;
$$;

revoke all on function public.complete_push_notification(uuid, boolean) from public, anon, authenticated;
grant execute on function public.complete_push_notification(uuid, boolean) to service_role;

create or replace function public.propose_commitment_due_date(
  p_commitment_id uuid,
  p_proposed_due_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  current_commitment public.commitments%rowtype;
  proposal_id uuid;
begin
  if caller_id is null or p_proposed_due_at is null
    or p_proposed_due_at <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'invalid_due_date';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = p_commitment_id
    and private.is_commitment_participant(c.id, false)
  for update;
  if not found or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;
  if current_commitment.due_at is not distinct from p_proposed_due_at then
    raise exception using errcode = 'P0001', message = 'deadline_unchanged';
  end if;
  if not exists (
    select 1
    from public.commitment_participants participant
    where participant.commitment_id = p_commitment_id
      and participant.access_status = 'active'
      and participant.user_id is not null
      and participant.user_id <> caller_id
  ) then
    raise exception using errcode = 'P0001', message = 'no_other_active_participants';
  end if;

  insert into public.commitment_due_date_proposals (
    commitment_id, proposed_by, current_due_at, proposed_due_at
  )
  values (
    p_commitment_id, caller_id, current_commitment.due_at, p_proposed_due_at
  )
  returning id into proposal_id;

  insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
  values (proposal_id, caller_id, 'proposed');
  return proposal_id;
end;
$$;

create or replace function public.respond_to_commitment_due_date_proposal(
  p_proposal_id uuid,
  p_accept boolean
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  target_commitment_id uuid;
  current_commitment public.commitments%rowtype;
  current_proposal public.commitment_due_date_proposals%rowtype;
begin
  if caller_id is null or p_accept is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select proposal.commitment_id into target_commitment_id
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'proposal_not_found';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = target_commitment_id
    and private.is_commitment_participant(c.id, false)
  for update;
  if not found or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select proposal.* into current_proposal
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id
    and proposal.commitment_id = target_commitment_id
  for update;
  if not found or current_proposal.status <> 'pending'
    or current_proposal.proposed_by = caller_id then
    raise exception using errcode = 'P0001', message = 'proposal_not_available';
  end if;
  if exists (
    select 1 from public.commitment_due_date_proposal_responses response
    where response.proposal_id = p_proposal_id
      and response.user_id = caller_id
  ) then
    raise exception using errcode = 'P0001', message = 'proposal_already_answered';
  end if;

  insert into public.commitment_due_date_proposal_responses (proposal_id, user_id, decision)
  values (p_proposal_id, caller_id, case when p_accept then 'accepted' else 'rejected' end);

  if not p_accept then
    update public.commitment_due_date_proposals
    set status = 'rejected', resolved_at = clock_timestamp()
    where id = p_proposal_id;
    insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
    values (p_proposal_id, caller_id, 'rejected');
    return 'rejected';
  end if;

  if not exists (
    select 1
    from public.commitment_participants participant
    where participant.commitment_id = target_commitment_id
      and participant.access_status = 'active'
      and participant.user_id is not null
      and participant.user_id <> current_proposal.proposed_by
      and not exists (
        select 1
        from public.commitment_due_date_proposal_responses response
        where response.proposal_id = p_proposal_id
          and response.user_id = participant.user_id
          and response.decision = 'accepted'
      )
  ) then
    update public.commitments
    set due_at = current_proposal.proposed_due_at,
        last_action_by = caller_id,
        last_action_at = clock_timestamp(),
        updated_at = clock_timestamp()
    where id = target_commitment_id;

    update public.commitment_due_date_proposals
    set status = 'accepted', resolved_at = clock_timestamp()
    where id = p_proposal_id;

    update public.push_notification_outbox
    set cancelled_at = clock_timestamp(), locked_until = null
    where commitment_id = target_commitment_id
      and event_type = 'reminder'
      and cancelled_at is null;

    insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
    values (p_proposal_id, caller_id, 'accepted');
    return 'accepted';
  end if;

  insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
  values (p_proposal_id, caller_id, 'approved');
  return 'pending';
end;
$$;

create or replace function public.update_commitment_due_date_proposal(
  p_proposal_id uuid,
  p_proposed_due_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  target_commitment_id uuid;
  current_commitment public.commitments%rowtype;
  current_proposal public.commitment_due_date_proposals%rowtype;
begin
  if caller_id is null or p_proposed_due_at is null
    or p_proposed_due_at <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'invalid_due_date';
  end if;

  select proposal.commitment_id into target_commitment_id
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'proposal_not_found';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = target_commitment_id
    and private.is_commitment_participant(c.id, false)
  for update;
  if not found or current_commitment.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select proposal.* into current_proposal
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id
    and proposal.commitment_id = target_commitment_id
  for update;
  if not found or current_proposal.status <> 'pending'
    or (
      current_proposal.proposed_by is distinct from caller_id
      and current_commitment.creator_id is distinct from caller_id
    ) then
    raise exception using errcode = 'P0001', message = 'proposal_not_available';
  end if;
  if current_commitment.due_at is not distinct from p_proposed_due_at
    or current_proposal.proposed_due_at is not distinct from p_proposed_due_at then
    raise exception using errcode = 'P0001', message = 'deadline_unchanged';
  end if;

  delete from public.commitment_due_date_proposal_responses
  where proposal_id = p_proposal_id;
  update public.commitment_due_date_proposals
  set current_due_at = current_commitment.due_at,
      proposed_due_at = p_proposed_due_at,
      updated_at = clock_timestamp()
  where id = p_proposal_id;
  insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
  values (p_proposal_id, caller_id, 'edited');
end;
$$;

create or replace function public.cancel_commitment_due_date_proposal(p_proposal_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  caller_id uuid := auth.uid();
  target_commitment_id uuid;
  current_commitment public.commitments%rowtype;
  current_proposal public.commitment_due_date_proposals%rowtype;
begin
  if caller_id is null then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select proposal.commitment_id into target_commitment_id
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'proposal_not_found';
  end if;

  select c.* into current_commitment
  from public.commitments c
  where c.id = target_commitment_id
    and private.is_commitment_participant(c.id, false)
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  select proposal.* into current_proposal
  from public.commitment_due_date_proposals proposal
  where proposal.id = p_proposal_id
    and proposal.commitment_id = target_commitment_id
  for update;
  if not found or current_proposal.status <> 'pending'
    or (
      current_proposal.proposed_by is distinct from caller_id
      and current_commitment.creator_id is distinct from caller_id
    ) then
    raise exception using errcode = 'P0001', message = 'proposal_not_available';
  end if;

  update public.commitment_due_date_proposals
  set status = 'cancelled', resolved_at = clock_timestamp()
  where id = p_proposal_id;
  insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
  values (p_proposal_id, caller_id, 'cancelled');
end;
$$;

revoke all on function public.propose_commitment_due_date(uuid, timestamptz) from public, anon;
revoke all on function public.update_commitment_due_date_proposal(uuid, timestamptz) from public, anon;
revoke all on function public.respond_to_commitment_due_date_proposal(uuid, boolean) from public, anon;
revoke all on function public.cancel_commitment_due_date_proposal(uuid) from public, anon;
grant execute on function public.propose_commitment_due_date(uuid, timestamptz) to authenticated;
grant execute on function public.update_commitment_due_date_proposal(uuid, timestamptz) to authenticated;
grant execute on function public.respond_to_commitment_due_date_proposal(uuid, boolean) to authenticated;
grant execute on function public.cancel_commitment_due_date_proposal(uuid) to authenticated;

create or replace function private.enqueue_deadline_proposal_push()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_commitment_id uuid;
begin
  select proposal.commitment_id into target_commitment_id
  from public.commitment_due_date_proposals proposal
  where proposal.id = new.proposal_id;

  insert into public.push_notification_outbox (
    recipient_id, commitment_id, source_id, event_type
  )
  select participant.user_id, target_commitment_id, new.id, 'participant'
  from public.commitment_participants participant
  where participant.commitment_id = target_commitment_id
    and participant.access_status = 'active'
    and participant.push_enabled
    and participant.user_id <> new.actor_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = participant.user_id
    );
  return new;
end;
$$;

revoke all on function private.enqueue_deadline_proposal_push() from public, anon, authenticated;
create trigger enqueue_deadline_proposal_push
  after insert on public.commitment_due_date_proposal_events
  for each row execute function private.enqueue_deadline_proposal_push();

create or replace function private.cancel_deadline_proposals_on_commitment_close()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  affected_proposal record;
begin
  for affected_proposal in
    update public.commitment_due_date_proposals
    set status = 'cancelled', resolved_at = clock_timestamp()
    where commitment_id = new.id
      and status = 'pending'
    returning id
  loop
    insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
    values (affected_proposal.id, new.last_action_by, 'cancelled');
  end loop;
  return new;
end;
$$;

revoke all on function private.cancel_deadline_proposals_on_commitment_close() from public, anon, authenticated;
create trigger cancel_deadline_proposals_on_commitment_close
  after update of status on public.commitments
  for each row
  when (
    old.status not in ('cancelled', 'completed')
    and new.status in ('cancelled', 'completed')
  )
  execute function private.cancel_deadline_proposals_on_commitment_close();

create or replace function private.cancel_deadline_proposals_for_deleted_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  affected_proposal record;
  active_recipients integer;
begin
  for affected_proposal in
    select proposal.id, proposal.commitment_id, commitment.creator_id
    from public.commitment_due_date_proposals proposal
    join public.commitments commitment on commitment.id = proposal.commitment_id
    where proposal.status = 'pending'
      and (
        proposal.proposed_by = old.id
        or exists (
          select 1
          from public.commitment_participants participant
          where participant.commitment_id = proposal.commitment_id
            and participant.user_id = old.id
            and participant.access_status = 'active'
        )
      )
    for update of proposal
  loop
    select count(*) into active_recipients
    from public.commitment_participants participant
    where participant.commitment_id = affected_proposal.commitment_id
      and participant.role = 'recipient'
      and participant.access_status = 'active'
      and participant.user_id is not null
      and participant.user_id <> old.id;

    if affected_proposal.creator_id = old.id or active_recipients = 0 then
      update public.commitment_due_date_proposals
      set status = 'cancelled', resolved_at = clock_timestamp()
      where id = affected_proposal.id;
      insert into public.commitment_due_date_proposal_events (proposal_id, actor_id, event_type)
      values (affected_proposal.id, old.id, 'cancelled');
    end if;

    if active_recipients = 0 or affected_proposal.creator_id = old.id then
      delete from public.commitment_due_date_proposal_responses
      where proposal_id = affected_proposal.id;
    end if;
  end loop;

  return old;
end;
$$;

revoke all on function private.cancel_deadline_proposals_for_deleted_account() from public, anon, authenticated;
create trigger cancel_deadline_proposals_for_deleted_account
  before delete on auth.users
  for each row execute function private.cancel_deadline_proposals_for_deleted_account();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'commitment_due_date_proposals'
  ) then
    alter publication supabase_realtime add table public.commitment_due_date_proposals;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'commitment_due_date_proposal_responses'
  ) then
    alter publication supabase_realtime add table public.commitment_due_date_proposal_responses;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'commitment_due_date_proposal_events'
  ) then
    alter publication supabase_realtime add table public.commitment_due_date_proposal_events;
  end if;
end;
$$;
