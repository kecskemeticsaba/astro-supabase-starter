-- Profil- és borítókép: avatar_url már létezik, cover_url új oszlop.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists cover_url text;
