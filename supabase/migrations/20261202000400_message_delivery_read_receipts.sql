create table public.commitment_message_receipts (
  message_id uuid not null references public.commitment_messages (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  delivered_at timestamptz,
  read_at timestamptz,
  primary key (message_id, recipient_id),
  check (read_at is null or delivered_at is not null)
);

create index commitment_message_receipts_recipient_idx
  on public.commitment_message_receipts (recipient_id, message_id);

alter table public.commitment_message_receipts enable row level security;
revoke all on public.commitment_message_receipts from public, anon, authenticated;
grant select on public.commitment_message_receipts to authenticated;

create or replace function private.can_read_commitment_message_receipt(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private, auth
as $$
  select exists (
    select 1
    from public.commitment_messages message
    where message.id = p_message_id
      and private.is_commitment_participant(message.commitment_id, false)
  );
$$;

revoke all on function private.can_read_commitment_message_receipt(uuid) from public, anon;
grant execute on function private.can_read_commitment_message_receipt(uuid) to authenticated;

create policy "Participants read commitment message receipts"
  on public.commitment_message_receipts for select to authenticated
  using (private.can_read_commitment_message_receipt(message_id));

create or replace function private.create_commitment_message_receipts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.commitment_message_receipts (message_id, recipient_id)
  select new.id, participant.user_id
  from public.commitment_participants participant
  where participant.commitment_id = new.commitment_id
    and participant.access_status = 'active'
    and participant.user_id is not null
    and participant.user_id <> new.sender_id
  on conflict (message_id, recipient_id) do nothing;
  return new;
end;
$$;

revoke all on function private.create_commitment_message_receipts() from public, anon, authenticated;

create trigger create_commitment_message_receipts
  after insert on public.commitment_messages
  for each row execute function private.create_commitment_message_receipts();

create or replace function public.mark_commitment_messages_delivered(p_commitment_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  caller_id uuid := auth.uid();
  affected_count integer;
begin
  if caller_id is null or not private.is_commitment_participant(p_commitment_id, false) then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  update public.commitment_message_receipts receipt
  set delivered_at = clock_timestamp()
  from public.commitment_messages message
  where receipt.message_id = message.id
    and message.commitment_id = p_commitment_id
    and message.sender_id is distinct from caller_id
    and receipt.recipient_id = caller_id
    and receipt.delivered_at is null;
  get diagnostics affected_count = row_count;
  return affected_count;
end;
$$;

create or replace function public.mark_commitment_messages_read(p_commitment_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $$
declare
  caller_id uuid := auth.uid();
  affected_count integer;
  marked_at timestamptz := clock_timestamp();
begin
  if caller_id is null or not private.is_commitment_participant(p_commitment_id, false) then
    raise exception using errcode = 'P0001', message = 'not_authorized';
  end if;

  update public.commitment_message_receipts receipt
  set delivered_at = coalesce(receipt.delivered_at, marked_at),
      read_at = marked_at
  from public.commitment_messages message
  where receipt.message_id = message.id
    and message.commitment_id = p_commitment_id
    and message.sender_id is distinct from caller_id
    and receipt.recipient_id = caller_id
    and receipt.read_at is null;
  get diagnostics affected_count = row_count;
  return affected_count;
end;
$$;

revoke all on function public.mark_commitment_messages_delivered(uuid) from public, anon;
revoke all on function public.mark_commitment_messages_read(uuid) from public, anon;
grant execute on function public.mark_commitment_messages_delivered(uuid) to authenticated;
grant execute on function public.mark_commitment_messages_read(uuid) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'commitment_message_receipts'
  ) then
    alter publication supabase_realtime add table public.commitment_message_receipts;
  end if;
end;
$$;
