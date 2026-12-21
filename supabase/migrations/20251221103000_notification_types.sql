-- Értesítés típusok bővítése: új bejegyzés, csoportbejegyzés, történet, párbaj.
-- Futtatni a Supabase dashboard SQL editorában (projekt: Zdoncoin-restored).
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('follow', 'like', 'live', 'comment', 'message', 'post', 'story', 'group_post', 'battle'));
