-- Piactér: ár a bejegyzésekhez + adás-vételi csoportok.
alter table public.posts add column if not exists price integer;

insert into public.groups (name, slug, description, owner_id)
select '👕 Használt márkás ruhák adás-vétel', 'hasznalt-markas-ruhak',
       'Használt márkás ruhák eladása és vétele. Fotóval és árral hirdess!',
       id
from public.profiles where username = 'kecskemetic63_28ea2bd2'
on conflict (slug) do nothing;

insert into public.groups (name, slug, description, owner_id)
select '🚗 Használt autók adás-vétel', 'hasznalt-autok',
       'Használt autók eladása és vétele. Fotóval, árral, évjárattal és kilométerrel hirdess!',
       id
from public.profiles where username = 'kecskemetic63_28ea2bd2'
on conflict (slug) do nothing;

insert into public.group_members (group_id, user_id)
select g.id, g.owner_id from public.groups g
where g.slug in ('hasznalt-markas-ruhak', 'hasznalt-autok')
on conflict do nothing;
