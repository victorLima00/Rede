begin;

create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('30000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'search-a@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa A"}', now(), now()),
  ('30000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'search-b@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa B"}', now(), now()),
  ('30000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'search-c@example.invalid', 'test-only', now(), '{"provider":"email","providers":["email"]}', '{"display_name":"Pessoa C"}', now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select set_config('test.space_id', public.create_space('Espaço busca')::text, true);
select ok(current_setting('test.space_id') <> '', 'member creates a space');
select set_config('test.invite', public.create_space_invite(), true);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000002', true);
select is(
  public.accept_space_invite(current_setting('test.invite')),
  current_setting('test.space_id')::uuid,
  'second member joins the space'
);
select set_config(
  'test.commitment_a',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '30000000-0000-4000-8000-000000000001',
    'Levar a encomenda ao portão',
    null
  )::text,
  true
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_a')::uuid, 'A frase exclusiva está aqui.') $$,
  'member can add searchable conversation content'
);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select set_config(
  'test.commitment_b',
  public.create_commitment(
    current_setting('test.space_id')::uuid,
    '30000000-0000-4000-8000-000000000002',
    'Preparar o jantar',
    null
  )::text,
  true
);
select lives_ok(
  $$ select public.send_commitment_message(current_setting('test.commitment_b')::uuid, 'Vamos preparar a receita.') $$,
  'the second conversation also has searchable messages'
);

reset role;
update public.commitments
set created_at = date_trunc('day', now()) - interval '1 day'
where id = current_setting('test.commitment_a')::uuid;

set local role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000001', true);
select is(
  (select count(*) from public.search_commitments('encomenda', null, null, null)),
  1::bigint,
  'content search finds matching commitment text'
);
select is(
  (select matched_message_body from public.search_commitments('frase exclusiva', null, null, null)),
  'A frase exclusiva está aqui.',
  'content search returns the matching conversation message'
);
select is(
  (select count(*) from public.search_commitments(null, '30000000-0000-4000-8000-000000000002', null, null)),
  2::bigint,
  'participant filter returns commitments involving that person'
);
select is(
  (select count(*) from public.search_commitments(
    null,
    null,
    date_trunc('day', now()),
    date_trunc('day', now()) + interval '1 day'
  )),
  1::bigint,
  'creation date range filters commitments'
);
select is(
  (select id from public.search_commitments(
    null,
    null,
    date_trunc('day', now()),
    date_trunc('day', now()) + interval '1 day'
  )),
  current_setting('test.commitment_b')::uuid,
  'date search returns the matching commitment'
);

select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000003', true);
select is(
  (select count(*) from public.search_commitments('frase exclusiva', null, null, null)),
  0::bigint,
  'search does not reveal another space'
);

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.search_commitments(null, null, null, null) $$,
  '42501', null, 'anonymous users cannot search commitments'
);

select * from finish();
rollback;
