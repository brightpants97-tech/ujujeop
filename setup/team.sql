-- Run once in the Supabase SQL editor. Team membership is managed by the owner.
create schema if not exists uju_private;
revoke all on schema uju_private from public, anon, authenticated;
create table if not exists uju_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create or replace function public.uju_is_member()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from uju_private.members where user_id = auth.uid());
$$;
revoke all on function public.uju_is_member() from public, anon;
grant execute on function public.uju_is_member() to authenticated;

create table if not exists public.uju_cups (
  id uuid primary key,
  revision uuid not null,
  topic text not null,
  candidates integer not null check (candidates >= 0),
  stage text not null check (stage in ('edit','play','done')),
  manifest jsonb not null,
  updated_at timestamptz not null default now()
);
create or replace function uju_private.stamp_cup()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  if tg_op = 'UPDATE' and new.revision = old.revision then
    raise exception 'Please update the revision';
  end if;
  return new;
end;
$$;
drop trigger if exists stamp_cup on public.uju_cups;
create trigger stamp_cup before insert or update on public.uju_cups
for each row execute function uju_private.stamp_cup();
alter table public.uju_cups enable row level security;
revoke all on public.uju_cups from public, anon, authenticated;
grant select, insert, update on public.uju_cups to authenticated;
drop policy if exists uju_team on public.uju_cups;
create policy uju_team on public.uju_cups for all to authenticated
  using ((select public.uju_is_member())) with check ((select public.uju_is_member()));

insert into storage.buckets (id, name, public)
values ('uju-media','uju-media',false)
on conflict (id) do update set public = false;
drop policy if exists uju_read on storage.objects;
create policy uju_read on storage.objects for select to authenticated
using (bucket_id = 'uju-media' and (select public.uju_is_member()));
drop policy if exists uju_add on storage.objects;
create policy uju_add on storage.objects for insert to authenticated
with check (bucket_id = 'uju-media' and name ~ '^[0-9a-f]{64}$' and (select public.uju_is_member()));

-- After creating accounts, run separately with your actual team addresses.
-- insert into uju_private.members (user_id)
-- select id from auth.users where lower(email) in ('first@example.com','second@example.com')
-- on conflict do nothing;
