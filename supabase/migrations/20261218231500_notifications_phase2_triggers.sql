-- Our Little World — Notifications V1 (Phase 2: Database Event Triggers & Birthday Schedule).
-- Additive migration depending on 20261218223000_notifications_v1.sql.
-- Preserves all Phase 1 RLS policies, column grants, write-guard triggers, and unrelated tables.

-- 1) Partner & canonical label helpers (never trust editable profiles.display_name).
create or replace function private.resolve_other_partner(
  p_world_id uuid,
  p_actor_id uuid
) returns uuid
language sql
stable
set search_path = ''
as $$
  select case
    when w.partner_one_id = p_actor_id then w.partner_two_id
    when w.partner_two_id = p_actor_id then w.partner_one_id
  end
  from public.couple_worlds w
  where w.id = p_world_id;
$$;

alter function private.resolve_other_partner(uuid, uuid) owner to postgres;

revoke all on function private.resolve_other_partner(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function private.resolve_partner_label(
  p_world_id uuid,
  p_user_id uuid
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select wpi.canonical_label
      from public.world_partner_identities wpi
      where wpi.world_id = p_world_id
        and wpi.user_id = p_user_id
    ),
    'Partner'
  );
$$;

alter function private.resolve_partner_label(uuid, uuid) owner to postgres;

revoke all on function private.resolve_partner_label(uuid, uuid)
  from public, anon, authenticated, service_role;

-- 2) Atomic, deduplicated partner notification emitter.
--    SECURITY DEFINER because authenticated clients intentionally lack INSERT on public.notifications.
create or replace function private.emit_partner_notification(
  p_world_id       uuid,
  p_recipient_id   uuid,
  p_actor_id       uuid,
  p_type           public.notification_kind,
  p_action         text,
  p_title          text,
  p_body           text,
  p_reference_type public.content_kind,
  p_reference_id   uuid,
  p_target_path    text,
  p_dedupe_key     text,
  p_visible_at     timestamptz default pg_catalog.now()
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_body  text;
begin
  if p_world_id is null or p_recipient_id is null then
    raise exception 'Notification world_id and recipient_id are required'
      using errcode = '23514';
  end if;

  -- Strictly bind recipient (and actor, when present) to opposite partners of the same couple world.
  if not exists (
    select 1
    from public.couple_worlds w
    where w.id = p_world_id
      and p_recipient_id in (w.partner_one_id, w.partner_two_id)
      and (
        p_actor_id is null
        or (
          p_actor_id in (w.partner_one_id, w.partner_two_id)
          and p_actor_id <> p_recipient_id
        )
      )
  ) then
    raise exception 'Notification target does not match partners in target world'
      using errcode = '23514';
  end if;

  v_title := left(nullif(pg_catalog.btrim(p_title), ''), 160);
  if v_title is null then
    raise exception 'Notification title must not be empty'
      using errcode = '23514';
  end if;

  v_body := case
    when p_body is null then null
    else left(nullif(pg_catalog.btrim(p_body), ''), 280)
  end;

  insert into public.notifications (
    world_id,
    recipient_id,
    actor_id,
    type,
    action,
    title,
    body,
    reference_type,
    reference_id,
    target_path,
    dedupe_key,
    visible_at
  )
  values (
    p_world_id,
    p_recipient_id,
    p_actor_id,
    p_type,
    p_action,
    v_title,
    v_body,
    p_reference_type,
    p_reference_id,
    p_target_path,
    p_dedupe_key,
    coalesce(p_visible_at, pg_catalog.now())
  )
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
end
$$;

alter function private.emit_partner_notification(
  uuid, uuid, uuid, public.notification_kind, text, text, text, public.content_kind, uuid, text, text, timestamptz
) owner to postgres;

revoke all on function private.emit_partner_notification(
  uuid, uuid, uuid, public.notification_kind, text, text, text, public.content_kind, uuid, text, text, timestamptz
) from public, anon, authenticated, service_role;

-- 3) Event Source 1: Digital Letters (shared creation or private -> shared transition; never private).
create or replace function private.tg_letters_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.visibility = 'shared'
     and new.deleted_at is null
     and (tg_op = 'INSERT' or old.visibility is distinct from 'shared') then
    v_recipient_id := private.resolve_other_partner(new.world_id, new.created_by);
    if v_recipient_id is not null then
      v_actor_label := private.resolve_partner_label(new.world_id, new.created_by);
      perform private.emit_partner_notification(
        new.world_id,
        v_recipient_id,
        new.created_by,
        'new_content'::public.notification_kind,
        case when tg_op = 'INSERT' then 'created' else 'shared' end,
        case
          when tg_op = 'INSERT' then v_actor_label || ' wrote you a letter'
          else v_actor_label || ' shared a letter'
        end,
        new.title,
        'letter'::public.content_kind,
        new.id,
        '/world/letters/' || new.id::text,
        'letter:shared:' || new.id::text,
        pg_catalog.now()
      );
    end if;
  end if;
  return null;
