-- Our Little World — App Lock v1 (additive).
-- Per-user PIN/password lock settings with zero direct client write privileges.
-- Authenticated users may only SELECT their own non-secret columns; all writes and
-- atomic failure/reset updates are restricted to server-only service_role.

create table if not exists public.app_locks (
  user_id           uuid primary key references auth.users (id) on delete cascade,
  enabled           boolean not null default false,
  secret_kind       text not null check (secret_kind in ('pin', 'password')),
  secret_hash       text not null,
  secret_salt       text not null,
  auto_lock_seconds integer not null default 60 check (auto_lock_seconds in (0, 10, 30, 60, 300, 600)),
  failed_attempts   integer not null default 0 check (failed_attempts >= 0),
  locked_until      timestamptz,
  updated_at        timestamptz not null default pg_catalog.now()
);

alter table public.app_locks enable row level security;

revoke all on table public.app_locks from public, anon, authenticated;

grant select (
  user_id,
  enabled,
  secret_kind,
  auto_lock_seconds,
  failed_attempts,
  locked_until,
  updated_at
) on public.app_locks to authenticated;

grant select, insert, update, delete on public.app_locks to service_role;

drop policy if exists app_locks_select_own on public.app_locks;
create policy app_locks_select_own on public.app_locks
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function private.record_app_lock_failure(p_user_id uuid)
returns table (failed_attempts integer, locked_until timestamptz)
language sql
set search_path = ''
as $$
  update public.app_locks
  set
    failed_attempts = case
      when public.app_locks.locked_until is not null and public.app_locks.locked_until > pg_catalog.now()
        then public.app_locks.failed_attempts
      else public.app_locks.failed_attempts + 1
    end,
    locked_until = case
      when public.app_locks.locked_until is not null and public.app_locks.locked_until > pg_catalog.now()
        then public.app_locks.locked_until
      when public.app_locks.failed_attempts + 1 >= 10 then pg_catalog.now() + interval '15 minutes'
      when public.app_locks.failed_attempts + 1 >= 8  then pg_catalog.now() + interval '5 minutes'
      when public.app_locks.failed_attempts + 1 >= 5  then pg_catalog.now() + interval '30 seconds'
      else null
    end,
    updated_at = pg_catalog.now()
  where public.app_locks.user_id = p_user_id
  returning public.app_locks.failed_attempts, public.app_locks.locked_until;
$$;

create or replace function private.reset_app_lock_failures(p_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.app_locks
  set
    failed_attempts = 0,
    locked_until = null,
    updated_at = pg_catalog.now()
  where public.app_locks.user_id = p_user_id;
$$;

grant usage on schema private to service_role;

revoke all on function private.record_app_lock_failure(uuid), private.reset_app_lock_failures(uuid) from public, anon, authenticated;
grant execute on function private.record_app_lock_failure(uuid), private.reset_app_lock_failures(uuid) to service_role;

-- Thin PostgREST wrappers (private schema remains unexposed). Callable only by service_role.
create or replace function public.record_app_lock_failure(p_user_id uuid)
returns table (failed_attempts integer, locked_until timestamptz)
language sql
security definer
set search_path = ''
as $$
  select r.failed_attempts, r.locked_until
  from private.record_app_lock_failure(p_user_id) as r;
$$;

create or replace function public.reset_app_lock_failures(p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.reset_app_lock_failures(p_user_id);
$$;

alter function public.record_app_lock_failure(uuid) owner to postgres;
alter function public.reset_app_lock_failures(uuid) owner to postgres;

revoke all on function public.record_app_lock_failure(uuid), public.reset_app_lock_failures(uuid) from public, anon, authenticated;
grant execute on function public.record_app_lock_failure(uuid), public.reset_app_lock_failures(uuid) to service_role;
