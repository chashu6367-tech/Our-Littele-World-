-- Our Little World — Together Calendar v1 (additive).
-- Shared couple calendar with equal control for both world members.
-- Soft-delete only (with Undo restore); composite FKs + SECURITY INVOKER trigger guard links & completion state.

-- Ensure places can be referenced by composite (id, world_id) FK (memories already has memories_id_world_unique).
-- Detect only an exact ordered unique/primary key or unique index on public.places (id, world_id).
do $$
declare
  v_places_oid   oid := 'public.places'::regclass;
  v_id_attnum    smallint;
  v_world_attnum smallint;
begin
  select a.attnum into v_id_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = v_places_oid and a.attname = 'id' and not a.attisdropped;

  select a.attnum into v_world_attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = v_places_oid and a.attname = 'world_id' and not a.attisdropped;

  if v_id_attnum is null or v_world_attnum is null then
    raise exception 'public.places is missing expected id or world_id columns';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = v_places_oid
      and c.contype in ('p', 'u')
      and c.conkey = array[v_id_attnum, v_world_attnum]
  ) and not exists (
    select 1
    from pg_catalog.pg_index i
    where i.indrelid = v_places_oid
      and i.indisunique
      and i.indisvalid
      and i.indisready
      and i.indpred is null
      and i.indexprs is null
      and i.indnkeyatts = 2
      and i.indnatts = 2
      and i.indkey::smallint[] = array[v_id_attnum, v_world_attnum]
  ) then
    alter table public.places
      add constraint places_id_world_unique unique (id, world_id);
  end if;
end $$;

create table if not exists public.calendar_events (
  id               uuid primary key default gen_random_uuid(),
  world_id         uuid not null references public.couple_worlds (id) on delete restrict,
  title            text not null check (char_length(btrim(title)) between 1 and 200),
  description      text check (description is null or char_length(btrim(description)) between 1 and 5000),
  location_text    text check (location_text is null or char_length(btrim(location_text)) between 1 and 200),
  category         text not null check (category in ('birthday', 'anniversary', 'occasion', 'trip', 'date', 'outing', 'activity')),
  event_date       date not null,
  event_time       time,
  recurrence       text not null default 'none' check (recurrence in ('none', 'yearly')),
  is_completed     boolean not null default false,
  completed_at     timestamptz,
  completed_by     uuid references public.profiles (id) on delete restrict,
  linked_memory_id uuid,
  linked_place_id  uuid,
  created_by       uuid not null references public.profiles (id) on delete restrict,
  created_at       timestamptz not null default pg_catalog.now(),
  updated_at       timestamptz not null default pg_catalog.now(),
  deleted_at       timestamptz,

  constraint calendar_events_memory_fk foreign key (linked_memory_id, world_id)
    references public.memories (id, world_id) on delete restrict,
  constraint calendar_events_place_fk foreign key (linked_place_id, world_id)
    references public.places (id, world_id) on delete restrict,
  constraint calendar_events_category_recurrence check (
    recurrence = 'none' or category in ('birthday', 'anniversary', 'occasion')
  ),
  constraint calendar_events_completion_metadata check (
    (is_completed = false and completed_at is null and completed_by is null)
    or (is_completed = true and completed_at is not null and completed_by is not null)
  ),
  constraint calendar_events_yearly_not_completed check (
    recurrence = 'none' or (is_completed = false and completed_at is null and completed_by is null)
  )
);

create index if not exists calendar_events_world_date_live_idx
  on public.calendar_events (world_id, event_date, id)
  where deleted_at is null;

create index if not exists calendar_events_world_status_live_idx
  on public.calendar_events (world_id, is_completed, event_date)
  where deleted_at is null;

