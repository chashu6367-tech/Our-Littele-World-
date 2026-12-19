-- Our Little World — Notifications V1 (Phase 1 Schema, Privacy & RLS Foundation).
-- Additive migration extending existing public.notifications from schema_v1 + security_rls_v1.
-- Preserves all existing tables, rows, grants, and policies for unrelated features.
-- Phase 1 contains schema, constraints, private.can_see support, write-guard trigger, and RLS only
-- (source-table notification triggers belong to Phase 2 after review and approval).

-- 1) Extend content_kind cleanly for Handwritten Letters (existing values remain unchanged).
alter type public.content_kind add value if not exists 'handwritten_letter';

-- 2) Update private.can_see(...) so handwritten_letter is validated (live letter + live photo)
--    and deleted surprises are hidden. Uses p_kind::text to avoid 55P04 in single-transaction runs.
--    Memory/dream branches stay unchanged for creator-deleted Trash parity (places_can_see_test).
create or replace function private.can_see(
  p_kind  public.content_kind,
  p_id    uuid,
  p_world uuid
) returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    case p_kind::text
      when 'memory' then exists (
        select 1 from public.memories t
        where t.id = p_id and t.world_id = p_world
      )
      when 'letter' then exists (
        select 1 from public.letters t
        where t.id = p_id and t.world_id = p_world and t.deleted_at is null
      )
      when 'handwritten_letter' then exists (
        select 1 from public.handwritten_letters t
        where t.id = p_id and t.world_id = p_world and t.deleted_at is null
          and exists (
            select 1 from public.handwritten_letter_photos ph
            where ph.handwritten_letter_id = t.id
              and ph.world_id = t.world_id
              and ph.deleted_at is null
          )
      )
      when 'surprise' then exists (
        select 1 from public.surprises t
        where t.id = p_id and t.world_id = p_world and t.deleted_at is null
      )
      when 'milestone' then exists (
        select 1 from public.milestones t
        where t.id = p_id and t.world_id = p_world
      )
      when 'dream' then exists (
        select 1 from public.dreams t
        where t.id = p_id and t.world_id = p_world
      )
      when 'place' then exists (
        select 1 from public.places t
        where t.id = p_id and t.world_id = p_world and t.deleted_at is null
      )
      when 'journal_entry' then exists (
        select 1 from public.journal_entries t
        where t.id = p_id and t.world_id = p_world
      )
      when 'song' then exists (
        select 1 from public.songs t
        where t.id = p_id and t.world_id = p_world and t.deleted_at is null
      )
    end,
    false
  );
$$;

-- 3) Extend public.notifications (preserve existing rows and schema_v1 columns).
alter table public.notifications
  add column if not exists actor_id     uuid references public.profiles (id) on delete restrict,
  add column if not exists action       text not null default 'created',
  add column if not exists target_path  text,
  add column if not exists dedupe_key   text,
  add column if not exists visible_at   timestamptz not null default pg_catalog.now(),
  add column if not exists dismissed_at timestamptz;

-- Drop-if-exists + add CHECK constraints safely for idempotent review/re-apply on disposable DBs.
alter table public.notifications
  drop constraint if exists notifications_action_valid,
  drop constraint if exists notifications_title_len,
  drop constraint if exists notifications_body_len,
  drop constraint if exists notifications_dedupe_key_len,
  drop constraint if exists notifications_target_path_valid,
  drop constraint if exists notifications_check_target_path,
  drop constraint if exists notifications_destination_matches_ref,
  drop constraint if exists notifications_actor_not_recipient;

alter table public.notifications
  add constraint notifications_action_valid check (
    action in (
      'created',
      'shared',
      'achieved',
      'visited',
      'unlocked',
      'opened',
      'birthday_reveal',
      'milestone_reminder'
    )
  ),
  add constraint notifications_title_len check (
    char_length(btrim(title)) between 1 and 160
  ),
  add constraint notifications_body_len check (
    body is null or char_length(btrim(body)) between 1 and 280
  ),
  add constraint notifications_dedupe_key_len check (
    dedupe_key is null or char_length(btrim(dedupe_key)) between 1 and 200
  ),
  add constraint notifications_check_target_path check (
    target_path is null
    or target_path ~ '^/world/(letters(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|/handwritten)|memories/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|dreams|places/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|surprises|story/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|birthday)$'
  ),
  add constraint notifications_destination_matches_ref check (
    target_path is null
    or (reference_type is null and target_path = '/world/birthday')
    or (reference_type::text = 'letter'             and target_path = '/world/letters/'  || reference_id::text)
    or (reference_type::text = 'handwritten_letter' and target_path = '/world/letters/handwritten')
    or (reference_type::text = 'memory'             and target_path = '/world/memories/' || reference_id::text)
    or (reference_type::text = 'dream'              and target_path = '/world/dreams')
    or (reference_type::text = 'place'              and target_path = '/world/places/'   || reference_id::text)
    or (reference_type::text = 'surprise'           and target_path = '/world/surprises')
    or (reference_type::text = 'milestone'          and target_path = '/world/story/'    || reference_id::text)
  ),
  add constraint notifications_actor_not_recipient check (
    actor_id is null or actor_id <> recipient_id
  );

