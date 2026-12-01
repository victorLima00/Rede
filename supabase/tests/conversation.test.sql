begin;

create extension if not exists pgtap with schema extensions;
select plan(28);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'conversation-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'conversation-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('20000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'conversation-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000001', true);
select set_config('test.space_id', public.create_space('Espaço conversa')::text, true);
select ok(current_setting('test.space_id') <> '', 'member creates a space');
select set_config('test.invite', public.create_space_invite(), true);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000002', true);
select is(
  public.accept_space_invite(current_setting('test.invite')),
  current_setting('test.space_id')::uuid,
  'second member joins the space'
);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000001', true);
select set_config(
  'test.commitment_id',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '20000000-0000-4000-8000-000000000002',
    'Pedido da conversa',
    null
  )::text,
  true
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, '  Posso explicar melhor.  ') $$,
  'a participant can send a trimmed message'
);
select is(
  (select body from public.commitment_messages where commitment_id = current_setting('test.commitment_id')::uuid),
  'Posso explicar melhor.',
  'message is stored trimmed'
);
select set_config(
  'test.message_id',
  (select id::text from public.commitment_messages
   where commitment_id = current_setting('test.commitment_id')::uuid
     and body = 'Posso explicar melhor.'),
  true
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, repeat('x', 500)) $$,
  'message accepts exactly 500 characters'
);
select throws_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, repeat('x', 501)) $$,
  'P0001', 'invalid_message', 'message rejects more than 500 characters'
);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000002', true);
select is(
  (select count(*) from public.commitment_message_receipts
   where message_id = current_setting('test.message_id')::uuid
     and recipient_id = '20000000-0000-4000-8000-000000000002'),
  1::bigint,
  'each other active participant gets a receipt row'
);
select is(
  (select count(*) from public.commitment_message_receipts
   where message_id = current_setting('test.message_id')::uuid
     and recipient_id = '20000000-0000-4000-8000-000000000001'),
  0::bigint,
  'sender does not get a receipt row for their own message'
);
select lives_ok(
  $$ select public.mark_commitment_messages_delivered(current_setting('test.commitment_id')::uuid) $$,
  'recipient can mark conversation messages delivered'
);
select ok(
  (select delivered_at is not null and read_at is null
   from public.commitment_message_receipts
   where message_id = current_setting('test.message_id')::uuid
     and recipient_id = '20000000-0000-4000-8000-000000000002'),
  'delivery receipt does not imply the message was read'
);
select lives_ok(
  $$ select public.mark_commitment_messages_read(current_setting('test.commitment_id')::uuid) $$,
  'recipient can mark conversation messages read'
);
select ok(
  (select delivered_at is not null and read_at is not null
   from public.commitment_message_receipts
   where message_id = current_setting('test.message_id')::uuid
     and recipient_id = '20000000-0000-4000-8000-000000000002'),
  'read receipt also records delivery'
);
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000001', true);
select ok(
  (select read_at is not null
   from public.commitment_message_receipts
   where message_id = current_setting('test.message_id')::uuid
     and recipient_id = '20000000-0000-4000-8000-000000000002'),
  'sender can read the recipient receipt'
);
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000003', true);
select throws_ok(
  $$ select public.mark_commitment_messages_read(current_setting('test.commitment_id')::uuid) $$,
  'P0001', 'not_authorized', 'nonparticipants cannot mark messages read'
);
select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$ update public.commitment_message_receipts
     set read_at = null
     where message_id = current_setting('test.message_id')::uuid $$,
  '42501', null, 'participants cannot forge receipt timestamps'
);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000002', true);
select is(
  (select count(*) from public.commitment_messages where commitment_id = current_setting('test.commitment_id')::uuid),
  2::bigint,
  'the other member can read the thread'
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, 'Entendi, obrigado.') $$,
  'the other participant can reply'
);
select is(
  (select body from public.latest_commitment_messages(array[current_setting('test.commitment_id')::uuid])),
  'Entendi, obrigado.',
  'inbox preview returns the latest message'
);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_id')::uuid, 'confirm') $$,
  'recipient can confirm from the conversation'
);
select is(
  (select to_status from public.commitment_status_events where commitment_id = current_setting('test.commitment_id')::uuid),
  'confirmed',
  'status change is recorded in the thread'
);
select is(
  (select actor_id from public.commitment_status_events where commitment_id = current_setting('test.commitment_id')::uuid),
  '20000000-0000-4000-8000-000000000002'::uuid,
  'status event records the actor'
);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$ update public.commitment_messages set body = 'edited' where commitment_id = current_setting('test.commitment_id')::uuid $$,
  '42501', null, 'participants cannot edit messages directly'
);
select lives_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_id')::uuid, 'cancel') $$,
  'creator can close the conversation'
);
select throws_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, 'Late message') $$,
  'P0001', 'commitment_closed', 'closed conversations reject new messages'
);

select set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000003', true);
select is((select count(*) from public.commitment_messages), 0::bigint, 'third account cannot read messages');
select is((select count(*) from public.commitment_status_events), 0::bigint, 'third account cannot read status events');
select throws_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_id')::uuid, 'Unauthorized') $$,
  'P0001', 'not_authorized', 'third account cannot send into the thread'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.commitment_messages $$,
  '42501', null, 'anonymous users cannot read messages'
);

select * from finish();
rollback;
