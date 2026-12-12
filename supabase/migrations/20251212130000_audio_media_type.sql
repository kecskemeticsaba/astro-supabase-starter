-- Hangbejegyzések engedélyezése: a posts.media_type eddig csak
-- 'image' és 'video' értéket engedett, mostantól 'audio' is lehet.
-- Ezt a migrációt a Supabase SQL Editorban kell lefuttatni egyszer.

alter table public.posts
  drop constraint if exists posts_media_type_check;

alter table public.posts
  add constraint posts_media_type_check
  check (media_type in ('image', 'video', 'audio'));
