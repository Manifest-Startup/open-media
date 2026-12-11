begin;

select plan(10);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('a1000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 'poster@example.test', '', now(), now(), now()),
  ('b2000000-0000-0000-0000-0000000000b2', 'authenticated', 'authenticated', 'other@example.test', '', now(), now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-0000000000a1', true);

insert into public.network_connections (network, handle, profile_url) values ('farcaster', '@poster', 'https://farcaster.xyz/poster');
select is((select count(*)::integer from public.network_connections), 1, 'a person records a network they connected');
select throws_ok($$ insert into public.network_connections (owner_id, network, handle) values ('b2000000-0000-0000-0000-0000000000b2', 'lens', '@x') $$, '42501', null, 'but not for someone else');
select throws_ok($$ insert into public.network_connections (network, handle, profile_url) values ('lens', '@x', 'javascript:alert(1)') $$, '23514', null, 'profile links are https');

insert into public.network_actions (kind, network, payload, idempotency_key) values ('interact', 'farcaster', '{"postId":"p","interaction":"like"}', 'like:1');
select is((select status from public.network_actions), 'pending', 'an action starts pending');
select throws_ok($$ insert into public.network_actions (kind, network, payload, idempotency_key) values ('interact', 'farcaster', '{}', 'like:1') $$, '23505', null, 'a retried request queues it once');
select throws_ok($$ insert into public.network_actions (kind, network, status) values ('interact', 'farcaster', 'done') $$, '42501', null, 'an action cannot be queued as already done');
select throws_ok($$ insert into public.network_actions (kind, network) values ('sign_anything', 'farcaster') $$, '23514', null, 'only known kinds of action');
update public.network_actions set status = 'done', result = '{"done":"like"}';
select is((select status from public.network_actions), 'done', 'the person’s app records the result');

-- Someone else sees nothing of it.
select set_config('request.jwt.claim.sub', 'b2000000-0000-0000-0000-0000000000b2', true);
select is((select count(*)::integer from public.network_connections) + (select count(*)::integer from public.network_actions), 0, 'connections and actions are private');
update public.network_actions set status = 'cancelled';
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-0000000000a1', true);
select is((select status from public.network_actions), 'done', 'and cannot be changed by anyone else');

select * from finish();
rollback;