-- 4) Indexes for fast unread badges, live inbox listing, reference sync, and deduplication.
create unique index if not exists notifications_recipient_dedupe_uidx
  on public.notifications (recipient_id, dedupe_key)
  where dedupe_key is not null;

create index if not exists notifications_recipient_live_idx
  on public.notifications (recipient_id, created_at desc, id desc)
  where dismissed_at is null;

create index if not exists notifications_reference_idx
  on public.notifications (reference_type, reference_id)
  where reference_id is not null;

-- 5) Write-guard trigger: enforces world membership of recipient & actor and protects timestamps.
create or replace function private.guard_notification_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if not exists (
    select 1
    from public.couple_worlds w
    where w.id = new.world_id
      and new.recipient_id in (w.partner_one_id, w.partner_two_id)
  ) then
    raise exception 'Notification recipient must belong to the target world'
      using errcode = '23514';
  end if;

  if new.actor_id is not null and not exists (
    select 1
    from public.couple_worlds w
    where w.id = new.world_id
      and new.actor_id in (w.partner_one_id, w.partner_two_id)
  ) then
    raise exception 'Notification actor must belong to the target world'
      using errcode = '23514';
  end if;

  new.title := pg_catalog.btrim(new.title);
  if new.body is not null then
    new.body := nullif(pg_catalog.btrim(new.body), '');
  end if;
  if new.dedupe_key is not null then
    new.dedupe_key := nullif(pg_catalog.btrim(new.dedupe_key), '');
  end if;

  if tg_op = 'UPDATE' and uid is not null then
    -- Authenticated recipients cannot forge backdated read/dismiss timestamps or reset them back to NULL.
    if new.read_at is distinct from old.read_at then
      if old.read_at is not null then
        raise exception 'Existing read timestamp cannot be altered or cleared'
          using errcode = '42501';
      end if;
      new.read_at := pg_catalog.now();
    end if;

    if new.dismissed_at is distinct from old.dismissed_at then
      if old.dismissed_at is not null then
        raise exception 'Existing dismissed timestamp cannot be altered or cleared'
          using errcode = '42501';
      end if;
      new.dismissed_at := pg_catalog.now();
    end if;
  end if;

  return new;
end
$$;

alter function private.guard_notification_write() owner to postgres;

revoke all on function private.guard_notification_write()
  from public, anon, authenticated, service_role;

drop trigger if exists notifications_guard_write on public.notifications;
create trigger notifications_guard_write
  before insert or update on public.notifications
  for each row execute function private.guard_notification_write();

-- 6) Least-privilege grants & hardened RLS policies.
alter table public.notifications enable row level security;

revoke all on table public.notifications from public, anon, authenticated;

grant select on public.notifications to authenticated;
grant update (read_at, dismissed_at) on public.notifications to authenticated;

-- No permanent DELETE from clients or service_role by default; soft-dismiss via dismissed_at.
revoke delete on table public.notifications from service_role;
grant select, insert, update on table public.notifications to service_role;

-- Read policy: recipient only, world member, reveal time reached, and referenced record currently visible to recipient.
-- Note: dismissed_at is intentionally NOT excluded from SELECT RLS so UPDATE ... SET dismissed_at = now() RETURNING id works
-- cleanly; active inbox queries filter .is("dismissed_at", null).
drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and private.is_world_member(world_id)
    and visible_at <= pg_catalog.now()
    and (
      reference_type is null
      or private.can_see(reference_type, reference_id, world_id)
    )
  );

-- Update policy: recipient may mark visible notifications read/unread or soft-dismiss them.
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications
  for update to authenticated
  using (
    recipient_id = (select auth.uid())
    and private.is_world_member(world_id)
    and visible_at <= pg_catalog.now()
    and (
      reference_type is null
      or private.can_see(reference_type, reference_id, world_id)
    )
  )
  with check (
    recipient_id = (select auth.uid())
    and private.is_world_member(world_id)
  );