create or replace function private.guard_calendar_event_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  -- Completion metadata integrity:
  -- 1) false -> clear metadata; 2) yearly cannot complete; 3) false -> true requires auth.uid() and forces now() + uid
  --    while rejecting any caller-supplied metadata; 4) true -> true forbids changing completed_at or completed_by.
  if new.is_completed = false then
    new.completed_at := null;
    new.completed_by := null;
  else
    if new.recurrence <> 'none' then
      raise exception 'Yearly events cannot be marked completed' using errcode = '23514';
    end if;

    if tg_op = 'INSERT' or old.is_completed = false then
      if uid is null then
        raise exception 'Authenticated user required to complete a calendar event' using errcode = '42501';
      end if;
      if (tg_op = 'INSERT' and (new.completed_at is not null or new.completed_by is not null))
         or (tg_op = 'UPDATE' and (new.completed_at is distinct from old.completed_at or new.completed_by is distinct from old.completed_by)) then
        raise exception 'Completion metadata is server-generated and cannot be supplied by callers' using errcode = '42501';
      end if;
      new.completed_at := pg_catalog.now();
      new.completed_by := uid;
    elsif new.completed_at is distinct from old.completed_at
       or new.completed_by is distinct from old.completed_by then
      raise exception 'Completion metadata cannot be modified once completed' using errcode = '42501';
    end if;
  end if;

  -- Link guard runs only on INSERT or when a link changes to a non-null target (caller RLS also applies).
  if new.linked_memory_id is not null and (tg_op = 'INSERT' or new.linked_memory_id is distinct from old.linked_memory_id) then
    if not exists (
      select 1 from public.memories m
      where m.id = new.linked_memory_id
        and m.world_id = new.world_id
        and m.visibility = 'shared'
        and m.deleted_at is null
    ) then
      raise exception 'Linked memory must be a live shared memory in this world' using errcode = '42501';
    end if;
  end if;

  if new.linked_place_id is not null and (tg_op = 'INSERT' or new.linked_place_id is distinct from old.linked_place_id) then
    if not exists (
      select 1 from public.places p
      where p.id = new.linked_place_id
        and p.world_id = new.world_id
        and p.visibility = 'shared'
        and p.deleted_at is null
    ) then
      raise exception 'Linked place must be a live shared place in this world' using errcode = '42501';
    end if;
  end if;

  return new;
end $$;

revoke execute on function private.guard_calendar_event_write() from public, anon, authenticated;

drop trigger if exists calendar_events_guard_write on public.calendar_events;
create trigger calendar_events_guard_write
  before insert or update on public.calendar_events
  for each row execute function private.guard_calendar_event_write();

drop trigger if exists calendar_events_set_updated_at on public.calendar_events;
create trigger calendar_events_set_updated_at
  before update on public.calendar_events
  for each row execute function public.set_updated_at();

-- Least-privilege grants & equal-partner RLS.
alter table public.calendar_events enable row level security;

revoke all on table public.calendar_events from public, anon, authenticated;

grant select on public.calendar_events to authenticated;

grant insert (
  world_id, title, description, location_text, category,
  event_date, event_time, recurrence, linked_memory_id, linked_place_id, created_by
) on public.calendar_events to authenticated;

grant update (
  title, description, location_text, category, event_date, event_time, recurrence,
  is_completed, linked_memory_id, linked_place_id, deleted_at
) on public.calendar_events to authenticated;

-- Soft-deleted rows remain readable via RLS so UPDATE ... RETURNING and Undo (deleted_at = null) work for either partner.
drop policy if exists calendar_events_select on public.calendar_events;
create policy calendar_events_select on public.calendar_events
  for select to authenticated
  using (private.is_world_member(world_id));

drop policy if exists calendar_events_insert on public.calendar_events;
create policy calendar_events_insert on public.calendar_events
  for insert to authenticated
  with check (
    private.is_world_member(world_id)
    and created_by = (select auth.uid())
    and is_completed = false
    and deleted_at is null
  );

drop policy if exists calendar_events_update on public.calendar_events;
create policy calendar_events_update on public.calendar_events
  for update to authenticated
  using (private.is_world_member(world_id))
  with check (private.is_world_member(world_id));
