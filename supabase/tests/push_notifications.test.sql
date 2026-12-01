begin;

create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('30000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'push-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('30000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'push-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('30000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'push-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select set_config('test.space_id', public.create_space('Espaço push')::text, true);
select set_config('test.invite', public.create_space_invite(), true);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select public.accept_space_invite(current_setting('test.invite'));
select lives_ok(
  $$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
     values ('30000000-0000-4000-8000-000000000002', 'https://push.example.invalid/device-b', 'public-key-b', 'auth-key-b') $$,
  'second user can register their own push subscription'
);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
     values ('30000000-0000-4000-8000-000000000001', 'https://push.example.invalid/device-a', 'public-key-a', 'auth-key-a') $$,
  'user can register their own push subscription'
);
select set_config(
  'test.commitment_id',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '30000000-0000-4000-8000-000000000002',
    'Prazo de teste push',
    clock_timestamp() + interval '14 minutes'
  )::text,
  true
);
reset role;
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'invitation' and recipient_id = '30000000-0000-4000-8000-000000000002'),
  1::bigint,
  'new commitment queues an invitation for the recipient'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'invitation' and recipient_id = '30000000-0000-4000-8000-000000000001'),
  0::bigint,
  'creator does not receive a push for their own invitation'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select public.send_commitment_message(
  current_setting('test.commitment_id')::uuid,
  'Mensagem enviada antes da preferência'
);
reset role;
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'message'
     and recipient_id = '30000000-0000-4000-8000-000000000002'),
  0::bigint,
  'messages are not pushed before the recipient opts in for this commitment'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select public.set_commitment_notification_preferences(
  current_setting('test.commitment_id')::uuid, true, array[15]
);
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select public.set_commitment_notification_preferences(
  current_setting('test.commitment_id')::uuid, true, array[15]
);
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, 'Mensagem sem conteúdo no push') $$,
  'sending a message enqueues a push event'
);
reset role;
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'message' and recipient_id = '30000000-0000-4000-8000-000000000002'),
  1::bigint,
  'message push targets the other active participant'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'message' and recipient_id = '30000000-0000-4000-8000-000000000001'),
  0::bigint,
  'message sender does not receive their own push'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_id')::uuid, 'confirm') $$,
  'participant response records a state update'
);
reset role;

select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'status' and recipient_id = '30000000-0000-4000-8000-000000000001'),
  1::bigint,
  'status push targets the other active participant'
);
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid
     and event_type = 'status' and recipient_id = '30000000-0000-4000-8000-000000000002'),
  0::bigint,
  'participant does not receive their own status push'
);

set local role service_role;
select is(public.enqueue_due_commitment_reminders(), 2, 'due reminder is queued for both active participants');
select is(public.enqueue_due_commitment_reminders(), 0, 'reminder enqueue is idempotent');
select is(
  (select count(*) from public.push_notification_outbox
   where commitment_id = current_setting('test.commitment_id')::uuid and event_type = 'reminder'),
  2::bigint,
  'one 15-minute reminder exists per active participant'
);
select is(
  (select count(*) from public.claim_push_notifications(100)),
  6::bigint,
  'worker can claim each queued notification'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select is((select count(*) from public.push_subscriptions), 1::bigint, 'user can read only their own subscription');
select throws_ok(
  $$ select * from public.push_notification_outbox $$,
  '42501', null, 'authenticated users cannot read the notification queue'
);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select is((select count(*) from public.push_subscriptions), 1::bigint, 'other account reads only its own subscription');
select throws_ok(
  $$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
     values ('30000000-0000-4000-8000-000000000001', 'https://push.example.invalid/forged', 'public-key-x', 'auth-key-x') $$,
  '42501', null, 'user cannot register a push subscription for another account'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.push_subscriptions $$,
  '42501', null, 'anonymous users cannot read push subscriptions'
);

select * from finish();
rollback;
