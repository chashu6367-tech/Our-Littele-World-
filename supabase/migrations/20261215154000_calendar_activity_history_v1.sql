-- Our Little World — Calendar Event Attribution & Activity History v1 (additive).
-- Preserves existing private.guard_calendar_event_write() and public.set_updated_at() functions untouched.
-- Adds updated_by, protected world_partner_identities + get_world_partner_labels() RPC,
-- append-only public.calendar_event_activity with per-field from/to diffs, and Calendar-specific triggers.

-- 1. Ensure public.calendar_events has an exact ordered, immediate unique key/index on (id, world_id)
-- Required for composite foreign key (event_id, world_id) -> public.calendar_events (id, world_id).
do $$
declare
  v_events_oid   oid := 'public.calendar_events'::regclass;
  v_id_attnum    smallint;
  v_world_attnum smallint;
begin
  select a.attnum into v_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = v_events_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into v_world_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = v_events_oid and a.attname = 'world_id' and not a.attisdropped;

  if v_id_attnum is null or v_world_attnum is null then
    raise exception 'public.calendar_events is missing expected id or world_id columns';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = v_events_oid
      and c.contype in ('p', 'u')
      and not c.condeferrable
      and c.conkey = array[v_id_attnum, v_world_attnum]
  ) and not exists (
    select 1
    from pg_catalog.pg_index i
    where i.indrelid = v_events_oid
      and i.indisunique
      and i.indisvalid
      and i.indisready
      and i.indimmediate
      and i.indpred is null
      and i.indexprs is null
      and i.indnkeyatts = 2
      and i.indnatts = 2
      and i.indkey::smallint[] = array[v_id_attnum, v_world_attnum]
  ) then
    alter table public.calendar_events
      add constraint calendar_events_id_world_unique unique (id, world_id);
  end if;
end $$;

-- 2. Add server-managed updated_by column on public.calendar_events
alter table public.calendar_events
  add column if not exists updated_by uuid references public.profiles (id) on delete restrict;

create index if not exists calendar_events_updated_by_idx
  on public.calendar_events (updated_by)
  where updated_by is not null;

-- Keep client column grants untouched; ensure service_role remains soft-delete-only on calendar_events.
revoke delete on table public.calendar_events from service_role;
grant select, insert, update on table public.calendar_events to service_role;

-- 3. Protected world-specific partner identity mapping table (no direct client access)
create table if not exists public.world_partner_identities (
  world_id        uuid not null references public.couple_worlds (id) on delete restrict,
  user_id         uuid not null references public.profiles (id) on delete restrict,
  canonical_label text not null check (char_length(btrim(canonical_label)) between 1 and 40),
  created_at      timestamptz not null default pg_catalog.now(),

  primary key (world_id, user_id),
  constraint world_partner_identities_label_unique unique (world_id, canonical_label)
);

create or replace function private.guard_world_partner_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.couple_worlds w
    where w.id = new.world_id
      and new.user_id in (w.partner_one_id, w.partner_two_id)
  ) then
    raise exception 'Mapped profile % does not belong to world %', new.user_id, new.world_id
      using errcode = '23514';
  end if;
  return new;
end
$$;

revoke all on function private.guard_world_partner_identity()
  from public, anon, authenticated, service_role;

drop trigger if exists world_partner_identities_guard on public.world_partner_identities;
create trigger world_partner_identities_guard
  before insert or update on public.world_partner_identities
  for each row execute function private.guard_world_partner_identity();

-- Enable RLS with zero permissive policies so direct anon/authenticated table access is deny-all.
alter table public.world_partner_identities enable row level security;

revoke all on table public.world_partner_identities from public, anon, authenticated;
grant select, insert, update, delete on table public.world_partner_identities to service_role;

-- Seed confirmed identities ONLY for the confirmed world when present.
insert into public.world_partner_identities (world_id, user_id, canonical_label)
select w.id, v.user_id, v.canonical_label
from public.couple_worlds w
join (
  values
    ('248fbf6f-83ba-4f69-a86d-c998b6d828af'::uuid, 'Yashu'),
    ('315e0e90-805a-48ca-ad22-fee8cf590a00'::uuid, 'Chandana')
) as v(user_id, canonical_label)
  on v.user_id in (w.partner_one_id, w.partner_two_id)
