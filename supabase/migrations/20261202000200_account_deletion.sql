alter table public.spaces
  alter column created_by drop not null,
  drop constraint spaces_created_by_fkey,
  add constraint spaces_created_by_fkey
    foreign key (created_by) references auth.users (id) on delete set null;

alter table public.commitments
  alter column creator_id drop not null,
  alter column recipient_id drop not null,
  alter column last_action_by drop not null,
  drop constraint commitments_creator_id_fkey,
  drop constraint commitments_recipient_id_fkey,
  drop constraint commitments_last_action_by_fkey,
  add constraint commitments_creator_id_fkey
    foreign key (creator_id) references auth.users (id) on delete set null,
  add constraint commitments_recipient_id_fkey
    foreign key (recipient_id) references auth.users (id) on delete set null,
  add constraint commitments_last_action_by_fkey
    foreign key (last_action_by) references auth.users (id) on delete set null;

alter table public.space_invites
  drop constraint space_invites_used_by_fkey,
  drop constraint space_invites_check,
  add constraint space_invites_used_by_fkey
    foreign key (used_by) references auth.users (id) on delete set null,
  add constraint space_invites_check
    check (used_by is null or used_at is not null);

alter table public.contact_invites
  drop constraint contact_invites_used_by_fkey,
  drop constraint contact_invites_check,
  add constraint contact_invites_used_by_fkey
    foreign key (used_by) references auth.users (id) on delete set null,
  add constraint contact_invites_check
    check (used_by is null or used_at is not null);

alter table public.commitment_participants
  add column id uuid;

update public.commitment_participants
set id = extensions.gen_random_uuid()
where id is null;

alter table public.commitment_participants
  drop constraint commitment_participants_pkey,
  alter column id set default extensions.gen_random_uuid(),
  alter column id set not null,
  alter column user_id drop not null,
  alter column added_by drop not null,
  drop constraint commitment_participants_user_id_fkey,
  drop constraint commitment_participants_added_by_fkey,
  add constraint commitment_participants_pkey primary key (id),
  add constraint commitment_participants_commitment_id_user_id_key unique (commitment_id, user_id),
  add constraint commitment_participants_user_id_fkey
    foreign key (user_id) references auth.users (id) on delete set null,
  add constraint commitment_participants_added_by_fkey
    foreign key (added_by) references auth.users (id) on delete set null;

alter table public.commitment_messages
  alter column sender_id drop not null,
  drop constraint commitment_messages_sender_id_fkey,
  add constraint commitment_messages_sender_id_fkey
    foreign key (sender_id) references auth.users (id) on delete set null;

alter table public.commitment_status_events
  alter column actor_id drop not null,
  drop constraint commitment_status_events_actor_id_fkey,
  add constraint commitment_status_events_actor_id_fkey
    foreign key (actor_id) references auth.users (id) on delete set null;

alter table public.commitment_participant_events
  alter column actor_id drop not null,
  alter column subject_id drop not null,
  drop constraint commitment_participant_events_actor_id_fkey,
  drop constraint commitment_participant_events_subject_id_fkey,
  drop constraint commitment_participant_events_event_type_check,
  add constraint commitment_participant_events_actor_id_fkey
    foreign key (actor_id) references auth.users (id) on delete set null,
  add constraint commitment_participant_events_subject_id_fkey
    foreign key (subject_id) references auth.users (id) on delete set null,
  add constraint commitment_participant_events_event_type_check
    check (event_type in (
      'recipient_invited', 'participant_joined', 'invite_declined',
      'response_confirmed', 'response_declined', 'account_deleted'
    ));

create or replace function private.prepare_account_deletion()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  affected_commitment record;
  next_status text;
begin
  update public.space_invites si
  set revoked_at = clock_timestamp()
  from public.spaces s
  where si.space_id = s.id
    and s.created_by = old.id
    and si.used_at is null
    and si.revoked_at is null;

  for affected_commitment in
    select
      c.id,
      c.creator_id,
      c.status,
      count(*) filter (where cp.access_status in ('active', 'invited')) as active_participant_count
    from public.commitments c
    left join public.commitment_participants cp on cp.commitment_id = c.id
    where cp.user_id = old.id or c.creator_id = old.id
    group by c.id, c.creator_id, c.status
  loop
    if affected_commitment.creator_id = old.id then
      if affected_commitment.status not in ('cancelled', 'completed') then
        update public.commitments
        set status = 'cancelled',
            last_action_by = old.id,
            last_action_at = clock_timestamp(),
            updated_at = clock_timestamp()
        where id = affected_commitment.id;
      end if;
    else
      insert into public.commitment_participant_events (
        commitment_id, actor_id, subject_id, event_type
      )
      values (
        affected_commitment.id, old.id, old.id, 'account_deleted'
      );

      update public.commitments
      set last_action_by = old.id,
          last_action_at = clock_timestamp(),
          updated_at = clock_timestamp()
      where id = affected_commitment.id;

      if affected_commitment.active_participant_count > 2
        and affected_commitment.status not in ('cancelled', 'completed') then
        update public.commitment_participants
        set access_status = 'declined',
            response_status = 'pending',
            joined_at = null
        where commitment_id = affected_commitment.id
          and user_id = old.id
          and role = 'recipient';

        select case
          when exists (
            select 1 from public.commitment_participants
            where commitment_id = affected_commitment.id
              and role = 'recipient'
              and access_status in ('active', 'invited')
              and (access_status = 'invited' or response_status = 'pending')
          ) then 'pending'
          when exists (
            select 1 from public.commitment_participants
            where commitment_id = affected_commitment.id
              and role = 'recipient'
              and access_status in ('active', 'invited')
              and response_status = 'declined'
          ) then 'declined'
          else 'confirmed'
        end into next_status;

        update public.commitments
        set status = next_status,
            last_action_by = null,
            last_action_at = clock_timestamp(),
            updated_at = clock_timestamp()
        where id = affected_commitment.id
          and status is distinct from next_status;
      end if;
    end if;
  end loop;

  return old;
end;
$$;

revoke all on function private.prepare_account_deletion() from public, anon, authenticated;

create trigger prepare_account_deletion
  before delete on auth.users
  for each row execute function private.prepare_account_deletion();
