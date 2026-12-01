begin;

create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('40000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'delete-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('40000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'delete-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('40000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'delete-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now()),
  ('40000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'delete-d@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa D"}', now(), now());

insert into public.spaces (id, name, created_by)
values ('40000000-0000-4000-8000-000000000010', 'Espaço de teste', '40000000-0000-4000-8000-000000000001');

insert into public.commitments (
  id, space_id, creator_id, recipient_id, body, status, last_action_by
) values
  ('40000000-0000-4000-8000-000000000100', '40000000-0000-4000-8000-000000000010', '40000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'Criado por quem excluiu a conta', 'pending', '40000000-0000-4000-8000-000000000001'),
  ('40000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000010', '40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000003', 'Combinado individual', 'pending', '40000000-0000-4000-8000-000000000002'),
  ('40000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000010', '40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000003', 'Combinado em grupo', 'pending', '40000000-0000-4000-8000-000000000002');

insert into public.commitment_participants (
  commitment_id, user_id, role, access_status, response_status, added_by, joined_at
) values
  ('40000000-0000-4000-8000-000000000100', '40000000-0000-4000-8000-000000000001', 'creator', 'active', 'confirmed', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000100', '40000000-0000-4000-8000-000000000002', 'recipient', 'active', 'pending', '40000000-0000-4000-8000-000000000001', now()),
  ('40000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000002', 'creator', 'active', 'confirmed', '40000000-0000-4000-8000-000000000002', now()),
  ('40000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000003', 'recipient', 'active', 'pending', '40000000-0000-4000-8000-000000000002', now()),
  ('40000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000002', 'creator', 'active', 'confirmed', '40000000-0000-4000-8000-000000000002', now()),
  ('40000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000003', 'recipient', 'active', 'pending', '40000000-0000-4000-8000-000000000002', now()),
  ('40000000-0000-4000-8000-000000000102', '40000000-0000-4000-8000-000000000004', 'recipient', 'active', 'confirmed', '40000000-0000-4000-8000-000000000002', now());

insert into public.commitment_messages (commitment_id, sender_id, body)
values
  ('40000000-0000-4000-8000-000000000100', '40000000-0000-4000-8000-000000000001', 'Mensagem preservada'),
  ('40000000-0000-4000-8000-000000000100', '40000000-0000-4000-8000-000000000002', 'Resposta preservada');

insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values
  ('40000000-0000-4000-8000-000000000002', 'https://push.example.invalid/account-delete-b', 'public-key-b', 'auth-key-b'),
  ('40000000-0000-4000-8000-000000000004', 'https://push.example.invalid/account-delete-d', 'public-key-d', 'auth-key-d');

delete from auth.users where id = '40000000-0000-4000-8000-000000000001';

select is(
  (select count(*) from auth.users where id = '40000000-0000-4000-8000-000000000001'),
  0::bigint,
  'deleted creator account is removed from Auth'
);
select is(
  (select count(*) from public.profiles where user_id = '40000000-0000-4000-8000-000000000001'),
  0::bigint,
  'deleted creator profile is removed'
);
select is(
  (select status from public.commitments where id = '40000000-0000-4000-8000-000000000100'),
  'cancelled',
  'active commitments created by the deleted account are cancelled'
);
select is(
  (select creator_id from public.commitments where id = '40000000-0000-4000-8000-000000000100'),
  null::uuid,
  'deleted creator is anonymized on the shared commitment'
);
select is(
  (select body from public.commitment_messages where commitment_id = '40000000-0000-4000-8000-000000000100' and sender_id is null),
  'Mensagem preservada',
  'deleted creator message remains in history under the deleted-account label'
);
select is(
  (select actor_id from public.commitment_status_events where commitment_id = '40000000-0000-4000-8000-000000000100' and to_status = 'cancelled'),
  null::uuid,
  'cancellation event is retained without identifying the deleted account'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = '40000000-0000-4000-8000-000000000100'
     and event_type = 'status' and recipient_id = '40000000-0000-4000-8000-000000000002'),
  1::bigint,
  'remaining participants receive a push for creator cancellation'
);
select is(
  (select created_by from public.spaces where id = '40000000-0000-4000-8000-000000000010'),
  null::uuid,
  'space ownership no longer identifies the deleted creator'
);

delete from auth.users where id = '40000000-0000-4000-8000-000000000003';

select is(
  (select status from public.commitments where id = '40000000-0000-4000-8000-000000000101'),
  'pending',
  'individual commitment remains available for the creator to cancel'
);
select is(
  (select access_status from public.commitment_participants
   where commitment_id = '40000000-0000-4000-8000-000000000101' and user_id is null),
  'active',
  'individual commitment keeps the removed participant visible in history'
);
select is(
  (select count(*) from public.commitment_participant_events
   where commitment_id = '40000000-0000-4000-8000-000000000101'
     and event_type = 'account_deleted' and actor_id is null and subject_id is null),
  1::bigint,
  'individual commitment records the account deletion event'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = '40000000-0000-4000-8000-000000000101'
     and event_type = 'participant' and recipient_id = '40000000-0000-4000-8000-000000000002'),
  1::bigint,
  'individual creator is notified that the other account was deleted'
);

select is(
  (select status from public.commitments where id = '40000000-0000-4000-8000-000000000102'),
  'confirmed',
  'group status no longer waits for the deleted participant'
);
select is(
  (select access_status from public.commitment_participants
   where commitment_id = '40000000-0000-4000-8000-000000000102' and user_id is null),
  'declined',
  'deleted group participant no longer has an active response requirement'
);
select is(
  (select count(*) from public.commitment_participant_events
   where commitment_id = '40000000-0000-4000-8000-000000000102'
     and event_type = 'account_deleted' and actor_id is null and subject_id is null),
  1::bigint,
  'group history records the participant account deletion'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = '40000000-0000-4000-8000-000000000102'
     and event_type = 'participant'
     and recipient_id in ('40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000004')),
  2::bigint,
  'remaining group participants are notified of the account deletion'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.manage_commitment('40000000-0000-4000-8000-000000000101', 'cancel') $$,
  'creator can cancel the individual commitment after the other account is deleted'
);

reset role;
select * from finish();
rollback;
