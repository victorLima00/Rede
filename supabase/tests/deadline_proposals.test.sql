begin;

create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('40000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'deadline-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('40000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'deadline-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('40000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'deadline-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now()),
  ('40000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'deadline-d@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa D"}', now(), now());

insert into public.spaces (id, name, created_by)
values ('40000000-0000-4000-8000-000000000010', 'Espaço de teste', '40000000-0000-4000-8000-000000000001');

insert into public.commitments (
  id, space_id, creator_id, recipient_id, body, due_at, status, last_action_by
) values
  (
    '40000000-0000-4000-8000-000000000011',
    '40000000-0000-4000-8000-000000000010',
    '40000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000002',
    'Prazo para o grupo',
    clock_timestamp() + interval '2 days',
    'confirmed',
    '40000000-0000-4000-8000-000000000001'
  ),
  (
    '40000000-0000-4000-8000-000000000012',
    '40000000-0000-4000-8000-000000000010',
    '40000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000004',
    'Prazo para conversa individual',
    clock_timestamp() + interval '2 days',
    'confirmed',
    '40000000-0000-4000-8000-000000000001'
  );

insert into public.commitment_participants (
  commitment_id, user_id, role, access_status, response_status, added_by, joined_at
) values
  ('40000000-0000-4000-8000-000000000011', '40000000-0000-4000-8000-000000000001', 'creator', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000011', '40000000-0000-4000-8000-000000000002', 'recipient', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000011', '40000000-0000-4000-8000-000000000003', 'recipient', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000012', '40000000-0000-4000-8000-000000000001', 'creator', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000012', '40000000-0000-4000-8000-000000000004', 'recipient', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.set_commitment_notification_preferences(
       '40000000-0000-4000-8000-000000000011', true, array[60, 15, 15]
     ) $$,
  'participant can save push preferences and selected reminder periods'
);
select is(
  (select push_enabled from public.commitment_participants
   where commitment_id = '40000000-0000-4000-8000-000000000011'
     and user_id = '40000000-0000-4000-8000-000000000001'),
  true,
  'push is enabled for this participant and commitment'
);
select is(
  (select reminder_minutes from public.commitment_participants
   where commitment_id = '40000000-0000-4000-8000-000000000011'
     and user_id = '40000000-0000-4000-8000-000000000001'),
  array[15, 60],
  'reminder periods are deduplicated and sorted'
);
select throws_ok(
  $$ select public.set_commitment_notification_preferences(
       '40000000-0000-4000-8000-000000000011', true, array[7]
     ) $$,
  'P0001', 'invalid_reminder_periods', 'unsupported reminder periods are rejected'
);

select set_config(
  'test.first_proposal_id',
  public.propose_commitment_due_date(
    '40000000-0000-4000-8000-000000000011',
    clock_timestamp() + interval '4 days'
  )::text,
  true
);
select is(
  (select due_at from public.commitments where id = '40000000-0000-4000-8000-000000000011'),
  (select current_due_at from public.commitment_due_date_proposals
   where id = current_setting('test.first_proposal_id')::uuid),
  'creating a proposal does not change the active deadline'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select is(
  public.respond_to_commitment_due_date_proposal(current_setting('test.first_proposal_id')::uuid, true),
  'pending',
  'one approval leaves a group proposal pending'
);
select is(
  (select due_at from public.commitments where id = '40000000-0000-4000-8000-000000000011'),
  (select current_due_at from public.commitment_due_date_proposals
   where id = current_setting('test.first_proposal_id')::uuid),
  'deadline stays unchanged before every other active participant approves'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.update_commitment_due_date_proposal(
       current_setting('test.first_proposal_id')::uuid,
       clock_timestamp() + interval '5 days'
     ) $$,
  'creator can edit a pending proposal'
);
select is(
  (select count(*) from public.commitment_due_date_proposal_responses
   where proposal_id = current_setting('test.first_proposal_id')::uuid),
  0::bigint,
  'editing a proposal clears all prior approvals'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000003', true);
select is(
  public.respond_to_commitment_due_date_proposal(current_setting('test.first_proposal_id')::uuid, true),
  'pending',
  'remaining participants must reapprove an edited proposal'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select is(
  public.respond_to_commitment_due_date_proposal(current_setting('test.first_proposal_id')::uuid, true),
  'accepted',
  'unanimous approval accepts the edited deadline'
);
select is(
  (select due_at from public.commitments where id = '40000000-0000-4000-8000-000000000011'),
  (select proposed_due_at from public.commitment_due_date_proposals
   where id = current_setting('test.first_proposal_id')::uuid),
  'unanimous approval updates the commitment deadline'
);
select is(
  (select status from public.commitment_due_date_proposals
   where id = current_setting('test.first_proposal_id')::uuid),
  'accepted',
  'accepted proposal is resolved'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select set_config(
  'test.rejected_proposal_id',
  public.propose_commitment_due_date(
    '40000000-0000-4000-8000-000000000011',
    clock_timestamp() + interval '6 days'
  )::text,
  true
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select is(
  public.respond_to_commitment_due_date_proposal(current_setting('test.rejected_proposal_id')::uuid, false),
  'rejected',
  'a participant can reject a proposed deadline'
);
select is(
  (select status from public.commitment_due_date_proposals
   where id = current_setting('test.rejected_proposal_id')::uuid),
  'rejected',
  'rejection closes the proposal'
);
select is(
  (select due_at from public.commitments where id = '40000000-0000-4000-8000-000000000011'),
  (select current_due_at from public.commitment_due_date_proposals
   where id = current_setting('test.rejected_proposal_id')::uuid),
  'rejection leaves the active deadline unchanged'
);

reset role;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values (
  '40000000-0000-4000-8000-000000000001',
  'https://push.example.invalid/deadline-a',
  'public-key-a',
  'auth-key-a'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select set_config(
  'test.group_removal_proposal_id',
  public.propose_commitment_due_date(
    '40000000-0000-4000-8000-000000000011',
    clock_timestamp() + interval '8 days'
  )::text,
  true
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.set_commitment_notification_preferences(
       '40000000-0000-4000-8000-000000000011', false, array[]::integer[]
     ) $$,
  'participant can turn off notifications for one commitment'
);
reset role;
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = '40000000-0000-4000-8000-000000000011'
     and recipient_id = '40000000-0000-4000-8000-000000000001'
     and event_type = 'participant' and cancelled_at is not null),
  1::bigint,
  'turning off push cancels already queued non-invitation notifications'
);
select lives_ok(
  $$ delete from auth.users where id = '40000000-0000-4000-8000-000000000003' $$,
  'removing one participant in a group does not fail or end the proposal'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select is(
  (select status from public.commitment_due_date_proposals
   where id = current_setting('test.group_removal_proposal_id')::uuid),
  'pending',
  'group proposal remains open for the remaining participants'
);
select is(
  public.respond_to_commitment_due_date_proposal(current_setting('test.group_removal_proposal_id')::uuid, true),
  'accepted',
  'remaining active participants can complete approval'
);
select is(
  (select due_at from public.commitments where id = '40000000-0000-4000-8000-000000000011'),
  (select proposed_due_at from public.commitment_due_date_proposals
   where id = current_setting('test.group_removal_proposal_id')::uuid),
  'remaining group participants update the deadline'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select set_config(
  'test.closed_proposal_id',
  public.propose_commitment_due_date(
    '40000000-0000-4000-8000-000000000011',
    clock_timestamp() + interval '9 days'
  )::text,
  true
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.manage_commitment('40000000-0000-4000-8000-000000000011', 'cancel') $$,
  'creator can close a combined commitment with a pending proposal'
);
select is(
  (select status from public.commitment_due_date_proposals
   where id = current_setting('test.closed_proposal_id')::uuid),
  'cancelled',
  'closing the commitment cancels its pending proposal'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000004', true);
select set_config(
  'test.individual_proposal_id',
  public.propose_commitment_due_date(
    '40000000-0000-4000-8000-000000000012',
    clock_timestamp() + interval '5 days'
  )::text,
  true
);
reset role;
select lives_ok(
  $$ delete from auth.users where id = '40000000-0000-4000-8000-000000000004' $$,
  'removing the sole other participant succeeds'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select is(
  (select status from public.commitment_due_date_proposals
   where id = current_setting('test.individual_proposal_id')::uuid),
  'cancelled',
  'proposal is cancelled when only the creator remains'
);

reset role;
select * from finish();
rollback;
