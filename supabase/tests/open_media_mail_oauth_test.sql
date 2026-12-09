begin;

select plan(7);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('10000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'alice@example.test', '', now(), now(), now()),
  ('20000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'bob@example.test', '', now(), now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);

select lives_ok(
  $$ select public.open_media_save_mail_account('alice@gmail.test', 'gmail', 'gmail.googleapis.com', 443, true, 'alice@gmail.test', 'ciphertext-1') $$,
  'a person can save a Gmail mailbox connected with OAuth'
);
select lives_ok(
  $$ select public.open_media_save_mail_account('alice@outlook.test', 'outlook', 'graph.microsoft.com', 443, true, 'alice@outlook.test', 'ciphertext-1') $$,
  'a person can save an Outlook mailbox connected with OAuth'
);
select throws_ok(
  $$ select public.open_media_save_mail_account('alice@x.test', 'exchange', 'x.test', 443, true, 'alice', 'ciphertext') $$,
  '23514', null, 'unknown mailbox kinds are rejected'
);
select is(
  (select count(*) from public.open_media_list_mail_accounts() where can_send and protocol in ('gmail', 'outlook')),
  2::bigint,
  'OAuth mailboxes can send without SMTP settings'
);
select ok(
  public.open_media_update_mail_secret((select id from public.open_media_list_mail_accounts() where protocol = 'gmail'), 'ciphertext-2'),
  'the owner can store a rotated refresh token'
);

select public.open_media_save_mail_account('alice@imap.test', 'imap', 'imap.example.test', 993, true, 'alice', 'imap-secret');
select ok(
  not public.open_media_update_mail_secret((select id from public.open_media_list_mail_accounts() where protocol = 'imap'), 'overwrite'),
  'IMAP passwords are never rewritten through the token function'
);

select set_config('test.outlook_id', (select id::text from public.open_media_list_mail_accounts() where protocol = 'outlook'), true);
select set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true);
select ok(
  not public.open_media_update_mail_secret(current_setting('test.outlook_id')::uuid, 'stolen'),
  'another person cannot change someone else''s token'
);

select * from finish();
rollback;
