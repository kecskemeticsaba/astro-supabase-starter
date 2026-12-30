-- Ütemezett élő adás / párbaj emlékeztetővel.
-- Futtatni a Supabase dashboard SQL editorában (projekt: Zdoncoin-restored).
-- A házigazda meghirdeti az adást időponttal, a követők „Emlékeztess”
-- gombbal feliratkozhatnak, induláskor értesítést + push-t kapnak
-- (a meglévő notifications rendszeren át, 'live'/'battle' típussal).

create table if not exists public.scheduled_lives (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  kind text not null default 'live' check (kind in ('live', 'battle')),
  starts_at timestamptz not null,
  notified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists scheduled_lives_starts_idx
  on public.scheduled_lives (starts_at);

create table if not exists public.scheduled_live_reminders (
  scheduled_live_id uuid not null references public.scheduled_lives (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (scheduled_live_id, user_id)
);

alter table public.scheduled_lives enable row level security;
alter table public.scheduled_live_reminders enable row level security;

-- Meghirdetett adásokat mindenki láthatja.
drop policy if exists "scheduled_lives_read_all" on public.scheduled_lives;
create policy "scheduled_lives_read_all" on public.scheduled_lives
  for select using (true);

-- Meghirdetni, módosítani, törölni csak a saját adást lehet.
drop policy if exists "scheduled_lives_insert_own" on public.scheduled_lives;
create policy "scheduled_lives_insert_own" on public.scheduled_lives
  for insert with check (auth.uid() = host_id);

drop policy if exists "scheduled_lives_update_own" on public.scheduled_lives;
create policy "scheduled_lives_update_own" on public.scheduled_lives
  for update using (auth.uid() = host_id) with check (auth.uid() = host_id);

drop policy if exists "scheduled_lives_delete_own" on public.scheduled_lives;
create policy "scheduled_lives_delete_own" on public.scheduled_lives
  for delete using (auth.uid() = host_id);

-- Emlékeztetőt mindenki a sajátját látja; a házigazda a saját adására
-- feliratkozottakat is láthatja (induláskor őket értesíti).
drop policy if exists "scheduled_reminders_read" on public.scheduled_live_reminders;
create policy "scheduled_reminders_read" on public.scheduled_live_reminders
  for select using (
    auth.uid() = user_id
    or exists (
      select 1 from public.scheduled_lives
      where scheduled_lives.id = scheduled_live_reminders.scheduled_live_id
        and scheduled_lives.host_id = auth.uid()
    )
  );

drop policy if exists "scheduled_reminders_insert_own" on public.scheduled_live_reminders;
create policy "scheduled_reminders_insert_own" on public.scheduled_live_reminders
  for insert with check (auth.uid() = user_id);

drop policy if exists "scheduled_reminders_delete_own" on public.scheduled_live_reminders;
create policy "scheduled_reminders_delete_own" on public.scheduled_live_reminders
  for delete using (auth.uid() = user_id);
