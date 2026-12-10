-- Fióktörlési kérelmek: a felhasználó innen kérheti a fiókja teljes
-- törlését (a Google Play Adatbiztonság nyilatkozatához kötelező).
-- A táblába bárki írhat kérelmet (bejelentkezve csak saját user_id-vel,
-- bejelentkezés nélkül user_id nélkül); olvasni, feldolgozni és
-- törölni csak a service key tud (RLS-szabály nincs select/update/
-- delete műveletre, így az anon/authenticated kulcs nem lát bele).
create table if not exists public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  email text not null check (char_length(email) >= 3 and char_length(email) <= 320),
  reason text,
  status text not null default 'pending' check (status in ('pending', 'done', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists account_deletion_requests_user_idx
  on public.account_deletion_requests (user_id);
create index if not exists account_deletion_requests_created_idx
  on public.account_deletion_requests (created_at desc);

alter table public.account_deletion_requests enable row level security;

drop policy if exists "account_deletion_requests_insert" on public.account_deletion_requests;
create policy "account_deletion_requests_insert" on public.account_deletion_requests
  for insert with check (user_id is null or auth.uid() = user_id);
