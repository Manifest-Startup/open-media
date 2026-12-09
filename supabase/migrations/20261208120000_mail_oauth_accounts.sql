-- Gmail and Outlook through their official OAuth APIs (ADR 0047). The mailbox row keeps the
-- same shape: protocol 'gmail' or 'outlook', the API host, and the encrypted OAuth refresh token
-- in encrypted_secret (same encryption as IMAP passwords). They send through the provider's API,
-- so they can send without SMTP settings. Additive: existing IMAP and POP mailboxes are unchanged.

alter table private.mail_accounts drop constraint if exists mail_accounts_protocol_check;
alter table private.mail_accounts
  add constraint mail_accounts_protocol_check check (protocol in ('imap', 'pop3', 'gmail', 'outlook'));

drop function if exists public.open_media_list_mail_accounts();
create function public.open_media_list_mail_accounts()
returns table (
  id uuid,
  email text,
  protocol text,
  status text,
  can_send boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
set search_path = ''
stable
as $$
  select
    account.id,
    account.email,
    account.protocol,
    account.status,
    account.smtp_host is not null or account.protocol in ('gmail', 'outlook'),
    account.created_at,
    account.updated_at
  from private.mail_accounts as account
  where account.user_id = auth.uid()
  order by account.created_at desc;
$$;

-- Providers rotate refresh tokens (Microsoft does on every refresh), so the Worker stores the
-- new one. Only the owner's own OAuth mailboxes; IMAP passwords are never rewritten here.
create or replace function public.open_media_update_mail_secret(p_account_id uuid, p_encrypted_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'A valid Open Media session is required.' using errcode = '42501';
  end if;
  if p_encrypted_secret is null or length(p_encrypted_secret) = 0 or length(p_encrypted_secret) > 16384 then
    raise exception 'Invalid secret.' using errcode = '22023';
  end if;

  update private.mail_accounts as account
  set encrypted_secret = p_encrypted_secret, status = 'connected', updated_at = now()
  where account.id = p_account_id
    and account.user_id = v_user_id
    and account.protocol in ('gmail', 'outlook');
  return found;
end;
$$;

revoke all on function public.open_media_list_mail_accounts() from public, anon;
revoke all on function public.open_media_update_mail_secret(uuid, text) from public, anon;
grant execute on function public.open_media_list_mail_accounts() to authenticated;
grant execute on function public.open_media_update_mail_secret(uuid, text) to authenticated;
