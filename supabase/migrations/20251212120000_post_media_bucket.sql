-- Médiafeltöltés a bejegyzésekhez: nyilvános "post-media" storage bucket.
-- A felhasználók kép-, videó- és hangfájlt tölthetnek fel a saját
-- mappájukba (<user_id>/...), olvasni mindenki tud (nyilvános bucket).
-- Ezt a migrációt a Supabase SQL Editorban kell lefuttatni egyszer.

insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', true)
on conflict (id) do update set public = true;

drop policy if exists "post_media_public_read" on storage.objects;
create policy "post_media_public_read" on storage.objects
  for select
  using (bucket_id = 'post-media');

drop policy if exists "post_media_insert_own" on storage.objects;
create policy "post_media_insert_own" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "post_media_update_own" on storage.objects;
create policy "post_media_update_own" on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "post_media_delete_own" on storage.objects;
create policy "post_media_delete_own" on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
