-- Párbaj-eredmények a bajnoksághoz.
create table if not exists public.battles (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  opponent_id uuid not null references public.profiles (id) on delete cascade,
  host_score integer not null default 0,
  opponent_score integer not null default 0,
  winner_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (host_id <> opponent_id)
);

create index if not exists battles_created_idx on public.battles (created_at desc);

alter table public.battles enable row level security;

drop policy if exists "battles_read_public" on public.battles;
create policy "battles_read_public" on public.battles
  for select using (true);

drop policy if exists "battles_insert_host" on public.battles;
create policy "battles_insert_host" on public.battles
  for insert with check (auth.uid() = host_id);
