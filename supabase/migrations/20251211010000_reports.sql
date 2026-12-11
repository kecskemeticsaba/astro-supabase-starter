-- Bejelentések: a felhasználók innen jelenthetik a szabálysértő
-- bejegyzéseket és felhasználókat (többek között gyermekbiztonsági
-- aggályokat, CSAE-t). A táblát csak a service key / tulajdonos
-- olvashatja: insert policy van, de nincs select policy, így az
-- anon és authenticated kulcs nem lát bele.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts (id) on delete set null,
  reported_user_id uuid references auth.users (id) on delete set null,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null,
  details text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'resolved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists reports_post_idx
  on public.reports (post_id);
create index if not exists reports_reporter_idx
  on public.reports (reporter_id);
create index if not exists reports_created_idx
  on public.reports (created_at desc);

alter table public.reports enable row level security;

drop policy if exists "reports_insert" on public.reports;
create policy "reports_insert" on public.reports
  for insert with check (auth.uid() = reporter_id);
