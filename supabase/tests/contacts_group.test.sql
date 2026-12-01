begin;

create extension if not exists pgtap with schema extensions;
select plan(33);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('40000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'group-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('40000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'group-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('40000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'group-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now()),
  ('40000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'group-d@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa D"}', now(), now()),
  ('40000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'group-e@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa E"}', now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config('test.space_id', public.ensure_home_space()::text, true);
select ok(current_setting('test.space_id') <> '', 'a user receives a personal space');
select is(
  (select request_status from public.request_contact_by_email('group-b@example.invalid')),
  'pending',
  'a contact request can be sent by exact email'
);
select is(
  (select display_name from public.request_contact_by_email('group-b@example.invalid')),
  'Pessoa B',
  'exact email lookup returns only the account display name'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_contact_request('40000000-0000-4000-8000-000000000001', true) $$,
  'the recipient explicitly accepts a contact request'
);
select is(
  (select status from public.contacts where user_low = '40000000-0000-4000-8000-000000000001'),
  'accepted',
  'accepted contacts are stored as a mutual relationship'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select is(
  (select request_status from public.request_contact_by_email('group-c@example.invalid')),
  'pending',
  'a second contact can be requested'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000003', true);
select lives_ok(
  $$ select public.respond_to_contact_request('40000000-0000-4000-8000-000000000001', true) $$,
  'the second contact accepts explicitly'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select is(
  (select request_status from public.request_contact_by_email('group-d@example.invalid')),
  'pending',
  'a third contact can be requested'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000004', true);
select lives_ok(
  $$ select public.respond_to_contact_request('40000000-0000-4000-8000-000000000001', true) $$,
  'the third contact accepts explicitly'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config('test.contact_invite', public.create_contact_invite(), true);
select is(length(current_setting('test.contact_invite')), 64, 'contact links use a one-time random token');
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000005', true);
select lives_ok(
  $$ select public.accept_contact_invite(current_setting('test.contact_invite')) $$,
  'a contact can accept the shared link'
);
select is(
  (select status from public.contacts
   where user_low = '40000000-0000-4000-8000-000000000001'
     and user_high = '40000000-0000-4000-8000-000000000005'),
  'accepted',
  'accepting a link creates a mutual contact'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config(
  'test.group_commitment',
  public.create_group_commitment(
    current_setting('test.space_id')::uuid,
    array[
      '40000000-0000-4000-8000-000000000002'::uuid,
      '40000000-0000-4000-8000-000000000003'::uuid
    ],
    'Organizar o almoço',
    null
  )::text,
  true
);
select ok(current_setting('test.group_commitment') <> '', 'one commitment can have multiple contacts');
select is(
  (select count(*) from public.commitment_participants where commitment_id = current_setting('test.group_commitment')::uuid),
  3::bigint,
  'the creator and both invitees have separate participant rows'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.group_commitment')::uuid, 'confirm') $$,
  'a recipient can respond independently'
);
select is(
  (select status from public.commitments where id = current_setting('test.group_commitment')::uuid),
  'pending',
  'the group remains pending while another recipient has not responded'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000003', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.group_commitment')::uuid, 'decline') $$,
  'another recipient can decline independently'
);
select is(
  (select response_status from public.commitment_participants
   where commitment_id = current_setting('test.group_commitment')::uuid
     and user_id = '40000000-0000-4000-8000-000000000003'),
  'declined',
  'individual response is preserved'
);
select is(
  (select status from public.commitments where id = current_setting('test.group_commitment')::uuid),
  'declined',
  'the aggregate state reflects a decline once all invited people responded'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config(
  'test.late_commitment',
  public.create_group_commitment(
    current_setting('test.space_id')::uuid,
    array['40000000-0000-4000-8000-000000000002'::uuid],
    'Receber a encomenda',
    null
  )::text,
  true
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.late_commitment')::uuid, 'A portaria fecha às seis.') $$,
  'the existing group conversation has history'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.late_commitment')::uuid, 'confirm') $$,
  'the original recipient confirms before a late invitation'
);
select is(
  (select status from public.commitments where id = current_setting('test.late_commitment')::uuid),
  'confirmed',
  'all original recipients can confirm'
);
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.add_commitment_participants(
    current_setting('test.late_commitment')::uuid,
    array['40000000-0000-4000-8000-000000000004'::uuid]
  ) $$,
  'the creator can invite another accepted contact later'
);
select is(
  (select status from public.commitments where id = current_setting('test.late_commitment')::uuid),
  'pending',
  'a pending late invitation keeps the commitment pending'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000004', true);
select is(
  (select count(*) from public.commitments where id = current_setting('test.late_commitment')::uuid),
  1::bigint,
  'an invited contact can see the agreement invitation'
);
select is(
  (select count(*) from public.commitment_messages where commitment_id = current_setting('test.late_commitment')::uuid),
  0::bigint,
  'an invited contact cannot read history before accepting'
);
select lives_ok(
  $$ select public.respond_to_commitment_invite(current_setting('test.late_commitment')::uuid, true) $$,
  'the added contact explicitly accepts before joining'
);
select is(
  (select status from public.commitments where id = current_setting('test.late_commitment')::uuid),
  'pending',
  'the new participant still needs to respond after joining'
);
select is(
  (select count(*) from public.commitment_messages where commitment_id = current_setting('test.late_commitment')::uuid),
  1::bigint,
  'accepting grants access to the prior conversation history'
);
select lives_ok(
  $$ select public.respond_to_commitment(current_setting('test.late_commitment')::uuid, 'decline') $$,
  'a late participant can decline after seeing the history'
);
select is(
  (select status from public.commitments where id = current_setting('test.late_commitment')::uuid),
  'declined',
  'a late participant decline updates the aggregate commitment state'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$ select public.add_commitment_participants(
    current_setting('test.late_commitment')::uuid,
    array['40000000-0000-4000-8000-000000000003'::uuid]
  ) $$,
  'P0001', 'not_authorized', 'only the creator can add participants later'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.contacts $$,
  '42501', null, 'anonymous users cannot read contacts'
);

select * from finish();
rollback;
