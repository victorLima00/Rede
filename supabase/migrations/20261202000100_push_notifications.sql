create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (
    char_length(endpoint) between 1 and 2048 and endpoint ~ '^https://[^[:space:]]+$'
  ),
  p256dh text not null check (char_length(p256dh) between 1 and 200),
  auth text not null check (char_length(auth) between 1 and 100),
  created_at timestamptz not null default clock_timestamp()
);

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
create index commitments_due_push_idx on public.commitments (due_at)
  where due_at is not null and status in ('pending', 'confirmed');
alter table public.push_subscriptions enable row level security;

create policy "Users manage their own push subscriptions"
  on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

create table public.push_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users (id) on delete cascade,
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  source_id uuid,
  event_type text not null check (event_type in ('message', 'status', 'participant', 'invitation', 'reminder')),
  reminder_minutes integer check (reminder_minutes in (15, 60, 1440)),
  created_at timestamptz not null default clock_timestamp(),
  locked_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  completed_at timestamptz,
  failed_at timestamptz,
  check ((event_type = 'reminder') = (reminder_minutes is not null)),
  check ((event_type = 'reminder') or source_id is not null)
);

create index push_notification_outbox_pending_idx
  on public.push_notification_outbox (created_at, locked_until)
  where completed_at is null and failed_at is null;
create unique index push_notification_outbox_reminder_unique_idx
  on public.push_notification_outbox (commitment_id, recipient_id, reminder_minutes)
  where event_type = 'reminder';
create unique index push_notification_outbox_source_unique_idx
  on public.push_notification_outbox (recipient_id, event_type, source_id)
  where source_id is not null;

alter table public.push_notification_outbox enable row level security;
revoke all on public.push_notification_outbox from public, anon, authenticated;
grant all on public.push_notification_outbox to service_role;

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
    and cp.user_id <> new.sender_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

revoke all on function private.enqueue_commitment_message_push() from public, anon, authenticated;

create trigger enqueue_commitment_message_push
  after insert on public.commitment_messages
  for each row execute function private.enqueue_commitment_message_push();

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
    and cp.user_id <> new.actor_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

revoke all on function private.enqueue_commitment_status_push() from public, anon, authenticated;

create trigger enqueue_commitment_status_push
  after insert on public.commitment_status_events
  for each row execute function private.enqueue_commitment_status_push();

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
    and cp.user_id <> new.actor_id
    and cp.user_id <> new.subject_id
    and exists (
      select 1 from public.push_subscriptions subscription
      where subscription.user_id = cp.user_id
    );
  return new;
end;
$$;

revoke all on function private.enqueue_commitment_participant_push() from public, anon, authenticated;

create trigger enqueue_commitment_participant_push
  after insert on public.commitment_participant_events
  for each row execute function private.enqueue_commitment_participant_push();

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
    on cp.commitment_id = c.id and cp.access_status = 'active'
  join public.push_subscriptions subscription on subscription.user_id = cp.user_id
  cross join (values (1440), (60), (15)) as reminder(minutes)
  where c.status in ('pending', 'confirmed')
    and c.due_at <= clock_timestamp() + make_interval(mins => reminder.minutes)
    and c.due_at > clock_timestamp() + make_interval(mins => reminder.minutes) - interval '2 minutes'
  on conflict (commitment_id, recipient_id, reminder_minutes)
    where event_type = 'reminder'
    do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.enqueue_due_commitment_reminders() from public, anon, authenticated;
grant execute on function public.enqueue_due_commitment_reminders() to service_role;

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

revoke all on function public.claim_push_notifications(integer) from public, anon, authenticated;
grant execute on function public.claim_push_notifications(integer) to service_role;

create or replace function public.complete_push_notification(p_id uuid, p_should_retry boolean)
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
