-- Media on posts: images and videos (URLs may point to Firebase Storage
-- for posts migrated from the TrendTer app).
alter table public.posts
  add column if not exists media_url text,
  add column if not exists media_type text check (media_type in ('image', 'video')),
  add column if not exists thumbnail_url text;
