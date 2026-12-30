-- Mentett bejegyzések (könyvjelző): egy felhasználó egy bejegyzést egyszer menthet.
-- A mentések privátak: mindenki csak a sajátjait látja és kezelheti.
create table if not exists public.post_saves (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists post_saves_user_id_idx on public.post_saves (user_id, created_at desc);

alter table public.post_saves enable row level security;

drop policy if exists "post_saves_read_own" on public.post_saves;
create policy "post_saves_read_own" on public.post_saves
  for select using (auth.uid() = user_id);

drop policy if exists "post_saves_insert_own" on public.post_saves;
create policy "post_saves_insert_own" on public.post_saves
  for insert with check (auth.uid() = user_id);

drop policy if exists "post_saves_delete_own" on public.post_saves;
create policy "post_saves_delete_own" on public.post_saves
  for delete using (auth.uid() = user_id);