end
$$;

alter function private.tg_letters_notify() owner to postgres;
revoke all on function private.tg_letters_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists letters_notify_partner on public.letters;
create trigger letters_notify_partner
  after insert or update on public.letters
  for each row execute function private.tg_letters_notify();

-- 4) Event Source 2: Handwritten Letters (fires once on first live photo insertion for live parent).
create or replace function private.tg_handwritten_letter_photos_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_letter       record;
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.deleted_at is not null then
    return null;
  end if;

  select l.id, l.world_id, l.created_by, l.title, l.deleted_at
  into v_letter
  from public.handwritten_letters l
  where l.id = new.handwritten_letter_id
    and l.world_id = new.world_id;

  if v_letter.id is null or v_letter.deleted_at is not null then
    return null;
  end if;

  v_recipient_id := private.resolve_other_partner(v_letter.world_id, v_letter.created_by);
  if v_recipient_id is not null then
    v_actor_label := private.resolve_partner_label(v_letter.world_id, v_letter.created_by);
    perform private.emit_partner_notification(
      v_letter.world_id,
      v_recipient_id,
      v_letter.created_by,
      'new_content'::public.notification_kind,
      'created',
      v_actor_label || ' added a handwritten letter',
      v_letter.title,
      'handwritten_letter'::public.content_kind,
      v_letter.id,
      '/world/letters/handwritten',
      'handwritten_letter:created:' || v_letter.id::text,
      pg_catalog.now()
    );
  end if;
  return null;
end
$$;

alter function private.tg_handwritten_letter_photos_notify() owner to postgres;
revoke all on function private.tg_handwritten_letter_photos_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists handwritten_letter_photos_notify_partner on public.handwritten_letter_photos;
create trigger handwritten_letter_photos_notify_partner
  after insert on public.handwritten_letter_photos
  for each row execute function private.tg_handwritten_letter_photos_notify();

-- 5) Event Source 3: Memories (shared creation or private -> shared transition).
create or replace function private.tg_memories_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.visibility = 'shared'
     and new.deleted_at is null
     and (tg_op = 'INSERT' or old.visibility is distinct from 'shared') then
    v_recipient_id := private.resolve_other_partner(new.world_id, new.created_by);
    if v_recipient_id is not null then
      v_actor_label := private.resolve_partner_label(new.world_id, new.created_by);
      perform private.emit_partner_notification(
        new.world_id,
        v_recipient_id,
        new.created_by,
        'new_content'::public.notification_kind,
        case when tg_op = 'INSERT' then 'created' else 'shared' end,
        case
          when tg_op = 'INSERT' then v_actor_label || ' added a memory'
          else v_actor_label || ' shared a memory'
        end,
        new.title,
        'memory'::public.content_kind,
        new.id,
        '/world/memories/' || new.id::text,
        'memory:shared:' || new.id::text,
        pg_catalog.now()
      );
    end if;
  end if;
  return null;
end
$$;

alter function private.tg_memories_notify() owner to postgres;
revoke all on function private.tg_memories_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists memories_notify_partner on public.memories;
create trigger memories_notify_partner
  after insert or update on public.memories
  for each row execute function private.tg_memories_notify();

-- 6) Event Source 4: Dreams (independent shared and achieved events; private dreams never notify).
create or replace function private.tg_dreams_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.visibility = 'shared' and new.deleted_at is null then
    v_recipient_id := private.resolve_other_partner(new.world_id, new.created_by);
    if v_recipient_id is not null then
      v_actor_label := private.resolve_partner_label(new.world_id, new.created_by);

      if (tg_op = 'INSERT' or old.visibility is distinct from 'shared')
         and new.status <> 'achieved' then
        perform private.emit_partner_notification(
          new.world_id,
          v_recipient_id,
          new.created_by,
          'new_content'::public.notification_kind,
          case when tg_op = 'INSERT' then 'created' else 'shared' end,
          case
            when tg_op = 'INSERT' then v_actor_label || ' added a dream'
            else v_actor_label || ' shared a dream'
          end,
          new.title,
          'dream'::public.content_kind,
          new.id,
          '/world/dreams',
          'dream:shared:' || new.id::text,
          pg_catalog.now()
        );
      end if;

      if new.status = 'achieved'
         and (
           tg_op = 'INSERT'
           or old.status is distinct from 'achieved'
           or old.visibility is distinct from 'shared'
         ) then
        perform private.emit_partner_notification(
          new.world_id,
          v_recipient_id,
          new.created_by,
          'new_content'::public.notification_kind,
          'achieved',
          v_actor_label || ' completed a dream',
          new.title,
          'dream'::public.content_kind,
          new.id,
          '/world/dreams',
          'dream:achieved:' || new.id::text,
          pg_catalog.now()
        );
      end if;
    end if;
  end if;
  return null;
