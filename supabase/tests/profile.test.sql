begin;

create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('50000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'profile-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('50000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'profile-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('50000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'profile-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now());

insert into public.contacts (user_low, user_high, requested_by, status, responded_at)
values (
  '50000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000002',
  '50000000-0000-4000-8000-000000000001',
  'accepted',
  now()
);
update public.profile_details
set description = 'Descrição visível aos contatos aceitos'
where user_id = '50000000-0000-4000-8000-000000000002';

set local role authenticated;
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000001', true);
select lives_ok(
  $$ select public.save_my_profile('  Novo Nome  ', '  Minha descrição  ') $$,
  'users can update their own name and description'
);
select is(
  (select display_name from public.profiles where user_id = auth.uid()),
  'Novo Nome',
  'profile names are trimmed and saved'
);
select is(
  (select description from public.profile_details where user_id = auth.uid()),
  'Minha descrição',
  'profile descriptions are trimmed and saved'
);
select is(
  (select description from public.profile_details
   where user_id = '50000000-0000-4000-8000-000000000002'),
  'Descrição visível aos contatos aceitos',
  'accepted contacts can read profile descriptions'
);
select is(
  (select count(*) from public.profile_details
   where user_id = '50000000-0000-4000-8000-000000000003'),
  0::bigint,
  'non-contacts cannot read profile descriptions'
);
select throws_ok(
  $$ update public.profile_details
     set description = 'alteração não autorizada'
     where user_id = '50000000-0000-4000-8000-000000000002' $$,
  '42501', null, 'profile details cannot be written directly'
);
select throws_ok(
  $$ select public.save_my_profile(' ', 'descrição') $$,
  'P0001', 'invalid_profile_name', 'blank profile names are rejected'
);

select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000002', true);
select lives_ok(
  $$ select public.touch_my_presence() $$,
  'a signed-in user can refresh their own presence'
);
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000001', true);
select is(
  (select is_online from public.get_contact_presence(
    array['50000000-0000-4000-8000-000000000002'::uuid]
  )),
  true,
  'accepted contacts can see an online status without its timestamp'
);
reset role;
update public.user_presence
set last_seen_at = clock_timestamp() - interval '91 seconds'
where user_id = '50000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000001', true);
select is(
  (select is_online from public.get_contact_presence(
    array['50000000-0000-4000-8000-000000000002'::uuid]
  )),
  false,
  'presence is offline after its heartbeat expires'
);
select set_config('request.jwt.claim.sub', '50000000-0000-4000-8000-000000000003', true);
select is(
  (select count(*) from public.get_contact_presence(
    array['50000000-0000-4000-8000-000000000002'::uuid]
  )),
  0::bigint,
  'non-contacts cannot see another user presence'
);
select throws_ok(
  $$ select * from public.user_presence $$,
  '42501', null, 'authenticated users cannot read raw presence timestamps'
);
reset role;
set local role anon;
select throws_ok(
  $$ select * from public.profile_details $$,
  '42501', null, 'anonymous users cannot read profile details'
);
select throws_ok(
  $$ select * from public.user_presence $$,
  '42501', null, 'anonymous users cannot read presence'
);

select * from finish();
rollback;
