-- Our Little World — Notifications V1 Phase 2 (Event Triggers & Birthday Schedule) Test Suite.
-- DRAFT. Run ONLY on a DISPOSABLE project/database AFTER applying 20261218231500_notifications_phase2_triggers.sql.
-- Never run against production.
--
-- HOW TO RUN:
--   Replace <WORLD_ID>, <PARTNER_ONE_ID>, and <PARTNER_TWO_ID> with real UUIDs in your disposable DB, then run:
--   psql "$DISPOSABLE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/notifications_phase2_triggers_test.sql
--
-- Runs all checks inside a sub-transaction that ALWAYS rolls back (SQLSTATE T0001), leaving zero test data behind.

create or replace function pg_temp.notif2_as(u uuid) returns void language plpgsql as $f$
begin
  reset role;
  if u is null then
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', 'anon', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', u::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;
  end if;
end $f$;

do $t$
declare
  w   uuid := '<WORLD_ID>';
  p1  uuid := '<PARTNER_ONE_ID>';
  p2  uuid := '<PARTNER_TWO_ID>';
  tag text := 'NP2TEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 24;

  new_u1     uuid := gen_random_uuid();
  new_u2     uuid := gen_random_uuid();
  new_world  uuid := gen_random_uuid();

  let_priv   uuid;
  let_shared uuid;
  let_p2     uuid;
  hw_empty   uuid;
  hw_multi   uuid;
  hw_del_par uuid;
  mem_priv   uuid;
  mem_shared uuid;
  drm_shared uuid;
  drm_priv   uuid;
  plc_shared uuid;
  plc_priv   uuid;
  surp_lock  uuid;
  surp_open  uuid;
  ms_priv    uuid;
  ms_shared  uuid;

  n_id       uuid;
  v_read_at  timestamptz;
  v_dismiss  timestamptz;
  v_title    text;
  v_body     text;
  v_actor    uuid;
  v_recip    uuid;
  v_action   text;
  v_vis_at   timestamptz;
  v_cnt      int;
  v_cnt2     int;
  v_ok       boolean;
  v_msg      text;
  v_res      jsonb := '{}'::jsonb;
  v_total    int;
  v_failed   int;
  v_failed_list text;
  v_leftover int;
