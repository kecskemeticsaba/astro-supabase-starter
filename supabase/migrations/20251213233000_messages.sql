-- Privát üzenetek kölcsönös követők között.
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> recipient_id)
);

create index if not exists messages_pair_idx on public.messages (sender_id, recipient_id, created_at);
create index if not exists messages_recipient_idx on public.messages (recipient_id, created_at desc);

alter table public.messages enable row level security;

drop policy if exists "messages_read_own" on public.messages;
create policy "messages_read_own" on public.messages
  for select using (auth.uid() = sender_id or auth.uid() = recipient_id);

drop policy if exists "messages_insert_mutual" on public.messages;
create policy "messages_insert_mutual" on public.messages
  for insert with check (
    auth.uid() = sender_id
    and exists (
      select 1 from public.follows f1
      where f1.follower_id = sender_id and f1.following_id = recipient_id
    )
    and exists (
      select 1 from public.follows f2
      where f2.follower_id = recipient_id and f2.following_id = sender_id
    )
  );

drop policy if exists "messages_update_recipient" on public.messages;
create policy "messages_update_recipient" on public.messages
  for update using (auth.uid() = recipient_id);

-- Értesítés típus bővítése üzenettel.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('follow', 'like', 'live', 'comment', 'message'));
