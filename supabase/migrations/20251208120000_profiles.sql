-- Profiles: one row per Supabase Auth user.
-- id references auth.users so a profile can only exist for a real account.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  display_name text,
  bio text,
  avatar_url text,
  created_at timestamptz not null default now()
);

-- Keep usernames URL-safe and lowercase-ish at the DB level.
create or replace function public.normalize_username()
returns trigger
language plpgsql
as $$
begin
  new.username := lower(regexp_replace(trim(new.username), '[^a-zA-Z0-9_.-]', '', 'g'));
  if new.username = '' then
    raise exception 'username must not be empty';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_normalize_username on public.profiles;
create trigger profiles_normalize_username
  before insert or update of username on public.profiles
  for each row execute function public.normalize_username();

-- Auto-create a profile when a user signs up (username = email prefix).
-- If the trigger cannot run (e.g. in a restricted project), the UI also
-- lets the user create their profile manually, so this is a convenience,
-- not a hard dependency.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
begin
  base_username := lower(regexp_replace(split_part(coalesce(new.email, 'user'), '@', 1), '[^a-zA-Z0-9_.-]', '', 'g'));
  if base_username = '' then
    base_username := 'user';
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, base_username || '_' || substr(new.id::text, 1, 8), coalesce(new.raw_user_meta_data ->> 'display_name', base_username))
  on conflict (id) do nothing;
  return new;
exception when unique_violation then
  insert into public.profiles (id, username, display_name)
  values (new.id, base_username || '_' || substr(new.id::text, 1, 8) || substr(md5(random()::text), 1, 4), base_username)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

drop policy if exists "profiles_read_public" on public.profiles;
create policy "profiles_read_public" on public.profiles
  for select using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete using (auth.uid() = id);