begin
  if not exists (
    select 1 from public.couple_worlds c
    where c.id = w and p1 <> p2 and array[p1, p2] @> array[c.partner_one_id, c.partner_two_id]
  ) then
    raise exception using errcode = 'T0003',
      message = 'Test setup is wrong: replace <WORLD_ID>, <PARTNER_ONE_ID>, and <PARTNER_TWO_ID> with a real couple world and its two partners.';
  end if;

  begin
    ------------------------------------------------------------------ K: Security & Function Hardening
    reset role;
    -- K1: emit_partner_notification is SECURITY DEFINER and rejects self-target or cross-world target
    v_ok := true;
    begin
      perform private.emit_partner_notification(
        w, p1, p1, 'new_content'::public.notification_kind, 'created',
        tag || ' self target', null, null, null, null, tag || ':bad:self', now()
      );
      v_ok := false;
    exception when check_violation then null;
    end;
    begin
      perform private.emit_partner_notification(
        w, gen_random_uuid(), p1, 'new_content'::public.notification_kind, 'created',
        tag || ' cross world target', null, null, null, null, tag || ':bad:cross', now()
      );
      v_ok := false;
    exception when check_violation then null;
    end;
    v_res := v_res || jsonb_build_object(
      'K1 private.emit_partner_notification is SECURITY DEFINER and rejects self-target or cross-world target',
      (
        select prosecdef
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname = 'emit_partner_notification'
      ) = true and v_ok
    );

    -- K2: All 12 Phase 2 private functions match owner/search_path/ACL invariants and 8 expected triggers exist
    v_res := v_res || jsonb_build_object(
      'K2 all 12 Phase 2 private functions match owner/search_path/ACL invariants and 8 expected triggers exist',
      (
        select count(*) = 12
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private'
          and p.proname in (
            'resolve_other_partner',
            'resolve_partner_label',
            'emit_partner_notification',
            'tg_letters_notify',
            'tg_handwritten_letter_photos_notify',
            'tg_memories_notify',
            'tg_dreams_notify',
            'tg_places_notify',
            'tg_surprises_notify',
            'tg_milestones_notify',
            'schedule_birthday_notifications_for_world',
            'tg_couple_worlds_schedule_birthday'
          )
          and p.proowner = 'postgres'::regrole
          and (
            pg_catalog.array_to_string(p.proconfig, ',') = 'search_path=""'
            or pg_catalog.array_to_string(p.proconfig, ',') = 'search_path='
          )
          and not exists (
            select 1
            from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
            where x.grantee in (0, 'anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole)
              and x.privilege_type = 'EXECUTE'
          )
      )
      and (
        select count(*) = 8
        from pg_trigger tg
        where not tg.tgisinternal
          and tg.tgname in (
            'letters_notify_partner',
            'handwritten_letter_photos_notify_partner',
            'memories_notify_partner',
            'dreams_notify_partner',
            'places_notify_partner',
            'surprises_notify_partner',
            'milestones_notify_partner',
            'couple_worlds_schedule_birthday'
          )
      )
    );

    -- K3: Authenticated caller cannot invoke Phase 2 private functions directly
    perform pg_temp.notif2_as(p1);
    v_ok := true;
    begin
      perform private.emit_partner_notification(
        w, p2, p1, 'new_content'::public.notification_kind, 'created',
        tag || ' direct call', null, null, null, null, tag || ':bad:priv', now()
      );
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      perform private.schedule_birthday_notifications_for_world(w);
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    reset role;
    v_res := v_res || jsonb_build_object(
      'K3 authenticated users cannot call Phase 2 private helper functions directly',
      v_ok
    );

    -- Ensure canonical partner labels exist for w in this disposable test transaction
    insert into public.world_partner_identities (world_id, user_id, canonical_label)
    values (w, p1, 'Yashu'), (w, p2, 'Chandana')
    on conflict (world_id, user_id) do update set canonical_label = excluded.canonical_label;

    ------------------------------------------------------------------ E1: Digital Letters (both directions, private->shared, no overwrite on read/dismiss, soft-delete)
    perform pg_temp.notif2_as(p1);
    insert into public.letters (world_id, title, body, visibility, created_by)
      values (w, tag || ' Private letter', 'Keep secret', 'private', p1) returning id into let_priv;
    insert into public.letters (world_id, title, body, visibility, created_by)
      values (w, tag || ' Shared letter', 'Hello Chandana', 'shared', p1) returning id into let_shared;

    perform pg_temp.notif2_as(p2);
    insert into public.letters (world_id, title, body, visibility, created_by)
      values (w, tag || ' Letter from Chandana', 'Hello Yashu', 'shared', p2) returning id into let_p2;

    -- P2 sees only p1's shared letter notification (never let_priv); P1 sees p2's letter notification (equal directions)
    select count(*) into v_cnt from public.notifications where reference_id = let_priv;
    select id, actor_id, recipient_id, title, body into n_id, v_actor, v_recip, v_title, v_body
      from public.notifications where reference_id = let_shared;
    v_res := v_res || jsonb_build_object(
      'E1a private digital letter creates 0 notifications and shared letter notifies partner with canonical actor label',
      v_cnt = 0 and n_id is not null and v_actor = p1 and v_recip = p2 and v_title = 'Yashu wrote you a letter' and v_body = tag || ' Shared letter'
    );

    perform pg_temp.notif2_as(p1);
    select actor_id, recipient_id, title into v_actor, v_recip, v_title
      from public.notifications where reference_id = let_p2;
    v_res := v_res || jsonb_build_object(
      'E1b both partner directions emit symmetric letter notifications with canonical actor attribution',
      v_actor = p2 and v_recip = p1 and v_title = 'Chandana wrote you a letter'
    );

    -- Private -> shared transition creates exactly 1 notification; subsequent edits do not duplicate or overwrite read_at/dismissed_at
    insert into public.letters (world_id, title, body, visibility, created_by)
      values (w, tag || ' Flip letter', 'Body', 'private', p1);
    update public.letters set visibility = 'shared' where id = let_priv;

    perform pg_temp.notif2_as(p2);
    update public.notifications set read_at = now() where reference_id = let_shared returning read_at into v_read_at;
    update public.notifications set dismissed_at = now() where reference_id = let_shared returning dismissed_at into v_dismiss;
    select count(*) into v_cnt from public.notifications where reference_id = let_priv;

    perform pg_temp.notif2_as(p1);
    update public.letters set visibility = 'private' where id = let_shared;
    update public.letters set visibility = 'shared' where id = let_shared;
    update public.letters set title = tag || ' Shared letter edited' where id = let_shared;
    update public.letters set visibility = 'shared', title = tag || ' Flip letter v2' where id = let_priv;

    reset role;
    select count(*), count(*) filter (where read_at = v_read_at and dismissed_at = v_dismiss)
      into v_cnt2, v_cnt
      from public.notifications where reference_id = let_shared;
    v_res := v_res || jsonb_build_object(
      'E1c private->shared notifies once and repeat edits never duplicate or overwrite read_at/dismissed_at',
      v_cnt2 = 1 and v_cnt = 1 and (select count(*) from public.notifications where reference_id = let_priv) = 1
    );

    -- Soft delete hides notification immediately for recipient
    perform pg_temp.notif2_as(p1);
    update public.letters set deleted_at = now() where id = let_priv;
    perform pg_temp.notif2_as(p2);
    select count(*) into v_cnt from public.notifications where reference_id = let_priv;
    v_res := v_res || jsonb_build_object('E1d soft-deleted letter hides notification via RLS', v_cnt = 0);

    ------------------------------------------------------------------ E2: Handwritten Letters (first photo only, multi-photo dedupe, 0-photo/deleted parent silent)
    perform pg_temp.notif2_as(p1);
    insert into public.handwritten_letters (world_id, title, created_by)
      values (w, tag || ' Empty failed HW', p1) returning id into hw_empty;
    update public.handwritten_letters set deleted_at = now() where id = hw_empty;

    insert into public.handwritten_letters (world_id, title, created_by)
      values (w, tag || ' Multi-page HW', p1) returning id into hw_multi;
    insert into public.handwritten_letter_photos (handwritten_letter_id, world_id, storage_path, file_name, file_size, mime_type, uploaded_by)
      values
        (hw_multi, w, w::text || '/' || hw_multi::text || '/' || gen_random_uuid()::text || '.jpg', 'p1.jpg', 1000, 'image/jpeg', p1),
        (hw_multi, w, w::text || '/' || hw_multi::text || '/' || gen_random_uuid()::text || '.jpg', 'p2.jpg', 1000, 'image/jpeg', p1);

    -- Partner 2 later adding a photo to p1's existing letter also keeps the single deduped letter notification
    perform pg_temp.notif2_as(p2);
    insert into public.handwritten_letter_photos (handwritten_letter_id, world_id, storage_path, file_name, file_size, mime_type, uploaded_by)
      values (hw_multi, w, w::text || '/' || hw_multi::text || '/' || gen_random_uuid()::text || '.jpg', 'p3.jpg', 1000, 'image/jpeg', p2);

    -- Deleted parent + photo via privileged insert should produce 0 notifications
    reset role;
    insert into public.handwritten_letters (world_id, title, created_by, deleted_at)
      values (w, tag || ' Deleted parent HW', p1, now()) returning id into hw_del_par;
    insert into public.handwritten_letter_photos (handwritten_letter_id, world_id, storage_path, file_name, file_size, mime_type, uploaded_by)
      values (hw_del_par, w, w::text || '/' || hw_del_par::text || '/' || gen_random_uuid()::text || '.jpg', 'dead.jpg', 1000, 'image/jpeg', p1);

    select count(*) into v_cnt2 from public.notifications where reference_id in (hw_empty, hw_del_par);
    perform pg_temp.notif2_as(p2);
    select count(*) into v_cnt from public.notifications where reference_id = hw_multi and target_path = '/world/letters/handwritten';
    perform pg_temp.notif2_as(p1);
    v_res := v_res || jsonb_build_object(
      'E2 handwritten letters notify once across multiple photos and stay silent for 0-photo or deleted parents',
      v_cnt = 1 and v_cnt2 = 0 and (select count(*) from public.notifications where reference_id = hw_multi) = 0
    );

    -- Deleted handwritten letter hides its notification
    perform pg_temp.notif2_as(p1);
    update public.handwritten_letters set deleted_at = now() where id = hw_multi;
    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E2b soft-deleted handwritten letter hides its notification',
      (select count(*) from public.notifications where reference_id = hw_multi) = 0
    );

    ------------------------------------------------------------------ E3: Memories (shared creation, private->shared, soft delete)
    perform pg_temp.notif2_as(p2);
    insert into public.memories (world_id, title, memory_date, visibility, created_by)
      values (w, tag || ' Private mem', date '2026-12-10', 'private', p2) returning id into mem_priv;
    insert into public.memories (world_id, title, memory_date, visibility, created_by)
      values (w, tag || ' Shared mem', date '2026-12-10', 'shared', p2) returning id into mem_shared;
    update public.memories set visibility = 'shared' where id = mem_priv;

    perform pg_temp.notif2_as(p1);
    select count(*) into v_cnt from public.notifications where reference_id in (mem_priv, mem_shared);
    perform pg_temp.notif2_as(p2);
    update public.memories set deleted_at = now() where id = mem_shared;
    perform pg_temp.notif2_as(p1);
    select count(*) into v_cnt2 from public.notifications where reference_id = mem_shared;
    v_res := v_res || jsonb_build_object(
      'E3 memories notify on shared/flipped visibility and hide on soft delete',
      v_cnt = 2 and v_cnt2 = 0
    );

    ------------------------------------------------------------------ E4: Dreams (independent shared & achieved; private silent)
    perform pg_temp.notif2_as(p1);
    insert into public.dreams (world_id, title, status, visibility, created_by)
      values (w, tag || ' Shared dream', 'planned', 'shared', p1) returning id into drm_shared;
    insert into public.dreams (world_id, title, status, visibility, created_by)
      values (w, tag || ' Private dream', 'planned', 'private', p1) returning id into drm_priv;
    update public.dreams set status = 'achieved', completed_at = now() where id = drm_priv;
    update public.dreams set status = 'achieved', completed_at = now() where id = drm_shared;

    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E4 dream sharing and achievement emit two independent events and private dreams emit zero',
      (select count(*) from public.notifications where reference_id = drm_shared and action = 'created') = 1
      and (select count(*) from public.notifications where reference_id = drm_shared and action = 'achieved') = 1
      and (select count(*) from public.notifications where reference_id = drm_priv) = 0
    );

    -- Soft-deleting dream hides both notifications; reopening/re-achieving does not duplicate
    perform pg_temp.notif2_as(p1);
    update public.dreams set status = 'in_progress', completed_at = null where id = drm_shared;
    update public.dreams set status = 'achieved', completed_at = now() where id = drm_shared;
    update public.dreams set deleted_at = now() where id = drm_shared;
    perform pg_temp.notif2_as(p2);
    select count(*) into v_cnt from public.notifications where reference_id = drm_shared;
    reset role;
    select count(*) into v_cnt2 from public.notifications where reference_id = drm_shared;
    v_res := v_res || jsonb_build_object(
      'E4b dream re-achievement does not duplicate and soft-delete hides dream notifications',
      v_cnt = 0 and v_cnt2 = 2
    );

    ------------------------------------------------------------------ E5: Places (independent shared & visited; private silent)
    perform pg_temp.notif2_as(p1);
    insert into public.places (world_id, name, is_visited, visibility, created_by)
      values (w, tag || ' Shared place', false, 'shared', p1) returning id into plc_shared;
    insert into public.places (world_id, name, is_visited, visibility, created_by)
      values (w, tag || ' Private place', false, 'private', p1) returning id into plc_priv;
    update public.places set is_visited = true where id = plc_priv;
    update public.places set is_visited = true where id = plc_shared;

    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E5 place sharing and visited emit two independent events and private places emit zero',
      (select count(*) from public.notifications where reference_id = plc_shared and action = 'created') = 1
      and (select count(*) from public.notifications where reference_id = plc_shared and action = 'visited') = 1
      and (select count(*) from public.notifications where reference_id = plc_priv) = 0
    );

    perform pg_temp.notif2_as(p1);
    update public.places set deleted_at = now() where id = plc_shared;
    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E5b soft-deleted place hides both sharing and visited notifications',
      (select count(*) from public.notifications where reference_id = plc_shared) = 0
    );

    ------------------------------------------------------------------ E6: Surprises (no secret leakage, reschedule sync, creator notified on open, delete hides)
    perform pg_temp.notif2_as(p1);
    insert into public.surprises (world_id, title, content, created_by, recipient_id, unlock_at)
      values (w, tag || ' SECRET_TITLE', 'SECRET_BODY_DO_NOT_LEAK', p1, p2, now() + interval '5 days')
      returning id into surp_lock;

    reset role;
    select title, body, visible_at into v_title, v_body, v_vis_at
      from public.notifications where reference_id = surp_lock and recipient_id = p2;
    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E6a locked surprise notification contains neither secret title nor content and stays hidden before unlock_at',
      v_title is not null
      and v_title not like '%SECRET_TITLE%'
      and v_title not like '%SECRET_BODY%'
      and v_body is null
      and v_vis_at > now() + interval '4 days'
      and (select count(*) from public.notifications where reference_id = surp_lock) = 0
    );

    -- Reschedule to +2 days: visible_at moves to ~+2 days and remains hidden
    perform pg_temp.notif2_as(p1);
    update public.surprises set unlock_at = now() + interval '2 days' where id = surp_lock;
    reset role;
    select visible_at into v_vis_at from public.notifications where reference_id = surp_lock and recipient_id = p2;
    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E6b rescheduling locked surprise updates visible_at without revealing notification early',
      v_vis_at < now() + interval '3 days'
      and v_vis_at > now() + interval '1 day'
      and (select count(*) from public.notifications where reference_id = surp_lock) = 0
    );

    -- Creator unlocks immediately (unlock_at = null): recipient notification becomes visible; opening notifies creator
    perform pg_temp.notif2_as(p1);
    update public.surprises set unlock_at = null where id = surp_lock;
    perform pg_temp.notif2_as(p2);
    select count(*) into v_cnt from public.notifications where reference_id = surp_lock;
    update public.surprises set opened_at = now() where id = surp_lock;

    perform pg_temp.notif2_as(p1);
    select action, actor_id, recipient_id, title into v_action, v_actor, v_recip, v_title
      from public.notifications where reference_id = surp_lock and recipient_id = p1;
    v_res := v_res || jsonb_build_object(
      'E6c unlocking reveals recipient notification and opening surprise notifies creator',
      v_cnt = 1 and v_action = 'opened' and v_actor = p2 and v_recip = p1 and v_title = 'Chandana opened your surprise'
    );

    -- Immediate surprise soft-delete hides notifications
    insert into public.surprises (world_id, title, content, created_by, recipient_id, unlock_at)
      values (w, tag || ' Open surprise', 'Visible note', p1, p2, null) returning id into surp_open;
    perform pg_temp.notif2_as(p2);
    v_cnt := (select count(*) from public.notifications where reference_id = surp_open);
    perform pg_temp.notif2_as(p1);
    update public.surprises set deleted_at = now() where id = surp_open;
    perform pg_temp.notif2_as(p2);
    v_res := v_res || jsonb_build_object(
      'E6d immediate surprise notifies recipient and disappears when creator soft-deletes',
      v_cnt = 1 and (select count(*) from public.notifications where reference_id = surp_open) = 0
    );

    ------------------------------------------------------------------ E7: Our Story Milestones (no deleted_at assumption)
    perform pg_temp.notif2_as(p2);
    insert into public.milestones (world_id, title, milestone_date, visibility, created_by)
      values (w, tag || ' Priv ms', date '2026-12-10', 'private', p2) returning id into ms_priv;
    insert into public.milestones (world_id, title, milestone_date, visibility, created_by)
      values (w, tag || ' Shared ms', date '2026-12-15', 'shared', p2) returning id into ms_shared;
    update public.milestones set visibility = 'shared' where id = ms_priv;

    perform pg_temp.notif2_as(p1);
    v_res := v_res || jsonb_build_object(
      'E7 shared and private->shared milestones notify partner with /world/story/<id> destination',
      (select count(*) from public.notifications where reference_id = ms_shared and target_path = '/world/story/' || ms_shared::text) = 1
      and (select count(*) from public.notifications where reference_id = ms_priv and target_path = '/world/story/' || ms_priv::text) = 1
    );

    ------------------------------------------------------------------ E8: Birthday Scheduled Reveal (both partners, no duplicates, IST midnight)
    reset role;
    insert into auth.users (id, aud, role, email) values
      (new_u1, 'authenticated', 'authenticated', tag || '-b1@example.test'),
      (new_u2, 'authenticated', 'authenticated', tag || '-b2@example.test');
    insert into public.profiles (id, display_name) values
      (new_u1, tag || '-B1'),
      (new_u2, tag || '-B2');
    insert into public.couple_worlds (id, name, partner_one_id, partner_two_id)
      values (new_world, tag || ' Birthday World', new_u1, new_u2);

    -- Re-run scheduler idempotently to confirm zero duplicates
    perform private.schedule_birthday_notifications_for_world(new_world);

    select count(*), count(distinct recipient_id)
      into v_cnt, v_cnt2
      from public.notifications
      where world_id = new_world
        and action = 'birthday_reveal'
        and target_path = '/world/birthday'
        and visible_at = timestamptz '2026-12-19 00:00:00+05:30'
        and dedupe_key = 'birthday:reveal:2026-12-19'
        and actor_id is null
        and reference_type is null
        and reference_id is null;

    perform pg_temp.notif2_as(new_u1);
    v_ok := ((now() >= timestamptz '2026-12-19 00:00:00+05:30') = (
      (select count(*) from public.notifications where world_id = new_world and action = 'birthday_reveal') = 1
    ));

    v_res := v_res || jsonb_build_object(
      'E8 birthday notifications scheduled once per partner for 2026-12-19 00:00 IST with /world/birthday and hidden until unlock',
      v_cnt = 2 and v_cnt2 = 2 and v_ok
    );

    ------------------------------------------------------------------ G: Phase 1 Guard & Privilege Invariants Preserved
    perform pg_temp.notif2_as(p2);
    v_ok := true;
    begin
      update public.notifications set visible_at = now() where reference_id = surp_lock;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.notifications set title = 'Hijacked' where reference_id = let_shared;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.notifications (world_id, recipient_id, type, title) values (w, p1, 'new_content', tag || ' client insert');
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.notifications where recipient_id = p2;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    v_res := v_res || jsonb_build_object(
      'G1 Phase 1 write protections and grants remain strictly enforced alongside Phase 2 triggers',
      v_ok
    );

    raise exception using errcode = 'T0001', message = 'forced rollback';
  exception when sqlstate 'T0001' then
    null;
  end;

  ------------------------------------------------------------------ Z: Rollback Residue Checks
  reset role;
  select count(*) into v_leftover
  from public.notifications
  where body like tag || '%' or title like tag || '%' or world_id = new_world
     or reference_id in (let_priv, let_shared, let_p2, hw_empty, hw_multi, hw_del_par, mem_priv, mem_shared, drm_shared, drm_priv, plc_shared, plc_priv, surp_lock, surp_open, ms_priv, ms_shared);
  v_res := v_res || jsonb_build_object('Z1 rollback left zero test notifications behind', v_leftover = 0);

  select count(*) into v_leftover from public.couple_worlds where id = new_world or name like tag || '%';
  v_res := v_res || jsonb_build_object('Z2 rollback left zero test worlds or profiles behind', v_leftover = 0 and not exists (select 1 from auth.users where id in (new_u1, new_u2)));

  select count(*) into v_leftover
  from (
    select id from public.letters where title like tag || '%'
    union all select id from public.handwritten_letters where title like tag || '%'
    union all select id from public.memories where title like tag || '%'
    union all select id from public.dreams where title like tag || '%'
    union all select id from public.places where name like tag || '%'
    union all select id from public.surprises where title like tag || '%'
    union all select id from public.milestones where title like tag || '%'
  ) leftover_sources;
  v_res := v_res || jsonb_build_object('Z3 rollback left zero test source records behind', v_leftover = 0);

  select count(*), count(*) filter (where not value::boolean), string_agg(key, '; ') filter (where not value::boolean)
  into v_total, v_failed, v_failed_list
  from jsonb_each_text(v_res);

  if v_total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('NOTIFICATIONS PHASE 2 TRIGGERS TEST FAILED: expected %s assertions but ran %s (a check was skipped or duplicated)', expected_checks, v_total);
  end if;
  if v_failed > 0 then
    raise exception using errcode = 'T0002',
      message = format('NOTIFICATIONS PHASE 2 TRIGGERS TEST FAILED: %s of %s assertions failed: %s', v_failed, v_total, v_failed_list);
  end if;

  raise notice 'NOTIFICATIONS PHASE 2 TRIGGERS TEST PASSED: % of % assertions', v_total - v_failed, v_total;
end
$t$;

select 'PASSED' as notifications_phase2_triggers_test;