join public.profiles p on p.id = v.user_id
where w.id = 'da6ee72b-0b39-4b9d-8e28-f42f5494faec'::uuid
on conflict (world_id, user_id) do update
  set canonical_label = excluded.canonical_label;

-- Narrowly scoped authenticated read RPC for canonical partner labels within the caller's own world.
create or replace function public.get_world_partner_labels(
  p_world_id uuid,
  p_user_ids uuid[]
)
returns table (
  user_id         uuid,
  canonical_label text
)
language sql
stable
security definer
set search_path = ''
as $$
  select wpi.user_id, wpi.canonical_label
  from public.world_partner_identities wpi
  where wpi.world_id = p_world_id
    and p_user_ids is not null
    and wpi.user_id = any (p_user_ids)
    and (select auth.uid()) is not null
    and exists (
      select 1
      from public.couple_worlds w
      where w.id = p_world_id
        and (select auth.uid()) in (w.partner_one_id, w.partner_two_id)
    );
$$;

alter function public.get_world_partner_labels(uuid, uuid[]) owner to postgres;

revoke all on function public.get_world_partner_labels(uuid, uuid[])
  from public, anon;
grant execute on function public.get_world_partner_labels(uuid, uuid[])
  to authenticated;

-- 4. Append-only calendar activity history table
create table if not exists public.calendar_event_activity (
  id             uuid primary key default gen_random_uuid(),
  seq            bigint generated always as identity not null unique,
  event_id       uuid not null,
  world_id       uuid not null,
  actor_id       uuid references public.profiles (id) on delete restrict,
  actor_type     text not null check (actor_type in ('partner', 'system')),
  actor_label    text not null check (char_length(btrim(actor_label)) between 1 and 40),
  action         text not null check (
    action in ('created', 'edited', 'completed', 'reopened', 'deleted', 'restored')
  ),
  changed_fields jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default pg_catalog.clock_timestamp(),

  constraint calendar_event_activity_event_world_fk
    foreign key (event_id, world_id)
    references public.calendar_events (id, world_id)
    on delete restrict
);

create index if not exists calendar_event_activity_event_seq_idx
  on public.calendar_event_activity (event_id, seq desc);

create index if not exists calendar_event_activity_world_seq_idx
  on public.calendar_event_activity (world_id, seq desc);

-- Validate any pre-existing 'created' activity rows before creating the unique created index or backfilling.
do $$
declare
  v_dup_count int;
  v_bad_count int;
begin
  select count(*) into v_dup_count
  from (
    select cea.event_id
    from public.calendar_event_activity cea
    where cea.action = 'created'
    group by cea.event_id
    having count(*) > 1
  ) d;

  if v_dup_count > 0 then
    raise exception 'Calendar Activity History migration aborted: % event(s) already have duplicate created rows', v_dup_count
      using errcode = '23505';
  end if;

  select count(*) into v_bad_count
  from public.calendar_event_activity cea
  join public.calendar_events ce on ce.id = cea.event_id
  where cea.action = 'created'
    and (
      cea.world_id is distinct from ce.world_id
      or (
        cea.actor_type = 'partner'
        and cea.actor_id is distinct from ce.created_by
      )
    );

  if v_bad_count > 0 then
    raise exception 'Calendar Activity History migration aborted: % existing created activity row(s) contradict event creator', v_bad_count
      using errcode = '23514';
  end if;
end $$;

create unique index if not exists calendar_event_activity_one_created_per_event_idx
  on public.calendar_event_activity (event_id)
  where action = 'created';

alter table public.calendar_event_activity enable row level security;

drop policy if exists calendar_event_activity_select on public.calendar_event_activity;
create policy calendar_event_activity_select
  on public.calendar_event_activity for select to authenticated
  using (private.is_world_member(world_id));

revoke all on table public.calendar_event_activity from public, anon, authenticated, service_role;
grant select on table public.calendar_event_activity to authenticated, service_role;

