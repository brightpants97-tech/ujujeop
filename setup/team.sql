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

-- Only a new password sign-in after this request can delete the selected revision.
begin;
create table if not exists uju_private.cup_deletion_requests (
  user_id uuid primary key references uju_private.members(user_id) on delete cascade,
  request_id uuid not null,
  cup_id uuid not null,
  revision uuid not null,
  requested_at timestamptz not null
);
alter table uju_private.cup_deletion_requests enable row level security;
revoke all on uju_private.cup_deletion_requests from public, anon, authenticated;

create or replace function public.uju_prepare_delete(cup_id uuid, expected_revision uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ticket uuid := gen_random_uuid();
begin
  if not public.uju_is_member() then
    raise insufficient_privilege;
  end if;
  if not exists (select 1 from public.uju_cups c
                 where c.id = cup_id and c.revision = expected_revision) then
    return null;
  end if;

  insert into uju_private.cup_deletion_requests as pending
    (user_id, request_id, cup_id, revision, requested_at)
  values (auth.uid(), ticket, cup_id, expected_revision, clock_timestamp())
  on conflict (user_id) do update
    set request_id = excluded.request_id, cup_id = excluded.cup_id,
        revision = excluded.revision, requested_at = clock_timestamp();
  return ticket;
end;
$$;

create or replace function public.uju_confirm_delete(ticket uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  target uju_private.cup_deletion_requests%rowtype;
begin
  if not public.uju_is_member() then
    raise insufficient_privilege;
  end if;

  -- Consume the request once. A refreshed access token retains its old session.
  delete from uju_private.cup_deletion_requests r
  where r.user_id = auth.uid() and r.request_id = ticket
    and r.requested_at > clock_timestamp() - interval '2 minutes'
    and auth.jwt()->'amr' @> '[{"method":"password"}]'::jsonb
    and exists (select 1 from auth.sessions s
                where s.id = (auth.jwt()->>'session_id')::uuid
                  and s.user_id = r.user_id and s.created_at > r.requested_at)
  returning r.* into target;
  if not found then return 'reauthenticate'; end if;

  delete from public.uju_cups where id = target.cup_id and revision = target.revision;
  if not found then return 'changed'; end if;
  return 'deleted';
end;
$$;
revoke all on function public.uju_prepare_delete(uuid,uuid) from public, anon;
revoke all on function public.uju_confirm_delete(uuid) from public, anon;
grant execute on function public.uju_prepare_delete(uuid,uuid) to authenticated;
grant execute on function public.uju_confirm_delete(uuid) to authenticated;
commit;

-- After creating accounts, run separately with your actual team addresses.
-- insert into uju_private.members (user_id)
-- select id from auth.users where lower(email) in ('first@example.com','second@example.com')
-- on conflict do nothing;
