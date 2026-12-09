-- Posts and one-like-per-user likes.
-- likes_count is kept in sync by a trigger on post_likes, so reads are cheap.
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) >= 1 and char_length(content) <= 2000),
  likes_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists posts_author_id_idx on public.posts (author_id, created_at desc);
create index if not exists posts_created_at_idx on public.posts (created_at desc);
create index if not exists post_likes_post_id_idx on public.post_likes (post_id);

create or replace function public.refresh_post_likes_count()
returns trigger
language plpgsql
as $$
declare
  target_post uuid;
begin
  target_post := coalesce(new.post_id, old.post_id);
  update public.posts
  set likes_count = (select count(*) from public.post_likes where post_id = target_post)
  where id = target_post;
  return coalesce(new, old);
end;
$$;

drop trigger if exists post_likes_refresh_count on public.post_likes;
create trigger post_likes_refresh_count
  after insert or delete on public.post_likes
  for each row execute function public.refresh_post_likes_count();

alter table public.posts enable row level security;
alter table public.post_likes enable row level security;

drop policy if exists "posts_read_public" on public.posts;
create policy "posts_read_public" on public.posts for select using (true);

drop policy if exists "posts_insert_own" on public.posts;
create policy "posts_insert_own" on public.posts
  for insert with check (auth.uid() = author_id);

drop policy if exists "posts_update_own" on public.posts;
create policy "posts_update_own" on public.posts
  for update using (auth.uid() = author_id) with check (auth.uid() = author_id);

drop policy if exists "posts_delete_own" on public.posts;
create policy "posts_delete_own" on public.posts
  for delete using (auth.uid() = author_id);

drop policy if exists "post_likes_read_public" on public.post_likes;
create policy "post_likes_read_public" on public.post_likes for select using (true);

drop policy if exists "post_likes_insert_own" on public.post_likes;
create policy "post_likes_insert_own" on public.post_likes
  for insert with check (auth.uid() = user_id);

drop policy if exists "post_likes_delete_own" on public.post_likes;
create policy "post_likes_delete_own" on public.post_likes
  for delete using (auth.uid() = user_id);