-- 5. Pure row-comparison helpers in private schema (executable by SECURITY INVOKER metadata trigger)
grant usage on schema private to authenticated, service_role;

create or replace function private.calendar_event_has_content_change(
  p_old public.calendar_events,
  p_new public.calendar_events
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    p_new.title is distinct from p_old.title
    or p_new.description is distinct from p_old.description
    or p_new.location_text is distinct from p_old.location_text
    or p_new.category is distinct from p_old.category
    or p_new.event_date is distinct from p_old.event_date
    or p_new.event_time is distinct from p_old.event_time
    or p_new.recurrence is distinct from p_old.recurrence
    or p_new.linked_memory_id is distinct from p_old.linked_memory_id
    or p_new.linked_place_id is distinct from p_old.linked_place_id;
$$;

create or replace function private.calendar_event_has_meaningful_change(
  p_old public.calendar_events,
  p_new public.calendar_events
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    private.calendar_event_has_content_change(p_old, p_new)
    or (p_new.is_completed is distinct from p_old.is_completed)
    or ((p_old.deleted_at is null) is distinct from (p_new.deleted_at is null));
$$;

revoke all on function private.calendar_event_has_content_change(
  public.calendar_events, public.calendar_events
) from public, anon;
grant execute on function private.calendar_event_has_content_change(
  public.calendar_events, public.calendar_events
) to authenticated, service_role;

revoke all on function private.calendar_event_has_meaningful_change(
  public.calendar_events, public.calendar_events
) from public, anon;
grant execute on function private.calendar_event_has_meaningful_change(
  public.calendar_events, public.calendar_events
) to authenticated, service_role;

-- 6. Calendar-specific metadata trigger replacing calendar_events_set_updated_at on public.calendar_events
-- Preserves private.guard_calendar_event_write() (calendar_events_guard_write) and public.set_updated_at() untouched.
-- Trigger order on public.calendar_events:
--   BEFORE INSERT / UPDATE:
--     1) calendar_events_guard_write     (V1 guard function, untouched)
--     2) calendar_events_metadata_write  (this function: g < m alphabetically)
--   AFTER INSERT / UPDATE:
--     3) calendar_events_log_activity    (append-only SECURITY DEFINER activity logger)
create or replace function private.maintain_calendar_event_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid               uuid := (select auth.uid());
  v_is_privileged     boolean := current_user in ('postgres', 'service_role', 'supabase_admin')
    or coalesce((select r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false);
  v_completion_toggle boolean;
  v_deletion_toggle   boolean;
  v_meaningful        boolean;
begin
  if tg_op = 'INSERT' then
    if new.updated_by is not null then
      raise exception 'updated_by is server-managed and cannot be supplied on insert'
        using errcode = '42501';
    end if;

    if v_uid is not null then
      if current_user = 'authenticated' and (not private.is_world_member(new.world_id) or new.created_by is distinct from v_uid) then
        raise exception 'Authenticated creator must be a world member matching auth.uid()'
          using errcode = '42501';
      end if;
    elsif not v_is_privileged then
      raise exception 'Authenticated user or privileged system context required to create a calendar event'
        using errcode = '42501';
    end if;

    return new;
  end if;

  -- UPDATE path: protect identity and attribution columns
  if new.id is distinct from old.id then
    raise exception 'Calendar event id cannot be modified' using errcode = '42501';
  end if;
  if new.world_id is distinct from old.world_id then
    raise exception 'Calendar event world_id cannot be modified' using errcode = '42501';
  end if;
  if new.created_by is distinct from old.created_by then
    raise exception 'Calendar event created_by cannot be modified' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'Calendar event created_at cannot be modified' using errcode = '42501';
  end if;
  if new.updated_by is distinct from old.updated_by then
    raise exception 'updated_by is server-managed and cannot be supplied by callers'
      using errcode = '42501';
  end if;

  v_completion_toggle := (new.is_completed is distinct from old.is_completed);
  v_deletion_toggle   := ((old.deleted_at is null) is distinct from (new.deleted_at is null));

  if v_completion_toggle and v_deletion_toggle then
    raise exception 'Cannot combine completion and deletion or restoration in a single update'
      using errcode = '23514';
  end if;

  v_meaningful := private.calendar_event_has_meaningful_change(old, new);

  if not v_meaningful then
    new.updated_at := old.updated_at;
    new.updated_by := old.updated_by;
    return new;
  end if;

  if v_uid is not null then
    if current_user = 'authenticated' and not private.is_world_member(new.world_id) then
      raise exception 'Authenticated actor must be a member of this world'
        using errcode = '42501';
    end if;
    new.updated_by := v_uid;
  elsif v_is_privileged then
    -- System operation (no user JWT): clear updated_by instead of misattributing to prior partner
    new.updated_by := null;
  else
    raise exception 'Authenticated user or privileged system context required to update a calendar event'
      using errcode = '42501';
  end if;

  new.updated_at := pg_catalog.now();
  return new;
end
$$;

revoke all on function private.maintain_calendar_event_metadata()
  from public, anon, authenticated, service_role;

drop trigger if exists calendar_events_set_updated_at on public.calendar_events;
drop trigger if exists calendar_events_metadata_write on public.calendar_events;
create trigger calendar_events_metadata_write
  before insert or update on public.calendar_events
  for each row execute function private.maintain_calendar_event_metadata();

-- 7. Append-only activity logger (AFTER INSERT OR UPDATE, SECURITY DEFINER)
create or replace function private.log_calendar_event_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid               uuid := (select auth.uid());
  v_invoker           text := coalesce(
    nullif(pg_catalog.current_setting('role', true), 'none'),
    session_user
  );
  v_is_privileged     boolean := v_invoker in ('postgres', 'service_role', 'supabase_admin')
    or coalesce((select r.rolsuper from pg_catalog.pg_roles r where r.rolname = v_invoker), false);
  v_actor_id          uuid;
  v_actor_type        text;
  v_actor_label       text;
  v_action            text;
  v_changed           jsonb := '{}'::jsonb;
  v_completion_toggle boolean;
  v_deletion_toggle   boolean;
begin
  if v_uid is not null then
    if not exists (
      select 1
      from public.couple_worlds w
      where w.id = new.world_id
        and v_uid in (w.partner_one_id, w.partner_two_id)
    ) then
      raise exception 'Authenticated actor must belong to this calendar event world'
        using errcode = '42501';
    end if;

    v_actor_id   := v_uid;
    v_actor_type := 'partner';

    select wpi.canonical_label into v_actor_label
    from public.world_partner_identities wpi
    where wpi.world_id = new.world_id
      and wpi.user_id = v_uid;

    if v_actor_label is null then
      v_actor_label := 'Partner';
    end if;
  else
    if not v_is_privileged then
      raise exception 'System activity logging requires a privileged execution role'
        using errcode = '42501';
    end if;

    v_actor_id    := null;
    v_actor_type  := 'system';
    v_actor_label := 'System';
  end if;

  if tg_op = 'INSERT' then
    insert into public.calendar_event_activity (
      event_id, world_id, actor_id, actor_type, actor_label, action, changed_fields, created_at
    )
    values (
      new.id,
      new.world_id,
      v_actor_id,
      v_actor_type,
      v_actor_label,
      'created',
      '{}'::jsonb,
      pg_catalog.clock_timestamp()
    );

    if new.is_completed = true then
      insert into public.calendar_event_activity (
        event_id, world_id, actor_id, actor_type, actor_label, action, changed_fields, created_at
      )
      values (
        new.id,
        new.world_id,
        v_actor_id,
        v_actor_type,
        v_actor_label,
        'completed',
        '{}'::jsonb,
        pg_catalog.clock_timestamp()
      );
    end if;

    if new.deleted_at is not null then
      insert into public.calendar_event_activity (
        event_id, world_id, actor_id, actor_type, actor_label, action, changed_fields, created_at
      )
      values (
        new.id,
        new.world_id,
        v_actor_id,
        v_actor_type,
        v_actor_label,
        'deleted',
        '{}'::jsonb,
        pg_catalog.clock_timestamp()
      );
    end if;

    return null;
  end if;

  -- UPDATE path: collect per-field diffs with { from, to } values only for actually modified content fields
  if new.title is distinct from old.title then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'title', pg_catalog.jsonb_build_object('from', old.title, 'to', new.title)
    );
  end if;
  if new.description is distinct from old.description then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'description', pg_catalog.jsonb_build_object('from', old.description, 'to', new.description)
    );
  end if;
  if new.location_text is distinct from old.location_text then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'location_text', pg_catalog.jsonb_build_object('from', old.location_text, 'to', new.location_text)
    );
  end if;
  if new.category is distinct from old.category then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'category', pg_catalog.jsonb_build_object('from', old.category, 'to', new.category)
    );
  end if;
  if new.event_date is distinct from old.event_date then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'event_date', pg_catalog.jsonb_build_object('from', old.event_date, 'to', new.event_date)
    );
  end if;
  if new.event_time is distinct from old.event_time then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'event_time', pg_catalog.jsonb_build_object('from', old.event_time, 'to', new.event_time)
    );
  end if;
  if new.recurrence is distinct from old.recurrence then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'recurrence', pg_catalog.jsonb_build_object('from', old.recurrence, 'to', new.recurrence)
    );
  end if;
  if new.linked_memory_id is distinct from old.linked_memory_id then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'linked_memory_id', pg_catalog.jsonb_build_object('from', old.linked_memory_id, 'to', new.linked_memory_id)
    );
  end if;
  if new.linked_place_id is distinct from old.linked_place_id then
    v_changed := v_changed || pg_catalog.jsonb_build_object(
      'linked_place_id', pg_catalog.jsonb_build_object('from', old.linked_place_id, 'to', new.linked_place_id)
    );
  end if;

  v_completion_toggle := (new.is_completed is distinct from old.is_completed);
  v_deletion_toggle   := ((old.deleted_at is null) is distinct from (new.deleted_at is null));

  if v_completion_toggle and v_deletion_toggle then
    raise exception 'Cannot combine completion and deletion or restoration in a single update'
      using errcode = '23514';
  end if;

  -- If a lifecycle transition and ordinary edits happen together, log ONE lifecycle row carrying changed_fields.
  if v_deletion_toggle then
    v_action := case when new.deleted_at is not null then 'deleted' else 'restored' end;
  elsif v_completion_toggle then
    v_action := case when new.is_completed then 'completed' else 'reopened' end;
  elsif v_changed <> '{}'::jsonb then
    v_action := 'edited';
  else
    -- No-op update: emit zero activity rows
    return null;
  end if;

  insert into public.calendar_event_activity (
    event_id, world_id, actor_id, actor_type, actor_label, action, changed_fields, created_at
  )
  values (
    new.id,
    new.world_id,
    v_actor_id,
    v_actor_type,
    v_actor_label,
    v_action,
    v_changed,
    pg_catalog.clock_timestamp()
  );

  return null;