end
$$;

alter function private.tg_dreams_notify() owner to postgres;
revoke all on function private.tg_dreams_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists dreams_notify_partner on public.dreams;
create trigger dreams_notify_partner
  after insert or update on public.dreams
  for each row execute function private.tg_dreams_notify();

-- 7) Event Source 5: Places (independent shared and visited events; private places never notify).
create or replace function private.tg_places_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.visibility = 'shared' and new.deleted_at is null then
    v_recipient_id := private.resolve_other_partner(new.world_id, new.created_by);
    if v_recipient_id is not null then
      v_actor_label := private.resolve_partner_label(new.world_id, new.created_by);

      if (tg_op = 'INSERT' or old.visibility is distinct from 'shared')
         and new.is_visited = false then
        perform private.emit_partner_notification(
          new.world_id,
          v_recipient_id,
          new.created_by,
          'new_content'::public.notification_kind,
          case when tg_op = 'INSERT' then 'created' else 'shared' end,
          case
            when tg_op = 'INSERT' then v_actor_label || ' added a place'
            else v_actor_label || ' shared a place'
          end,
          new.name,
          'place'::public.content_kind,
          new.id,
          '/world/places/' || new.id::text,
          'place:shared:' || new.id::text,
          pg_catalog.now()
        );
      end if;

      if new.is_visited = true
         and (
           tg_op = 'INSERT'
           or old.is_visited is distinct from true
           or old.visibility is distinct from 'shared'
         ) then
        perform private.emit_partner_notification(
          new.world_id,
          v_recipient_id,
          new.created_by,
          'new_content'::public.notification_kind,
          'visited',
          v_actor_label || ' marked a place visited',
          new.name,
          'place'::public.content_kind,
          new.id,
          '/world/places/' || new.id::text,
          'place:visited:' || new.id::text,
          pg_catalog.now()
        );
      end if;
    end if;
  end if;
  return null;
end
$$;

alter function private.tg_places_notify() owner to postgres;
revoke all on function private.tg_places_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists places_notify_partner on public.places;
create trigger places_notify_partner
  after insert or update on public.places
  for each row execute function private.tg_places_notify();

-- 8) Event Source 6: Surprises
--    - Recipient notification hides title & content while unlock_at is in the future.
--    - Rescheduling unlock_at updates visible_at (and privacy state) without touching read_at/dismissed_at.
--    - Opening the surprise notifies the creator.
create or replace function private.tg_surprises_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected_recipient uuid;
  v_creator_label      text;
  v_opener_label       text;
  v_is_locked          boolean;
begin
  if new.deleted_at is not null then
    return null;
  end if;

  v_expected_recipient := private.resolve_other_partner(new.world_id, new.created_by);
  if v_expected_recipient is null or new.recipient_id <> v_expected_recipient then
    return null;
  end if;

  v_is_locked := (new.unlock_at is not null and new.unlock_at > pg_catalog.now());

  if tg_op = 'INSERT' then
    v_creator_label := private.resolve_partner_label(new.world_id, new.created_by);
    perform private.emit_partner_notification(
      new.world_id,
      new.recipient_id,
      new.created_by,
      case
        when v_is_locked then 'surprise_unlocked'::public.notification_kind
        else 'new_content'::public.notification_kind
      end,
      case when v_is_locked then 'unlocked' else 'created' end,
      case
        when v_is_locked then v_creator_label || ' prepared a surprise for you'
        else v_creator_label || ' left a surprise for you'
      end,
      case
        when v_is_locked then null
        else new.title
      end,
      'surprise'::public.content_kind,
      new.id,
      '/world/surprises',
      'surprise:recipient:' || new.id::text,
      coalesce(new.unlock_at, pg_catalog.now())
    );
    return null;
  end if;

  -- Keep recipient visibility synchronized if creator reschedules unlock_at before opening.
  if new.opened_at is null and new.unlock_at is distinct from old.unlock_at then
    v_creator_label := private.resolve_partner_label(new.world_id, new.created_by);
    update public.notifications n
    set visible_at = coalesce(new.unlock_at, pg_catalog.now()),
        type = case
          when v_is_locked then 'surprise_unlocked'::public.notification_kind
          else 'new_content'::public.notification_kind
        end,
        action = case when v_is_locked then 'unlocked' else 'created' end,
        title = left(
          case
            when v_is_locked then v_creator_label || ' prepared a surprise for you'
            else v_creator_label || ' left a surprise for you'
          end,
          160
        ),
        body = case
          when v_is_locked then null
          else left(nullif(pg_catalog.btrim(new.title), ''), 280)
        end
    where n.world_id = new.world_id
      and n.recipient_id = new.recipient_id
      and n.dedupe_key = 'surprise:recipient:' || new.id::text;
  end if;

  -- Notify creator once when recipient unwraps the surprise.
  if old.opened_at is null and new.opened_at is not null then
    v_opener_label := private.resolve_partner_label(new.world_id, new.recipient_id);
    perform private.emit_partner_notification(
      new.world_id,
      new.created_by,
      new.recipient_id,
      'new_content'::public.notification_kind,
      'opened',
      v_opener_label || ' opened your surprise',
      new.title,
      'surprise'::public.content_kind,
      new.id,
      '/world/surprises',
      'surprise:opened:' || new.id::text,
      new.opened_at
    );
  end if;

  return null;
