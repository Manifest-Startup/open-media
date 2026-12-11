-- Agents reach the networks the person connected on their own device (ADR 0048).
--
-- Network keys (Farcaster signers, Lens and DeSo derived keys, Hive posting authority, Bluesky app
-- passwords, Nostr keys, X/LinkedIn tokens) never leave the person's device. Two owner-only tables
-- let agents still do everything the app does with them:
--
-- * network_connections: which networks the person connected, as which account, and whether new
--   posts go there by default. The app writes it when a connection changes. No secrets.
-- * network_actions: a queue of actions an agent asked for (cross-post a post, like, reshare,
--   comment, undo, disconnect). The person's own app runs each one with the key on that device and
--   records the result. Nothing here can sign anything by itself. remove_copies uses network 'all'.

create table if not exists public.network_connections (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  network text not null check (network ~ '^[a-z]{1,20}$'),
  handle text not null check (char_length(handle) between 1 and 200),
  profile_url text check (profile_url is null or (char_length(profile_url) <= 500 and profile_url ~ '^https://')),
  posts_by_default boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (owner_id, network)
);

create table if not exists public.network_actions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('cross_post', 'interact', 'undo', 'remove_copies', 'disconnect')),
  network text not null check (network ~ '^[a-z]{1,20}$'),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 20000),
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  result jsonb check (result is null or pg_column_size(result) <= 4000),
  error text check (error is null or char_length(error) <= 500),
  -- Which app or agent asked for it ('claude', 'manifest', …), or null for an unnamed agent.
  source_app text check (source_app is null or source_app ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  -- The same request sent twice queues one action. 'agent:…' keys are the agent's own and never
  -- repeat; 'auto:…' keys (a like, a cross-post) only stop a duplicate while one is still waiting,
  -- so liking again after an undo, or retrying a failed cross-post, queues a new action.
  idempotency_key text check (idempotency_key is null or (char_length(idempotency_key) between 1 and 210 and idempotency_key ~ '^(agent|auto):')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists network_actions_owner_idx on public.network_actions (owner_id, status, created_at);
create unique index if not exists network_actions_idempotency_idx
  on public.network_actions (owner_id, idempotency_key)
  where idempotency_key like 'agent:%' or (idempotency_key is not null and status in ('pending', 'running'));

alter table public.network_connections enable row level security;
alter table public.network_connections force row level security;
alter table public.network_actions enable row level security;
alter table public.network_actions force row level security;

drop policy if exists "Owners read their network connections" on public.network_connections;
drop policy if exists "Owners write their network connections" on public.network_connections;
drop policy if exists "Owners change their network connections" on public.network_connections;
drop policy if exists "Owners remove their network connections" on public.network_connections;
create policy "Owners read their network connections" on public.network_connections for select to authenticated
  using (owner_id = auth.uid());
create policy "Owners write their network connections" on public.network_connections for insert to authenticated
  with check (owner_id = auth.uid());
create policy "Owners change their network connections" on public.network_connections for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "Owners remove their network connections" on public.network_connections for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists "Owners read their network actions" on public.network_actions;
drop policy if exists "Owners queue network actions" on public.network_actions;
drop policy if exists "Owners update their network actions" on public.network_actions;
create policy "Owners read their network actions" on public.network_actions for select to authenticated
  using (owner_id = auth.uid());
-- Only pending actions can be queued; results are written afterwards by the person's own app.
create policy "Owners queue network actions" on public.network_actions for insert to authenticated
  with check (owner_id = auth.uid() and status = 'pending' and result is null and error is null);
create policy "Owners update their network actions" on public.network_actions for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

revoke all on public.network_connections from public, anon;
revoke all on public.network_actions from public, anon;
grant select, insert, update, delete on public.network_connections to authenticated;
grant select, insert, update on public.network_actions to authenticated;

comment on table public.network_connections is 'Networks the person connected on a device, without keys (ADR 0048).';
comment on table public.network_actions is 'Network actions agents queued for the person''s own device to sign and run (ADR 0048).';