end
$$;

alter function private.log_calendar_event_activity() owner to postgres;

revoke all on function private.log_calendar_event_activity()
  from public, anon, authenticated, service_role;

drop trigger if exists calendar_events_log_activity on public.calendar_events;
create trigger calendar_events_log_activity
  after insert or update on public.calendar_events
  for each row execute function private.log_calendar_event_activity();

-- 8. Backfill existing events with their genuine 'created' record only (never fabricate historical edits/completions).
-- Uses genuine ce.created_by, ce.created_at, and trusted world_partner_identities label ('Partner' fallback).
-- Existing updated_by remains NULL until a post-V2 meaningful update occurs.
insert into public.calendar_event_activity (
  event_id, world_id, actor_id, actor_type, actor_label, action, changed_fields, created_at
)
select
  ce.id,
  ce.world_id,
  ce.created_by,
  'partner',
  coalesce(wpi.canonical_label, 'Partner'),
  'created',
  '{}'::jsonb,
  ce.created_at
from public.calendar_events ce
left join public.world_partner_identities wpi
  on wpi.world_id = ce.world_id
 and wpi.user_id = ce.created_by
where not exists (
  select 1
  from public.calendar_event_activity cea
  where cea.event_id = ce.id
    and cea.action = 'created'
)
order by ce.created_at asc, ce.id asc
on conflict (event_id) where action = 'created' do nothing;
