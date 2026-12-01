begin;

create extension if not exists pgtap with schema extensions;
select plan(35);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'one@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'two@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'three@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('test.space_id', public.create_space('Espaço de teste')::text, true);
select ok(current_setting('test.space_id') <> '', 'authenticated user creates a space');
select is((select count(*) from public.spaces), 1::bigint, 'creator can read their space');
select set_config('test.invite_used', public.create_space_invite(), true);
select is(length(current_setting('test.invite_used')), 64, 'invite token has 256 bits encoded as hex');
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000002', ' pedido ', null) $$,
  'P0001', 'not_authorized', 'cannot create commitments before a second member joins'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select is(
  public.accept_space_invite(current_setting('test.invite_used')),
  current_setting('test.space_id')::uuid,
  'second account explicitly accepts the invite'
);
select is((select count(*) from public.space_members), 2::bigint, 'space has exactly two members');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config(
  'test.commitment_id',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '10000000-0000-4000-8000-000000000002',
    'Pedido de teste',
    null
  )::text,
  true
);
select is(
  (select status from public.commitments where id = current_setting('test.commitment_id')::uuid),
  'pending',
  'new commitment starts pending'
);
select throws_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_id')::uuid, 'confirm') $$,
  'P0001', 'not_authorized', 'creator cannot confirm their own request'
);
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000001', 'Self request', null) $$,
  'P0001', 'not_authorized', 'member cannot create a request for themselves'
);
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000002', repeat('a', 201), null) $$,
  'P0001', 'invalid_text', 'database rejects text longer than 200 characters'
);
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000002', chr(9), null) $$,
  'P0001', 'invalid_text', 'database rejects whitespace-only text'
);
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000002', 'Past date', now() - interval '1 minute') $$,
  'P0001', 'due_date_must_be_future', 'database rejects a due date in the past'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_id')::uuid, 'confirm') $$,
  'recipient can explicitly confirm'
);
select is(
  (select status from public.commitments where id = current_setting('test.commitment_id')::uuid),
  'confirmed',
  'confirmation is stored by the server'
);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_id')::uuid, 'decline') $$,
  'recipient can change confirmed to declined'
);
select is(
  (select status from public.commitments where id = current_setting('test.commitment_id')::uuid),
  'declined',
  'decline replaces the previous confirmation'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select throws_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_id')::uuid, 'complete') $$,
  'P0001', 'invalid_transition', 'creator cannot complete a declined commitment'
);
select lives_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_id')::uuid, 'cancel') $$,
  'creator can cancel a declined commitment'
);
select throws_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_id')::uuid, 'cancel') $$,
  'P0001', 'invalid_transition', 'terminal commitment cannot be changed'
);

select set_config(
  'test.commitment_completed',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '10000000-0000-4000-8000-000000000002',
    'Pedido para concluir',
    null
  )::text,
  true
);
select set_config(
  'test.commitment_pending',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '10000000-0000-4000-8000-000000000002',
    'Pedido para cancelar',
    null
  )::text,
  true
);
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.commitment_completed')::uuid, 'confirm') $$,
  'recipient confirms the commitment that the creator will complete'
);
select throws_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_completed')::uuid, 'complete') $$,
  'P0001', 'not_authorized', 'recipient cannot complete a commitment'
);
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_completed')::uuid, 'complete') $$,
  'creator can complete a confirmed commitment'
);
select is(
  (select status from public.commitments where id = current_setting('test.commitment_completed')::uuid),
  'completed',
  'completion is stored as a terminal state'
);
select lives_ok(
  $$ select public.manage_commitment(current_setting('test.commitment_pending')::uuid, 'cancel') $$,
  'creator can cancel a pending commitment'
);
select is(
  (select status from public.commitments where id = current_setting('test.commitment_pending')::uuid),
  'cancelled',
  'pending cancellation is stored'
);

reset role;
insert into public.space_invites (space_id, token_hash, expires_at, revoked_at)
values
  (current_setting('test.space_id')::uuid, extensions.digest(convert_to(repeat('a', 64), 'UTF8'), 'sha256'), now() - interval '1 minute', null),
  (current_setting('test.space_id')::uuid, extensions.digest(convert_to(repeat('b', 64), 'UTF8'), 'sha256'), now() + interval '1 hour', now()),
  (current_setting('test.space_id')::uuid, extensions.digest(convert_to(repeat('c', 64), 'UTF8'), 'sha256'), now() + interval '1 hour', null);

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
select is((select count(*) from public.spaces), 0::bigint, 'third account cannot read another space');
select is((select count(*) from public.space_members), 0::bigint, 'third account cannot read members');
select is((select count(*) from public.commitments), 0::bigint, 'third account cannot read commitments');
select throws_ok(
  $$ select public.create_commitment(current_setting('test.space_id')::uuid, '10000000-0000-4000-8000-000000000002', 'Forged request', null) $$,
  'P0001', 'not_authorized', 'third account cannot create a commitment in another space'
);
select throws_ok(
  $$ select public.accept_space_invite(current_setting('test.invite_used')) $$,
  'P0001', 'invite_used', 'used invite cannot be reused'
);
select throws_ok(
  $$ select public.accept_space_invite(repeat('a', 64)) $$,
  'P0001', 'invite_expired', 'expired invite is rejected'
);
select throws_ok(
  $$ select public.accept_space_invite(repeat('b', 64)) $$,
  'P0001', 'invite_revoked', 'revoked invite is rejected'
);
select throws_ok(
  $$ select public.accept_space_invite(repeat('c', 64)) $$,
  'P0001', 'space_full', 'third member cannot enter a full space'
);
select throws_ok(
  $$ update public.commitments set status = 'confirmed' where id = current_setting('test.commitment_id')::uuid $$,
  '42501', null, 'authenticated clients cannot directly update commitment state'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.commitments $$,
  '42501', null, 'anonymous role cannot read commitments'
);

select * from finish();
rollback;
