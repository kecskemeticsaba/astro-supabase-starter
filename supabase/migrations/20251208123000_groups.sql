-- Groups / communities and their members.
-- Posts can optionally belong to a group (see the alter below).
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists group_members_group_idx on public.group_members (group_id);
create index if not exists group_members_user_idx on public.group_members (user_id);

-- Group posts: a post may belong to one group, or to no group (the main feed).
alter table public.posts
  add column if not exists group_id uuid references public.groups (id) on delete set null;

create index if not exists posts_group_id_idx on public.posts (group_id, created_at desc);

alter table public.groups enable row level security;
alter table public.group_members enable row level security;

drop policy if exists "groups_read_public" on public.groups;
create policy "groups_read_public" on public.groups for select using (true);

drop policy if exists "groups_insert_own" on public.groups;
create policy "groups_insert_own" on public.groups
  for insert with check (auth.uid() = owner_id);

drop policy if exists "groups_update_owner" on public.groups;
create policy "groups_update_owner" on public.groups
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

drop policy if exists "groups_delete_owner" on public.groups;
create policy "groups_delete_owner" on public.groups
  for delete using (auth.uid() = owner_id);

drop policy if exists "group_members_read_public" on public.group_members;
create policy "group_members_read_public" on public.group_members for select using (true);

drop policy if exists "group_members_insert_own" on public.group_members;
create policy "group_members_insert_own" on public.group_members
  for insert with check (auth.uid() = user_id);

drop policy if exists "group_members_delete_own" on public.group_members;
create policy "group_members_delete_own" on public.group_members
  for delete using (auth.uid() = user_id);
