-- Our Little World — Notifications V1 Security, RLS, Constraint & Deduplication Test.
-- DRAFT. Run ONLY on a DISPOSABLE project/database AFTER applying 20261218223000_notifications_v1.sql.
-- Never run against production.
--
-- HOW TO RUN:
--   Replace <WORLD_ID>, <PARTNER_ONE_ID>, and <PARTNER_TWO_ID> with real UUIDs in your disposable DB, then run:
--   psql "$DISPOSABLE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/notifications_v1_test.sql
--
-- Runs all checks inside a sub-transaction that ALWAYS rolls back (SQLSTATE T0001), leaving zero test data behind.

create or replace function pg_temp.notif_as(u uuid) returns void language plpgsql as $f$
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
  tag text := 'NOTIFTEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 36;

  stranger    uuid := gen_random_uuid();
  other_world uuid;
  other_u1    uuid;
  other_u2    uuid;

  mem_shared uuid;
  mem_priv   uuid;
  let_shared uuid;
  hw_live    uuid;
  hw_photo   uuid;
  dream_id   uuid;
  place_id   uuid;
  ms_id      uuid;
  surp_open  uuid;
  surp_lock  uuid;

  n_p1_mem   uuid;
  n_p1_hw    uuid;
  n_p2_let   uuid;
  n_p2_dream uuid;
  n_p1_lock  uuid;
  n_p1_priv  uuid;
  n_p2_bday  uuid;
  n_p1_ms    uuid;

  v_rat1 timestamptz;
  v_rat2 timestamptz;
  v_dis1 timestamptz;
  v_cnt  int;
  v_cnt2 int;
  v_ok   boolean;
  v_msg  text;
  v_res  jsonb := '{}'::jsonb;
  v_total int;
  v_failed int;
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
    ------------------------------------------------------------------ K: Schema, ACL, Policies & Trigger Security
    reset role;
    v_res := v_res || jsonb_build_object(
      'K1 RLS enabled on public.notifications',
      (select relrowsecurity from pg_class where oid = 'public.notifications'::regclass) = true
    );

    v_res := v_res || jsonb_build_object(
      'K2 PUBLIC and anon hold zero privileges on public.notifications',
      not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.notifications'::regclass and x.grantee in (0, 'anon'::regrole)
      ) and not exists (
        select 1 from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid = 'public.notifications'::regclass and x.grantee in (0, 'anon'::regrole)
      )
    );

    v_res := v_res || jsonb_build_object(
      'K3 authenticated holds table-level SELECT only and column UPDATE(dismissed_at, read_at) only',
      (
        select coalesce(string_agg(distinct x.privilege_type, ',' order by x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.notifications'::regclass and x.grantee = 'authenticated'::regrole
      ) = 'SELECT'
      and (
        select coalesce(string_agg(x.privilege_type || '(' || a.attname || ')', ',' order by x.privilege_type, a.attname), '')
        from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid = 'public.notifications'::regclass and x.grantee = 'authenticated'::regrole
      ) = 'UPDATE(dismissed_at),UPDATE(read_at)'
    );

    v_res := v_res || jsonb_build_object(
      'K4 public.notifications exposes only notifications_select and notifications_update policies',
      (
        select string_agg(policyname || ':' || cmd, ',' order by policyname)
        from pg_policies
        where schemaname = 'public' and tablename = 'notifications'
      ) = 'notifications_select:SELECT,notifications_update:UPDATE'
    );

    v_res := v_res || jsonb_build_object(
      'K5 private.guard_notification_write() denies EXECUTE to PUBLIC, anon, and authenticated',
      not exists (
        select 1
        from pg_catalog.pg_proc p,
          lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
        where p.oid = 'private.guard_notification_write()'::regprocedure
          and x.grantee = 0
          and x.privilege_type = 'EXECUTE'
      )
      and not has_function_privilege('anon', 'private.guard_notification_write()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'private.guard_notification_write()', 'EXECUTE')
    );

    v_res := v_res || jsonb_build_object(
      'K6 content_kind supports handwritten_letter and dedupe/live indexes exist',
      exists (
        select 1 from pg_enum e
        where e.enumtypid = 'public.content_kind'::regtype
          and e.enumlabel = 'handwritten_letter'
      )
      and exists (
        select 1 from pg_indexes
        where schemaname = 'public' and tablename = 'notifications'
          and indexname = 'notifications_recipient_dedupe_uidx'
      )
      and exists (
        select 1 from pg_indexes
        where schemaname = 'public' and tablename = 'notifications'
          and indexname = 'notifications_recipient_live_idx'
      )
    );

    v_res := v_res || jsonb_build_object(
      'K7 service_role cannot DELETE public.notifications permanently',
      not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.notifications'::regclass
          and x.grantee = 'service_role'::regrole
          and x.privilege_type = 'DELETE'
      )
    );

    ------------------------------------------------------------------ Fixture setup (disposable second world + source rows)
    other_u1 := gen_random_uuid();
    other_u2 := gen_random_uuid();
    other_world := gen_random_uuid();

    insert into auth.users (id, aud, role, email) values
      (stranger, 'authenticated', 'authenticated', tag || '-stranger@example.test'),
      (other_u1, 'authenticated', 'authenticated', tag || '-u1@example.test'),
      (other_u2, 'authenticated', 'authenticated', tag || '-u2@example.test');
    insert into public.profiles (id, display_name) values
      (stranger, tag || '-stranger'),
      (other_u1, tag || '-u1'),
      (other_u2, tag || '-u2');
    insert into public.couple_worlds (id, name, partner_one_id, partner_two_id) values
      (other_world, tag || '-other-world', other_u1, other_u2);

    -- Partner 2 (Chandana) creates shared + private items in w
    perform pg_temp.notif_as(p2);
    insert into public.memories (world_id, title, memory_date, visibility, created_by)
      values (w, tag || ' Shared memory', date '2026-12-10', 'shared', p2) returning id into mem_shared;
    insert into public.memories (world_id, title, memory_date, visibility, created_by)
      values (w, tag || ' Private memory', date '2026-12-10', 'private', p2) returning id into mem_priv;
    insert into public.handwritten_letters (world_id, title, created_by)
      values (w, tag || ' HW letter', p2) returning id into hw_live;
    insert into public.handwritten_letter_photos (handwritten_letter_id, world_id, storage_path, file_name, file_size, mime_type, uploaded_by)
      values (hw_live, w, w::text || '/' || hw_live::text || '/' || gen_random_uuid()::text || '.png', 'page1.png', 1024, 'image/png', p2)
      returning id into hw_photo;
    insert into public.milestones (world_id, title, milestone_date, visibility, created_by)
      values (w, tag || ' Milestone', date '2026-12-15', 'shared', p2) returning id into ms_id;
    insert into public.surprises (world_id, title, content, created_by, recipient_id, unlock_at)
      values (w, tag || ' Open surprise', 'Unlocked message', p2, p1, null) returning id into surp_open;
    insert into public.surprises (world_id, title, content, created_by, recipient_id, unlock_at)
      values (w, tag || ' Future surprise', 'Secret until unlock', p2, p1, now() + interval '3 days') returning id into surp_lock;

    -- Partner 1 (Yashu) creates shared items for Partner 2 (Chandana)
    perform pg_temp.notif_as(p1);
    insert into public.letters (world_id, title, body, visibility, created_by)
      values (w, tag || ' Shared letter', 'Letter body for Chandana', 'shared', p1) returning id into let_shared;
    insert into public.dreams (world_id, title, status, completed_at, visibility, created_by)
      values (w, tag || ' Shared dream', 'achieved', now(), 'shared', p1) returning id into dream_id;
    insert into public.places (world_id, name, is_visited, visit_date, visibility, created_by)
      values (w, tag || ' Shared place', true, date '2026-12-11', 'shared', p1) returning id into place_id;

    reset role;

    ------------------------------------------------------------------ C: Destination Validation, Recipient Guard & Deduplication
    -- C1: External or malformed target_path rejected by notifications_check_target_path
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path)
      values (w, p1, p2, 'new_content', 'shared', tag || ' bad path', 'memory', mem_shared, 'https://evil.example/phish');
    exception when check_violation then
      get stacked diagnostics v_msg = constraint_name;
      v_ok := (v_msg = 'notifications_check_target_path');
    end;
    v_res := v_res || jsonb_build_object('C1 external URL target_path rejected by notifications_check_target_path', v_ok);

    -- C2: Path pointing to wrong section/ID for reference_type rejected by notifications_destination_matches_ref
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path)
      values (w, p1, p2, 'new_content', 'shared', tag || ' mismatch', 'letter', let_shared, '/world/memories/' || mem_shared::text);
    exception when check_violation then
      get stacked diagnostics v_msg = constraint_name;
      v_ok := (v_msg = 'notifications_destination_matches_ref');
    end;
    v_res := v_res || jsonb_build_object('C2 mismatched destination vs reference_type rejected', v_ok);

    -- C3: Reference pair mismatch rejected by notifications_reference_pair
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id)
      values (w, p1, p2, 'new_content', 'shared', tag || ' bad ref pair', 'memory', null);
    exception when check_violation then
      get stacked diagnostics v_msg = constraint_name;
      v_ok := (v_msg = 'notifications_reference_pair');
    end;
    v_res := v_res || jsonb_build_object('C3 reference_type without reference_id rejected', v_ok);

    -- C4: Self-notification (actor_id = recipient_id) rejected by notifications_actor_not_recipient
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path)
      values (w, p1, p1, 'new_content', 'shared', tag || ' self', 'memory', mem_shared, '/world/memories/' || mem_shared::text);
    exception when check_violation then
      get stacked diagnostics v_msg = constraint_name;
      v_ok := (v_msg = 'notifications_actor_not_recipient');
    end;
    v_res := v_res || jsonb_build_object('C4 actor_id = recipient_id rejected', v_ok);

    -- C5: Recipient from outside world rejected by guard_notification_write()
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path)
      values (w, other_u1, p2, 'new_content', 'shared', tag || ' cross world recipient', 'memory', mem_shared, '/world/memories/' || mem_shared::text);
    exception when check_violation then
      get stacked diagnostics v_msg = message_text;
      v_ok := (v_msg like '%recipient must belong to the target world%');
    end;
    v_res := v_res || jsonb_build_object('C5 cross-world recipient rejected by guard trigger', v_ok);

    -- C6: Privileged generator creates valid notifications across all supported destinations
    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, body, reference_type, reference_id, target_path, dedupe_key)
      values (w, p1, p2, 'new_content', 'shared', tag || ' New memory shared', 'Chandana shared a memory.', 'memory', mem_shared, '/world/memories/' || mem_shared::text, tag || ':mem:' || mem_shared::text)
      returning id into n_p1_mem;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p1, p2, 'new_content', 'shared', tag || ' New handwritten letter', 'handwritten_letter', hw_live, '/world/letters/handwritten', tag || ':hw:' || hw_live::text)
      returning id into n_p1_hw;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p1, p2, 'milestone_reminder', 'shared', tag || ' New milestone', 'milestone', ms_id, '/world/story/' || ms_id::text, tag || ':ms:' || ms_id::text)
      returning id into n_p1_ms;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, visible_at, dedupe_key)
      values (w, p1, p2, 'surprise_unlocked', 'unlocked', tag || ' Surprise unlocked', 'surprise', surp_lock, '/world/surprises', now() + interval '3 days', tag || ':surp:' || surp_lock::text)
      returning id into n_p1_lock;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p1, p2, 'new_content', 'shared', tag || ' Private memory ref', 'memory', mem_priv, '/world/memories/' || mem_priv::text, tag || ':priv:' || mem_priv::text)
      returning id into n_p1_priv;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p2, p1, 'new_content', 'shared', tag || ' New letter', 'letter', let_shared, '/world/letters/' || let_shared::text, tag || ':let:' || let_shared::text)
      returning id into n_p2_let;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p2, p1, 'new_content', 'achieved', tag || ' Dream achieved', 'dream', dream_id, '/world/dreams', tag || ':dream:' || dream_id::text)
      returning id into n_p2_dream;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p2, p1, 'new_content', 'visited', tag || ' Place visited', 'place', place_id, '/world/places/' || place_id::text, tag || ':place:' || place_id::text);

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p2, null, 'milestone_reminder', 'birthday_reveal', tag || ' Birthday chapter ready', null, null, '/world/birthday', tag || ':bday:2026-12-19')
      returning id into n_p2_bday;

    v_res := v_res || jsonb_build_object(
      'C6 all supported reference_types and /world/birthday destination inserted validly',
      n_p1_mem is not null and n_p1_hw is not null and n_p1_ms is not null and n_p2_let is not null and n_p2_dream is not null and n_p2_bday is not null
    );

    -- C7: Duplicate dedupe_key fails on bare insert and stays idempotent with ON CONFLICT DO NOTHING
    v_ok := false;
    begin
      insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
      values (w, p1, p2, 'new_content', 'shared', tag || ' Dup', 'handwritten_letter', hw_live, '/world/letters/handwritten', tag || ':hw:' || hw_live::text);
    exception when unique_violation then
      v_ok := true;
    end;

    insert into public.notifications (world_id, recipient_id, actor_id, type, action, title, reference_type, reference_id, target_path, dedupe_key)
    values (w, p1, p2, 'new_content', 'shared', tag || ' Dup ignored', 'handwritten_letter', hw_live, '/world/letters/handwritten', tag || ':hw:' || hw_live::text)
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

    select count(*) into v_cnt from public.notifications where recipient_id = p1 and dedupe_key = tag || ':hw:' || hw_live::text;
    v_res := v_res || jsonb_build_object('C7 duplicate dedupe_key prevented strictly and idempotently', v_ok and v_cnt = 1);

    ------------------------------------------------------------------ R: Recipient Isolation, Auth & Privacy Gating
    -- R1: Unauthenticated (anon) cannot SELECT, INSERT, UPDATE, or DELETE
    perform pg_temp.notif_as(null);
    v_ok := true;
    begin
      select count(*) into v_cnt from public.notifications;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.notifications (world_id, recipient_id, type, title) values (w, p1, 'new_content', tag || ' anon');
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.notifications set read_at = now();
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.notifications;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    v_res := v_res || jsonb_build_object('R1 anon denied SELECT/INSERT/UPDATE/DELETE', v_ok);

    -- R2: Authenticated users cannot directly INSERT or DELETE notifications
    perform pg_temp.notif_as(p1);
    v_ok := true;
    begin
      insert into public.notifications (world_id, recipient_id, type, title) values (w, p2, 'new_content', tag || ' client spoof');
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.notifications where id = n_p1_mem;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    v_res := v_res || jsonb_build_object('R2 authenticated client cannot INSERT or DELETE notifications', v_ok);

    -- R3: Yashu (p1) sees only Yashu's visible notifications (shared mem, hw letter, milestone = 3; never p2's, never locked surprise, never private memory)
    select count(*) into v_cnt from public.notifications where title like tag || '%';
    v_res := v_res || jsonb_build_object(
      'R3 p1 reads only p1 visible notifications (excludes p2 rows, locked surprise, and private memory)',
      v_cnt = 3
      and exists (select 1 from public.notifications where id = n_p1_mem)
      and exists (select 1 from public.notifications where id = n_p1_hw)
      and exists (select 1 from public.notifications where id = n_p1_ms)
      and not exists (select 1 from public.notifications where id in (n_p2_let, n_p2_dream, n_p2_bday, n_p1_lock, n_p1_priv))
    );

    -- R4: Chandana (p2) sees only Chandana's visible notifications (letter, dream, place, birthday = 4; never p1's)
    perform pg_temp.notif_as(p2);
    select count(*) into v_cnt from public.notifications where title like tag || '%';
    v_res := v_res || jsonb_build_object(
      'R4 p2 reads only p2 visible notifications (excludes p1 rows)',
      v_cnt = 4
      and exists (select 1 from public.notifications where id = n_p2_let)
      and exists (select 1 from public.notifications where id = n_p2_dream)
      and exists (select 1 from public.notifications where id = n_p2_bday)
      and not exists (select 1 from public.notifications where id in (n_p1_mem, n_p1_hw, n_p1_ms))
    );

    -- R5: Cross-world member (other_u1) and stranger see zero notifications from w and cannot update w's rows
    perform pg_temp.notif_as(other_u1);
    select count(*) into v_cnt from public.notifications where world_id = w;
    update public.notifications set read_at = now() where id = n_p1_mem;
    get diagnostics v_cnt2 = row_count;
    v_res := v_res || jsonb_build_object('R5 cross-world user reads 0 and updates 0 rows in w', v_cnt = 0 and v_cnt2 = 0);

    perform pg_temp.notif_as(stranger);
    select count(*) into v_cnt from public.notifications where world_id = w;
    v_res := v_res || jsonb_build_object('R6 user in no world reads 0 notifications', v_cnt = 0);

    -- R7: Soft-deleting handwritten_letter immediately hides p1's notification via private.can_see
    perform pg_temp.notif_as(p2);
    update public.handwritten_letters set deleted_at = now() where id = hw_live;
    perform pg_temp.notif_as(p1);
    select count(*) into v_cnt from public.notifications where id = n_p1_hw;
    v_res := v_res || jsonb_build_object('R7 soft-deleted handwritten_letter hides its notification from partner', v_cnt = 0);
    -- Restore hw_live as p2 so subsequent read/all tests work cleanly
    perform pg_temp.notif_as(p2);
    update public.handwritten_letters set deleted_at = null where id = hw_live;

    -- R8: Locked surprise notification cannot be read OR pre-marked read before visible_at
    perform pg_temp.notif_as(p1);
    update public.notifications set read_at = now() where id = n_p1_lock;
    get diagnostics v_cnt = row_count;
    v_res := v_res || jsonb_build_object('R8 recipient cannot mark future visible_at surprise notification read early', v_cnt = 0);

    ------------------------------------------------------------------ U: Read/Unread State, Timestamp Protection & Soft-Dismiss
    -- U1: Authenticated user cannot update immutable columns (title, target_path, recipient_id, actor_id, visible_at)
    v_ok := true;
    begin
      update public.notifications set title = 'Spoofed' where id = n_p1_mem;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.notifications set target_path = '/world/birthday' where id = n_p1_mem;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('update public.notifications set recipient_id = %L where id = %L', p2, n_p1_mem);
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    v_res := v_res || jsonb_build_object('U1 authenticated column grants block mutating title/target_path/recipient_id', v_ok);

    -- U2: Mark-one-read forces server now() and rejects both backdating read_at AND resetting read_at to NULL
    update public.notifications
    set read_at = timestamptz '1999-01-01T00:00:00Z'
    where id = n_p1_mem
    returning read_at into v_rat1;

    v_ok := true;
    begin
      update public.notifications
      set read_at = timestamptz '2000-01-01T00:00:00Z'
      where id = n_p1_mem;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.notifications
      set read_at = null
      where id = n_p1_mem;
      v_ok := false;
    exception when insufficient_privilege then null;
    end;
    v_res := v_res || jsonb_build_object(
      'U2 mark-one-read forces server now() and rejects altering or resetting read_at to NULL',
      v_rat1 > now() - interval '1 minute' and v_ok
    );

    -- U3: Partner p1 cannot mark p2's notification read or dismissed
    update public.notifications set read_at = now() where id = n_p2_let;
    get diagnostics v_cnt = row_count;
    update public.notifications set dismissed_at = now() where id = n_p2_let;
    get diagnostics v_cnt2 = row_count;
    v_res := v_res || jsonb_build_object('U3 p1 updates 0 of p2 notifications', v_cnt = 0 and v_cnt2 = 0);

    -- U4: Mark-all-as-read marks remaining unread p1 notifications without touching p2's unread count
    update public.notifications
    set read_at = now()
    where recipient_id = p1
      and read_at is null
      and dismissed_at is null;

    select count(*) into v_cnt from public.notifications where recipient_id = p1 and title like tag || '%' and read_at is null;
    perform pg_temp.notif_as(p2);
    select count(*) into v_cnt2 from public.notifications where recipient_id = p2 and title like tag || '%' and read_at is null;
    v_res := v_res || jsonb_build_object(
      'U4 p1 mark-all-read leaves 0 visible unread for p1 and keeps all 4 unread for p2',
      v_cnt = 0 and v_cnt2 = 4
    );

    -- U5: Equal control for Chandana (p2): mark-one-read and mark-all-read work identically for p2
    update public.notifications set read_at = now() where id = n_p2_let returning read_at into v_rat2;
    update public.notifications set read_at = now() where recipient_id = p2 and read_at is null and dismissed_at is null;
    select count(*) into v_cnt from public.notifications where recipient_id = p2 and title like tag || '%' and read_at is null;
    v_res := v_res || jsonb_build_object('U5 p2 equal control marks one and marks all read cleanly', v_rat2 is not null and v_cnt = 0);

    -- U6: Soft-dismiss works with UPDATE ... RETURNING and forces server timestamp
    perform pg_temp.notif_as(p1);
    update public.notifications
    set dismissed_at = timestamptz '2001-01-01T00:00:00Z'
    where id = n_p1_mem
    returning dismissed_at into v_dis1;

    v_res := v_res || jsonb_build_object(
      'U6 soft-dismiss RETURNING works and stamps server now()',
      v_dis1 > now() - interval '1 minute'
      and (select count(*) from public.notifications where id = n_p1_mem and dismissed_at is null) = 0
    );

    raise exception using errcode = 'T0001', message = 'forced rollback';
  exception when sqlstate 'T0001' then
    null;
  end;

  ------------------------------------------------------------------ Z: Rollback residue verification
  reset role;
  select count(*) into v_leftover from public.notifications where title like tag || '%' or id in (n_p1_mem, n_p1_hw, n_p2_let, n_p2_dream, n_p1_lock, n_p1_priv, n_p2_bday, n_p1_ms);
  v_res := v_res || jsonb_build_object('Z1 rollback left zero test notifications behind', v_leftover = 0);

  select count(*) into v_leftover from public.couple_worlds where id = other_world or name like tag || '%';
  v_res := v_res || jsonb_build_object('Z2 rollback left zero test worlds behind', v_leftover = 0);

  select count(*) into v_leftover from public.memories where title like tag || '%';
  v_res := v_res || jsonb_build_object('Z3 rollback left zero test memories behind', v_leftover = 0);

  select count(*) into v_leftover from public.letters where title like tag || '%';
  v_res := v_res || jsonb_build_object('Z4 rollback left zero test letters behind', v_leftover = 0);

  select count(*) into v_leftover from public.handwritten_letters where title like tag || '%';
  v_res := v_res || jsonb_build_object('Z5 rollback left zero test handwritten letters behind', v_leftover = 0);

  select count(*) into v_leftover from public.surprises where title like tag || '%';
  v_res := v_res || jsonb_build_object('Z6 rollback left zero test surprises behind', v_leftover = 0);

  select count(*) into v_leftover from public.dreams where title like tag || '%';
  v_res := v_res || jsonb_build_object('Z7 rollback left zero test dreams behind', v_leftover = 0);

  select count(*) into v_leftover from public.places where name like tag || '%';
  v_res := v_res || jsonb_build_object('Z8 rollback left zero test places behind', v_leftover = 0);

  select count(*), count(*) filter (where not value::boolean), string_agg(key, '; ') filter (where not value::boolean)
  into v_total, v_failed, v_failed_list
  from jsonb_each_text(v_res);

  if v_total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('NOTIFICATIONS V1 TEST FAILED: expected %s assertions but ran %s (a check was skipped or duplicated)', expected_checks, v_total);
  end if;
  if v_failed > 0 then
    raise exception using errcode = 'T0002',
      message = format('NOTIFICATIONS V1 TEST FAILED: %s of %s assertions failed: %s', v_failed, v_total, v_failed_list);
  end if;

  raise notice 'NOTIFICATIONS V1 TEST PASSED: % of % assertions', v_total - v_failed, v_total;
end
$t$;

select 'PASSED' as notifications_v1_test;