end
$$;

alter function private.tg_surprises_notify() owner to postgres;
revoke all on function private.tg_surprises_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists surprises_notify_partner on public.surprises;
create trigger surprises_notify_partner
  after insert or update on public.surprises
  for each row execute function private.tg_surprises_notify();

-- 9) Event Source 7: Our Story Milestones (no deleted_at column on public.milestones).
create or replace function private.tg_milestones_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_actor_label  text;
begin
  if new.visibility = 'shared'
     and (tg_op = 'INSERT' or old.visibility is distinct from 'shared') then
    v_recipient_id := private.resolve_other_partner(new.world_id, new.created_by);
    if v_recipient_id is not null then
      v_actor_label := private.resolve_partner_label(new.world_id, new.created_by);
      perform private.emit_partner_notification(
        new.world_id,
        v_recipient_id,
        new.created_by,
        'milestone_reminder'::public.notification_kind,
        case when tg_op = 'INSERT' then 'created' else 'shared' end,
        case
          when tg_op = 'INSERT' then v_actor_label || ' marked a milestone'
          else v_actor_label || ' shared a milestone'
        end,
        new.title,
        'milestone'::public.content_kind,
        new.id,
        '/world/story/' || new.id::text,
        'milestone:shared:' || new.id::text,
        pg_catalog.now()
      );
    end if;
  end if;
  return null;
end
$$;

alter function private.tg_milestones_notify() owner to postgres;
revoke all on function private.tg_milestones_notify()
  from public, anon, authenticated, service_role;

drop trigger if exists milestones_notify_partner on public.milestones;
create trigger milestones_notify_partner
  after insert or update on public.milestones
  for each row execute function private.tg_milestones_notify();

-- 10) Scheduled Birthday reveal notifications (2026-12-19 00:00:00 Asia/Kolkata = 2026-12-18 18:30:00+00).
--     Resolved dynamically from public.couple_worlds without hardcoding any world or user UUID.
create or replace function private.schedule_birthday_notifications_for_world(
  p_world_id uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_world record;
begin
  select w.id, w.partner_one_id, w.partner_two_id
  into v_world
  from public.couple_worlds w
  where w.id = p_world_id;

  if v_world.id is null then
    return;
  end if;

  perform private.emit_partner_notification(
    v_world.id,
    v_world.partner_one_id,
    null,
    'milestone_reminder'::public.notification_kind,
    'birthday_reveal',
    'A birthday chapter awaits',
    'December 19 has arrived in Our Little World.',
    null,
    null,
    '/world/birthday',
    'birthday:reveal:2026-12-19',
    timestamptz '2026-12-19 00:00:00+05:30'
  );

  perform private.emit_partner_notification(
    v_world.id,
    v_world.partner_two_id,
    null,
    'milestone_reminder'::public.notification_kind,
    'birthday_reveal',
    'A birthday chapter awaits',
    'December 19 has arrived in Our Little World.',
    null,
    null,
    '/world/birthday',
    'birthday:reveal:2026-12-19',
    timestamptz '2026-12-19 00:00:00+05:30'
  );
end
$$;

alter function private.schedule_birthday_notifications_for_world(uuid) owner to postgres;
revoke all on function private.schedule_birthday_notifications_for_world(uuid)
  from public, anon, authenticated, service_role;

create or replace function private.tg_couple_worlds_schedule_birthday()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.schedule_birthday_notifications_for_world(new.id);
  return null;
end
$$;

alter function private.tg_couple_worlds_schedule_birthday() owner to postgres;
revoke all on function private.tg_couple_worlds_schedule_birthday()
  from public, anon, authenticated, service_role;

drop trigger if exists couple_worlds_schedule_birthday on public.couple_worlds;
create trigger couple_worlds_schedule_birthday
  after insert on public.couple_worlds
  for each row execute function private.tg_couple_worlds_schedule_birthday();

-- Backfill existing worlds idempotently.
select private.schedule_birthday_notifications_for_world(w.id)
from public.couple_worlds w;
