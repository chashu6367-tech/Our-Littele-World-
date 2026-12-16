-- Our Little World — Together Calendar V1 + Activity History V1 RLS, Constraint & Trigger Test.
-- DRAFT. Run ONLY on a DISPOSABLE project/database, and ONLY AFTER migrations
-- 20261215060000_calendar_events_v1 and 20261215154000_calendar_activity_history_v1 have been applied THERE.
-- Never run against production.
--
-- HOW TO RUN:
--     psql "$DISPOSABLE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/calendar_events_test.sql
--   or paste into the SQL editor of a disposable Supabase project after replacing the 3 UUIDs below.
--
-- WHAT IT DOES: runs all checks inside a sub-transaction that ALWAYS rolls back (SQLSTATE T0001),
-- leaving zero test data behind. Fails loudly if any assertion fails, catches an unexpected SQLSTATE,
-- or if the number of executed checks differs from `expected_checks`.

create or replace function pg_temp.cal_as(u uuid) returns void language plpgsql as $f$
begin
  reset role;
  if u is null then
    perform set_config('request.jwt.claims', '', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $f$;

do $t$
declare
  w   uuid := '<WORLD_ID>';
  p1  uuid := '<PARTNER_ONE_ID>';
  p2  uuid := '<PARTNER_TWO_ID>';
  tag text := 'CALTEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 70;

  stranger    uuid := gen_random_uuid();
  other_world uuid;
  other_u1    uuid;
  other_u2    uuid;

  ev1 uuid;
  ev2 uuid;
  ev_yearly uuid;
  ev_occasion uuid;
  ev_link uuid;
  ev_act uuid;
  ev_rb_id uuid := gen_random_uuid();
  v_cat_name text;

  m_shared uuid;
  m_priv   uuid;
  m_del    uuid;
  m_other  uuid;
  pl_shared uuid;
  pl_priv   uuid;
  pl_del    uuid;
  pl_other  uuid;

  v_id uuid;
  v_done boolean;
  v_cat timestamptz;
  v_cby uuid;
  v_uat1 timestamptz;
  v_uat2 timestamptz;
  v_uby uuid;
  v_del timestamptz;
  v_title text;
  v_seq1 bigint;
  v_seq2 bigint;
  v_seq3 bigint;
  v_seq4 bigint;
  v_seq5 bigint;
  v_seq6 bigint;
  v_act_seq bigint;
  v_changed jsonb;
  v_actions text;
  v_lbl text;
  n int;
  cn text;
  msg text;
  ok boolean;
  res jsonb := '{}'::jsonb;
  total int;
  failed int;
  failed_list text;
  leftover int;
begin
  if not exists (
    select 1 from public.couple_worlds c
    where c.id = w and p1 <> p2 and array[p1, p2] @> array[c.partner_one_id, c.partner_two_id]
  ) then
    raise exception using errcode = 'T0003',
      message = 'Test setup is wrong: replace <WORLD_ID>, <PARTNER_ONE_ID>, and <PARTNER_TWO_ID> with a real couple world and its two partners.';
  end if;

  begin
    ------------------------------------------------------------------ K: structure, grants, indexes & policies
    reset role;
    res := res || jsonb_build_object(
      'K1 RLS enabled on calendar_events',
      (select relrowsecurity from pg_class where oid = 'public.calendar_events'::regclass) = true
    );

    res := res || jsonb_build_object(
      'K2 PUBLIC and anon hold NO privilege of any kind on calendar_events',
      not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_events'::regclass and x.grantee in (0, 'anon'::regrole)
      ) and not exists (
        select 1 from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid = 'public.calendar_events'::regclass and x.grantee in (0, 'anon'::regrole)
      )
    );

    res := res || jsonb_build_object(
      'K3 authenticated holds table-level SELECT only on calendar_events',
      (
        select coalesce(string_agg(distinct x.privilege_type, ',' order by x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_events'::regclass and x.grantee = 'authenticated'::regrole
      ) = 'SELECT'
    );

    res := res || jsonb_build_object(
      'K4 authenticated column INSERT/UPDATE grants exclude completion metadata & ownership columns',
      (
        select coalesce(string_agg(x.privilege_type || '(' || a.attname || ')', ',' order by x.privilege_type, a.attname), '')
        from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid = 'public.calendar_events'::regclass and x.grantee = 'authenticated'::regrole
      ) = 'INSERT(category),INSERT(created_by),INSERT(description),INSERT(event_date),INSERT(event_time),INSERT(linked_memory_id),INSERT(linked_place_id),INSERT(location_text),INSERT(recurrence),INSERT(title),INSERT(world_id),'
          || 'UPDATE(category),UPDATE(deleted_at),UPDATE(description),UPDATE(event_date),UPDATE(event_time),UPDATE(is_completed),UPDATE(linked_memory_id),UPDATE(linked_place_id),UPDATE(location_text),UPDATE(recurrence),UPDATE(title)'
    );

    res := res || jsonb_build_object(
      'K5 places has exactly one non-partial unique constraint/index on exact ordered (id, world_id)',
      (
        select count(*)
        from pg_catalog.pg_index i
        where i.indrelid = 'public.places'::regclass
          and i.indisunique
          and i.indisvalid
          and i.indpred is null
          and i.indexprs is null
          and i.indnkeyatts = 2
          and i.indnatts = 2
          and i.indkey::smallint[] = array[
            (select attnum from pg_attribute where attrelid = 'public.places'::regclass and attname = 'id' and not attisdropped),
            (select attnum from pg_attribute where attrelid = 'public.places'::regclass and attname = 'world_id' and not attisdropped)
          ]
      ) = 1
    );

    res := res || jsonb_build_object(
      'K6 calendar_events has exactly the 3 intended RLS policies',
      (
        select string_agg(policyname::text, ',' order by policyname)
        from pg_policies
        where schemaname = 'public' and tablename = 'calendar_events'
      ) = 'calendar_events_insert,calendar_events_select,calendar_events_update'
    );

    res := res || jsonb_build_object(
      'K7 guard_calendar_event_write() is not directly executable by public/anon/authenticated',
      not exists (
        select 1
        from pg_catalog.pg_proc p,
          lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
        where p.oid = 'private.guard_calendar_event_write()'::regprocedure
          and x.grantee = 0
          and x.privilege_type = 'EXECUTE'
      )
      and not has_function_privilege('anon', 'private.guard_calendar_event_write()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'private.guard_calendar_event_write()', 'EXECUTE')
    );

    res := res || jsonb_build_object(
      'K8 calendar_event_activity has RLS, SELECT-only grants, and service_role soft-delete enforcement',
      (select relrowsecurity from pg_class where oid = 'public.calendar_event_activity'::regclass) = true
      and not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_event_activity'::regclass and x.grantee in (0, 'anon'::regrole)
      )
      and (
        select coalesce(string_agg(distinct x.privilege_type, ',' order by x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_event_activity'::regclass and x.grantee = 'authenticated'::regrole
      ) = 'SELECT'
      and (
        select coalesce(string_agg(distinct x.privilege_type, ',' order by x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_event_activity'::regclass and x.grantee = 'service_role'::regrole
      ) = 'SELECT'
      and (
        select string_agg(policyname::text, ',' order by policyname)
        from pg_policies
        where schemaname = 'public' and tablename = 'calendar_event_activity'
      ) = 'calendar_event_activity_select'
      and (
        select coalesce(string_agg(distinct x.privilege_type, ',' order by x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.calendar_events'::regclass and x.grantee = 'service_role'::regrole
      ) = 'INSERT,SELECT,UPDATE'
    );

    res := res || jsonb_build_object(
      'K9 world_partner_identities is deny-all and get_world_partner_labels() is SECDEF postgres search_path=""',
      (select relrowsecurity from pg_class where oid = 'public.world_partner_identities'::regclass) = true
      and not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'world_partner_identities'
      )
      and not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid = 'public.world_partner_identities'::regclass
          and x.grantee in (0, 'anon'::regrole, 'authenticated'::regrole)
      )
      and exists (
        select 1
        from pg_catalog.pg_proc p
        where p.oid = 'public.get_world_partner_labels(uuid, uuid[])'::regprocedure
          and p.prosecdef = true
          and p.proowner = 'postgres'::regrole
          and coalesce(p.proconfig, array[]::text[]) && array['search_path=', 'search_path=""']
      )
      and not exists (
        select 1
        from pg_catalog.pg_proc p,
          lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
        where p.oid = 'public.get_world_partner_labels(uuid, uuid[])'::regprocedure
          and x.grantee = 0
          and x.privilege_type = 'EXECUTE'
      )
      and not has_function_privilege('anon', 'public.get_world_partner_labels(uuid, uuid[])', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.get_world_partner_labels(uuid, uuid[])', 'EXECUTE')
    );

    res := res || jsonb_build_object(
      'K10 calendar trigger order and function ACL hardening are intact',
      (
        select string_agg(t.tgname::text, ',' order by t.tgname)
        from pg_trigger t
        where t.tgrelid = 'public.calendar_events'::regclass
          and not t.tgisinternal
          and (t.tgtype & 2) <> 0
      ) = 'calendar_events_guard_write,calendar_events_metadata_write'
      and (
        select string_agg(t.tgname::text, ',' order by t.tgname)
        from pg_trigger t
        where t.tgrelid = 'public.calendar_events'::regclass
          and not t.tgisinternal
          and (t.tgtype & 2) = 0
      ) = 'calendar_events_log_activity'
      and exists (
        select 1
        from pg_catalog.pg_proc p
        where p.oid = 'private.log_calendar_event_activity()'::regprocedure
          and p.prosecdef = true
          and p.proowner = 'postgres'::regrole
          and coalesce(p.proconfig, array[]::text[]) && array['search_path=', 'search_path=""']
      )
      and not has_function_privilege('authenticated', 'private.maintain_calendar_event_metadata()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'private.log_calendar_event_activity()', 'EXECUTE')
      and not has_function_privilege('anon', 'private.calendar_event_has_meaningful_change(public.calendar_events, public.calendar_events)', 'EXECUTE')
      and has_function_privilege('authenticated', 'private.calendar_event_has_meaningful_change(public.calendar_events, public.calendar_events)', 'EXECUTE')
    );

    ------------------------------------------------------------------ A: both partners creating & editing each other's events + isolation
    -- Obtain or seed a second couple world (rolled back at end) for cross-world checks.
    select c.id, c.partner_one_id into other_world, other_u1
    from public.couple_worlds c
    where c.id <> w
    limit 1;

    if other_world is null then
      other_u1 := gen_random_uuid();
      other_u2 := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      values
        (other_u1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', tag || '-u1@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
        (other_u2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', tag || '-u2@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());
      insert into public.profiles (id, display_name) values (other_u1, 'Other One'), (other_u2, 'Other Two');
      insert into public.couple_worlds (partner_one_id, partner_two_id) values (other_u1, other_u2) returning id into other_world;
    end if;

    reset role;
    perform pg_temp.cal_as(p1);
    insert into public.calendar_events (world_id, title, category, event_date, event_time, recurrence, created_by)
    values (w, tag || '-date', 'date', date '2026-06-01', time '19:30:00', 'none', p1)
    returning id into ev1;

    insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
    values (w, tag || '-anniv', 'anniversary', date '2025-02-28', 'yearly', p1)
    returning id into ev_yearly;

    res := res || jsonb_build_object('A1 partner one creates plan and yearly anniversary', ev1 is not null and ev_yearly is not null);

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
      values (w, tag || '-spoof', 'date', date '2026-06-02', 'none', p2);
      res := res || jsonb_build_object('A2 partner one cannot create event as partner two', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A2 partner one cannot create event as partner two', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
      values (other_world, tag || '-xw', 'date', date '2026-06-02', 'none', p1);
      res := res || jsonb_build_object('A3 partner one cannot insert into another world', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A3 partner one cannot insert into another world', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, is_completed, created_by)
      values (w, tag || '-done', 'date', date '2026-06-02', 'none', true, p1);
      res := res || jsonb_build_object('A4 cannot insert a pre-completed event', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A4 cannot insert a pre-completed event', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, deleted_at, created_by)
      values (w, tag || '-del', 'date', date '2026-06-02', 'none', now(), p1);
      res := res || jsonb_build_object('A5 cannot insert a pre-deleted event', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A5 cannot insert a pre-deleted event', true);
    end;

    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events
    set title = tag || '-date-edited-by-p2', location_text = 'Udaipur', event_date = date '2026-06-05'
    where id = ev1
    returning title into v_title;
    res := res || jsonb_build_object(
      'A6 partner two reads and edits partner one''s event',
      (select count(*) from public.calendar_events where id in (ev1, ev_yearly)) = 2
      and v_title = tag || '-date-edited-by-p2'
    );

    insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
    values (w, tag || '-trip', 'trip', date '2026-08-10', 'none', p2)
    returning id into ev2;

    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events
    set title = tag || '-trip-edited-by-p1'
    where id = ev2
    returning title into v_title;
    res := res || jsonb_build_object('A7 partner one reads and edits partner two''s event', v_title = tag || '-trip-edited-by-p1');

    begin
      update public.calendar_events set created_by = p1 where id = ev2;
      res := res || jsonb_build_object('A8 immutable created_by/world_id cannot be updated & SQL DELETE forbidden', false);
    exception when insufficient_privilege then
      begin
        update public.calendar_events set world_id = other_world where id = ev2;
        res := res || jsonb_build_object('A8 immutable created_by/world_id cannot be updated & SQL DELETE forbidden', false);
      exception when insufficient_privilege then
        begin
          delete from public.calendar_events where id = ev2;
          res := res || jsonb_build_object('A8 immutable created_by/world_id cannot be updated & SQL DELETE forbidden', false);
        exception when insufficient_privilege then
          res := res || jsonb_build_object('A8 immutable created_by/world_id cannot be updated & SQL DELETE forbidden', true);
        end;
      end;
    end;

    reset role;
    perform pg_temp.cal_as(stranger);
    update public.calendar_events set title = 'hijack' where id = ev1;
    get diagnostics n = row_count;
    ok := (select count(*) from public.calendar_events where id in (ev1, ev2, ev_yearly)) = 0 and n = 0;
    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
      values (w, tag || '-stranger', 'date', date '2026-06-02', 'none', stranger);
      res := res || jsonb_build_object('A9 stranger sees 0 rows and cannot insert or update', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A9 stranger sees 0 rows and cannot insert or update', ok);
    end;

    reset role;
    perform pg_temp.cal_as(null);
    begin
      perform 1 from public.calendar_events limit 1;
      res := res || jsonb_build_object('A10 anon cannot read calendar_events', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A10 anon cannot read calendar_events', current_user = 'anon');
    end;

    reset role;
    perform pg_temp.cal_as(null);
    begin
      if current_user <> 'anon' then
        raise exception 'Expected anon role during A11 check, got %', current_user;
      end if;
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
      values (w, tag || '-anon-ins', 'date', date '2026-06-02', 'none', p1);
      res := res || jsonb_build_object('A11 anon cannot insert calendar_events', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('A11 anon cannot insert calendar_events', current_user = 'anon');
    end;

    ------------------------------------------------------------------ B: completion, reopening, spoofing & unauthenticated rejection
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events set is_completed = true where id = ev1
    returning is_completed, completed_at, completed_by into v_done, v_cat, v_cby;
    res := res || jsonb_build_object(
      'B1 partner two completes partner one''s event (server stamps completed_at & completed_by = p2)',
      v_done = true and v_cat is not null and v_cby = p2
    );

    reset role;
    perform pg_temp.cal_as(p1);
    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by, completed_by)
      values (w, tag || '-spoof-ins', 'date', date '2026-07-01', 'none', p1, p2);
      res := res || jsonb_build_object('B2 authenticated client cannot supply completed_at/completed_by on INSERT', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B2 authenticated client cannot supply completed_at/completed_by on INSERT', true);
    end;

    begin
      update public.calendar_events set is_completed = true, completed_by = p2, completed_at = now() - interval '30 days' where id = ev2;
      res := res || jsonb_build_object('B3 authenticated client cannot supply completed_at/completed_by on UPDATE', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B3 authenticated client cannot supply completed_at/completed_by on UPDATE', true);
    end;

    -- Test trigger directly with privileged role + valid JWT sub (bypassing column ACLs) to confirm guard blocks caller-supplied metadata.
    reset role;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p1, 'role', 'authenticated')::text, true);
    begin
      update public.calendar_events set is_completed = true, completed_by = p2 where id = ev2;
      res := res || jsonb_build_object('B4 trigger rejects caller-supplied completion metadata on false -> true', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B4 trigger rejects caller-supplied completion metadata on false -> true', true);
    end;

    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events set title = tag || '-date-still-done' where id = ev1
    returning completed_at, completed_by into v_cat, v_cby;
    res := res || jsonb_build_object(
      'B5 editing unrelated fields on completed event preserves existing completed_at/completed_by',
      v_cat is not null and v_cby = p2
    );

    reset role;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p1, 'role', 'authenticated')::text, true);
    begin
      update public.calendar_events set completed_by = p1 where id = ev1;
      res := res || jsonb_build_object('B6 trigger rejects modifying completed_at/completed_by once completed', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B6 trigger rejects modifying completed_at/completed_by once completed', true);
    end;

    reset role;
    perform pg_temp.cal_as(null);
    begin
      update public.calendar_events set is_completed = true where id = ev2;
      res := res || jsonb_build_object('B7 anon role cannot complete events', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B7 anon role cannot complete events', true);
    end;

    -- Unauthenticated session (postgres/service context with auth.uid() IS NULL) must fail trigger check on completion.
    reset role;
    perform set_config('request.jwt.claims', '', true);
    begin
      update public.calendar_events set is_completed = true where id = ev2;
      res := res || jsonb_build_object('B8 unauthenticated UPDATE completion (auth.uid() IS NULL) rejected', false);
    exception when insufficient_privilege then
      select is_completed, completed_at, completed_by into v_done, v_cat, v_cby from public.calendar_events where id = ev2;
      res := res || jsonb_build_object(
        'B8 unauthenticated UPDATE completion (auth.uid() IS NULL) rejected',
        v_done = false and v_cat is null and v_cby is null
      );
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, is_completed, created_by)
      values (w, tag || '-unauth-ins', 'date', date '2026-07-05', 'none', true, p1);
      res := res || jsonb_build_object('B9 unauthenticated INSERT completion (auth.uid() IS NULL) rejected', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('B9 unauthenticated INSERT completion (auth.uid() IS NULL) rejected', true);
    end;

    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events set is_completed = false where id = ev1
    returning is_completed, completed_at, completed_by into v_done, v_cat, v_cby;
    res := res || jsonb_build_object(
      'B10 partner one reopens partner two''s completed event (clears completed_at & completed_by)',
      v_done = false and v_cat is null and v_cby is null
    );

    update public.calendar_events set is_completed = true where id = ev1
    returning is_completed, completed_at, completed_by into v_done, v_cat, v_cby;
    res := res || jsonb_build_object(
      'B11 partner one completes reopened event (completed_by = p1)',
      v_done = true and v_cat is not null and v_cby = p1
    );

    ------------------------------------------------------------------ C: yearly recurrence & data constraints
    reset role;
    perform pg_temp.cal_as(p1);
    ok := true;
    for v_cat_name in select unnest(array['trip', 'date', 'outing', 'activity']) loop
      begin
        insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
        values (w, tag || '-bad-yearly-' || v_cat_name, v_cat_name, date '2026-09-01', 'yearly', p1);
        ok := false;
      exception when check_violation then
        get stacked diagnostics cn = constraint_name;
        if cn <> 'calendar_events_category_recurrence' then ok := false; end if;
      end;
    end loop;
    res := res || jsonb_build_object('C1 plan categories (trip/date/outing/activity) reject yearly recurrence', ok);

    insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
    values (w, tag || '-occ-once', 'occasion', date '2026-10-01', 'none', p1)
    returning id into ev_occasion;
    res := res || jsonb_build_object('C2 important date categories allow none and yearly', ev_occasion is not null and ev_yearly is not null);

    begin
      update public.calendar_events set is_completed = true where id = ev_yearly;
      res := res || jsonb_build_object('C3 yearly event cannot be marked completed', false);
    exception when check_violation then
      get stacked diagnostics cn = constraint_name, msg = message_text;
      res := res || jsonb_build_object(
        'C3 yearly event cannot be marked completed',
        msg = 'Yearly events cannot be marked completed' or cn = 'calendar_events_yearly_not_completed'
      );
    end;

    update public.calendar_events set is_completed = true where id = ev_occasion;
    begin
      update public.calendar_events set recurrence = 'yearly' where id = ev_occasion;
      res := res || jsonb_build_object('C4 completed occasion cannot switch to yearly while still completed', false);
    exception when check_violation then
      get stacked diagnostics cn = constraint_name, msg = message_text;
      res := res || jsonb_build_object(
        'C4 completed occasion cannot switch to yearly while still completed',
        msg = 'Yearly events cannot be marked completed' or cn = 'calendar_events_yearly_not_completed'
      );
    end;

    update public.calendar_events set recurrence = 'yearly', is_completed = false where id = ev_occasion
    returning is_completed, completed_at, completed_by into v_done, v_cat, v_cby;
    res := res || jsonb_build_object(
      'C5 completed occasion can switch to yearly when clearing is_completed = false',
      v_done = false and v_cat is null and v_cby is null
    );

    ok := true;
    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, created_by)
      values (w, '   ', 'date', date '2026-06-02', 'none', p1);
      ok := false;
    exception when check_violation then
      get stacked diagnostics cn = constraint_name;
      if cn <> 'calendar_events_title_check' then ok := false; end if;
    end;
    begin
      insert into public.calendar_events (world_id, title, description, category, event_date, recurrence, created_by)
      values (w, tag || '-bd', '   ', 'date', date '2026-06-02', 'none', p1);
      ok := false;
    exception when check_violation then
      get stacked diagnostics cn = constraint_name;
      if cn <> 'calendar_events_description_check' then ok := false; end if;
    end;
    begin
      insert into public.calendar_events (world_id, title, location_text, category, event_date, recurrence, created_by)
      values (w, tag || '-bl', '   ', 'date', date '2026-06-02', 'none', p1);
      ok := false;
    exception when check_violation then
      get stacked diagnostics cn = constraint_name;
      if cn <> 'calendar_events_location_text_check' then ok := false; end if;
    end;
    res := res || jsonb_build_object('C6 blank title/description/location rejected by column check constraints', ok);

    ------------------------------------------------------------------ D: Memory & Place links, privacy/deletion resilience
    reset role;
    insert into public.memories (world_id, title, created_by, visibility, deleted_at) values
      (w, tag || '-m-shared', p1, 'shared', null) returning id into m_shared;
    insert into public.memories (world_id, title, created_by, visibility, deleted_at) values
      (w, tag || '-m-priv', p1, 'private', null) returning id into m_priv;
    insert into public.memories (world_id, title, created_by, visibility, deleted_at) values
      (w, tag || '-m-del', p1, 'shared', now()) returning id into m_del;
    insert into public.memories (world_id, title, created_by, visibility, deleted_at) values
      (other_world, tag || '-m-other', other_u1, 'shared', null) returning id into m_other;

    insert into public.places (world_id, name, created_by, visibility, deleted_at) values
      (w, tag || '-pl-shared', p1, 'shared', null) returning id into pl_shared;
    insert into public.places (world_id, name, created_by, visibility, deleted_at) values
      (w, tag || '-pl-priv', p1, 'private', null) returning id into pl_priv;
    insert into public.places (world_id, name, created_by, visibility, deleted_at) values
      (w, tag || '-pl-del', p1, 'shared', now()) returning id into pl_del;
    insert into public.places (world_id, name, created_by, visibility, deleted_at) values
      (other_world, tag || '-pl-other', other_u1, 'shared', null) returning id into pl_other;

    reset role;
    perform pg_temp.cal_as(p1);
    insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_memory_id, linked_place_id, created_by)
    values (w, tag || '-linked', 'outing', date '2026-11-11', 'none', m_shared, pl_shared, p1)
    returning id into ev_link;
    res := res || jsonb_build_object('D1 live shared memory & place in same world link cleanly', ev_link is not null);

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_memory_id, created_by)
      values (w, tag || '-bad-m1', 'outing', date '2026-11-12', 'none', m_priv, p1);
      res := res || jsonb_build_object('D2 own private memory link rejected', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('D2 own private memory link rejected', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_memory_id, created_by)
      values (w, tag || '-bad-m2', 'outing', date '2026-11-12', 'none', m_del, p1);
      res := res || jsonb_build_object('D3 deleted memory link rejected', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('D3 deleted memory link rejected', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_memory_id, created_by)
      values (w, tag || '-bad-m3', 'outing', date '2026-11-12', 'none', m_other, p1);
      res := res || jsonb_build_object('D4 cross-world memory link rejected by trigger guard', false);
    exception when insufficient_privilege then
      get stacked diagnostics msg = message_text;
      res := res || jsonb_build_object(
        'D4 cross-world memory link rejected by trigger guard',
        msg = 'Linked memory must be a live shared memory in this world'
      );
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_place_id, created_by)
      values (w, tag || '-bad-p1', 'outing', date '2026-11-12', 'none', pl_priv, p1);
      res := res || jsonb_build_object('D5 own private place link rejected', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('D5 own private place link rejected', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_place_id, created_by)
      values (w, tag || '-bad-p2', 'outing', date '2026-11-12', 'none', pl_del, p1);
      res := res || jsonb_build_object('D6 deleted place link rejected', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('D6 deleted place link rejected', true);
    end;

    begin
      insert into public.calendar_events (world_id, title, category, event_date, recurrence, linked_place_id, created_by)
      values (w, tag || '-bad-p3', 'outing', date '2026-11-12', 'none', pl_other, p1);
      res := res || jsonb_build_object('D7 cross-world place link rejected by trigger guard', false);
    exception when insufficient_privilege then
      get stacked diagnostics msg = message_text;
      res := res || jsonb_build_object(
        'D7 cross-world place link rejected by trigger guard',
        msg = 'Linked place must be a live shared place in this world'
      );
    end;

    -- Now creator turns linked memory private and soft-deletes linked place.
    update public.memories set visibility = 'private' where id = m_shared;
    update public.places set deleted_at = now() where id = pl_shared;

    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events
    set title = tag || '-linked-edited', linked_memory_id = m_shared, linked_place_id = pl_shared
    where id = ev_link
    returning title into v_title;
    res := res || jsonb_build_object(
      'D8 partner two can edit event after linked memory becomes private and place becomes deleted',
      v_title = tag || '-linked-edited'
    );

    update public.calendar_events set is_completed = true where id = ev_link returning is_completed into v_done;
    update public.calendar_events set is_completed = false where id = ev_link;
    update public.calendar_events set deleted_at = now() where id = ev_link;
    update public.calendar_events set deleted_at = null where id = ev_link returning deleted_at into v_del;
    res := res || jsonb_build_object(
      'D9 complete, reopen, soft-delete & restore still work with stale links',
      v_done = true and v_del is null
    );

    begin
      update public.calendar_events set linked_memory_id = m_del where id = ev_link;
      res := res || jsonb_build_object('D10 partner cannot retarget link to another invalid memory', false);
    exception when insufficient_privilege then
      res := res || jsonb_build_object('D10 partner cannot retarget link to another invalid memory', true);
    end;

    update public.calendar_events set linked_memory_id = null, linked_place_id = null where id = ev_link
    returning id into v_id;
    res := res || jsonb_build_object('D11 stale links can always be cleared cleanly', v_id = ev_link);

    ------------------------------------------------------------------ E: soft deletion and restoration by either partner
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events set deleted_at = now() where id = ev1 returning deleted_at into v_del;
    res := res || jsonb_build_object('E1 partner two soft-deletes partner one''s event', v_del is not null);
    res := res || jsonb_build_object('E2 live filter hides soft-deleted event', (select count(*) from public.calendar_events where id = ev1 and deleted_at is null) = 0);

    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events set deleted_at = null where id = ev1 returning deleted_at into v_del;
    res := res || jsonb_build_object('E3 partner one restores event deleted by partner two (Undo)', v_del is null);

    update public.calendar_events set deleted_at = now() where id = ev2;
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events set deleted_at = null where id = ev2 returning deleted_at into v_del;
    res := res || jsonb_build_object('E4 partner two restores event deleted by partner one', v_del is null);

    ------------------------------------------------------------------ F: attribution, updated_by & append-only activity history
    reset role;
    perform pg_temp.cal_as(p1);
    insert into public.calendar_events (world_id, title, description, location_text, category, event_date, event_time, recurrence, created_by)
    values (w, tag || '-act', 'First plan note', 'Home', 'date', date '2027-02-01', time '19:00', 'none', p1)
    returning id, created_at, updated_at, updated_by into ev_act, v_cat, v_uat1, v_uby;

    select count(*), min(seq)
    into n, v_seq1
    from public.calendar_event_activity
    where event_id = ev_act;

    res := res || jsonb_build_object(
      'F1 initial insert preserves updated_by NULL, updated_at = created_at, and logs one created row',
      ev_act is not null and v_uby is null and v_uat1 = v_cat and n = 1 and exists (
        select 1
        from public.calendar_event_activity
        where event_id = ev_act
          and action = 'created'
          and actor_id = p1
          and actor_type = 'partner'
          and changed_fields = '{}'::jsonb
      )
    );

    -- F2: Meaningful edit by Partner 2 updates updated_by, preserves created_by/created_at, logs per-field diffs only
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events
    set
      title = tag || '-act-edited',
      description = 'Updated plan note',
      location_text = 'Beachside',
      event_date = date '2027-02-05',
      event_time = time '20:30'
    where id = ev_act
    returning created_by, created_at, updated_at, updated_by into v_cby, v_uat2, v_uat1, v_uby;

    select seq, changed_fields
    into v_seq2, v_changed
    from public.calendar_event_activity
    where event_id = ev_act and seq > v_seq1
    order by seq asc
    limit 1;

    res := res || jsonb_build_object(
      'F2 edit by partner two sets updated_by=p2, preserves created_by/created_at, and logs exact field diffs',
      v_cby = p1 and v_uat2 = v_cat and v_uby = p2 and v_uat1 >= v_cat
      and v_seq2 > v_seq1
      and (select action from public.calendar_event_activity where event_id = ev_act and seq = v_seq2) = 'edited'
      and v_changed -> 'title' = jsonb_build_object('from', tag || '-act', 'to', tag || '-act-edited')
      and v_changed -> 'description' = jsonb_build_object('from', 'First plan note', 'to', 'Updated plan note')
      and v_changed -> 'location_text' = jsonb_build_object('from', 'Home', 'to', 'Beachside')
      and v_changed -> 'event_date' = jsonb_build_object('from', '2027-02-01', 'to', '2027-02-05')
      and v_changed -> 'event_time' = jsonb_build_object('from', '19:00:00', 'to', '20:30:00')
      and not (v_changed ? 'category')
      and not (v_changed ? 'recurrence')
      and not (v_changed ? 'linked_memory_id')
      and not (v_changed ? 'linked_place_id')
    );

    -- F3: No-op update by Partner 1 must preserve updated_at & updated_by = p2 and emit zero activity rows
    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events
    set title = title
    where id = ev_act
    returning updated_at, updated_by into v_uat2, v_uby;

    select count(*) into n from public.calendar_event_activity where event_id = ev_act;
    res := res || jsonb_build_object(
      'F3 no-op update preserves updated_at and updated_by and logs zero activity rows',
      v_uat2 = v_uat1 and v_uby = p2 and n = 2
    );

    -- F4: Combined completion + field edit logs ONE completed entry carrying changed_fields
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events
    set is_completed = true, description = 'Completed night walk'
    where id = ev_act
    returning completed_by, updated_by into v_cby, v_uby;

    select seq, changed_fields into v_seq3, v_changed
    from public.calendar_event_activity
    where event_id = ev_act and seq > v_seq2
    order by seq asc
    limit 1;

    res := res || jsonb_build_object(
      'F4 combined completion and field edit logs single completed row with changed_fields',
      v_cby = p2 and v_uby = p2 and (select count(*) from public.calendar_event_activity where event_id = ev_act) = 3
      and (select action from public.calendar_event_activity where event_id = ev_act and seq = v_seq3) = 'completed'
      and v_changed -> 'description' = jsonb_build_object('from', 'Updated plan note', 'to', 'Completed night walk')
    );

    -- F5: Reopening clears completion attribution and updates updated_by = p1
    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events set is_completed = false where id = ev_act
    returning completed_by, completed_at, updated_by into v_cby, v_cat, v_uby;

    select seq into v_seq4 from public.calendar_event_activity where event_id = ev_act and seq > v_seq3 limit 1;
    res := res || jsonb_build_object(
      'F5 reopening clears completed_by/completed_at, updates updated_by=p1, and logs reopened',
      v_cby is null and v_cat is null and v_uby = p1
      and (select action from public.calendar_event_activity where event_id = ev_act and seq = v_seq4) = 'reopened'
    );

    -- F6: Soft delete & restore preserve strict seq chronology: created,edited,completed,reopened,deleted,restored
    reset role;
    perform pg_temp.cal_as(p2);
    update public.calendar_events set deleted_at = now() where id = ev_act;
    reset role;
    perform pg_temp.cal_as(p1);
    update public.calendar_events set deleted_at = null where id = ev_act;

    select string_agg(action, ',' order by seq asc), max(seq)
    into v_actions, v_seq6
    from public.calendar_event_activity
    where event_id = ev_act;

    res := res || jsonb_build_object(
      'F6 seq orders full lifecycle cleanly (created,edited,completed,reopened,deleted,restored)',
      v_actions = 'created,edited,completed,reopened,deleted,restored' and v_seq6 > v_seq4
    );

    -- F7: Simultaneous is_completed toggle and deleted_at toggle is rejected
    begin
      update public.calendar_events set is_completed = true, deleted_at = now() where id = ev_act;
      res := res || jsonb_build_object('F7 conflicting completion and deletion update is rejected', false);
    exception when check_violation then
      get stacked diagnostics msg = message_text;
      res := res || jsonb_build_object(
        'F7 conflicting completion and deletion update is rejected',
        msg like '%Cannot combine completion and deletion or restoration%'
      );
    end;

    -- F8: Authenticated callers cannot spoof updated_by or mutate calendar_event_activity directly
    ok := true;
    begin
      execute format('update public.calendar_events set updated_by = %L where id = %L', p2, ev_act);
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.calendar_event_activity (event_id, world_id, actor_id, actor_type, actor_label, action)
      values (ev_act, w, p1, 'partner', 'Fake', 'edited');
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.calendar_event_activity set actor_label = 'Spoofed' where event_id = ev_act;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.calendar_event_activity where event_id = ev_act;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    res := res || jsonb_build_object('F8 authenticated callers cannot spoof updated_by or mutate activity rows', ok);

    -- F9: world_partner_identities direct access denied; get_world_partner_labels scoped to caller world
    ok := true;
    begin
      select count(*) into n from public.world_partner_identities;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    select count(*) into n from public.get_world_partner_labels(other_world, array[other_u1]);
    res := res || jsonb_build_object(
      'F9 world_partner_identities direct access denied and RPC rejects cross-world lookup',
      ok and n = 0
    );

    -- F10: Cross-world partner cannot SELECT activity rows belonging to w
    reset role;
    perform pg_temp.cal_as(other_u1);
    select count(*) into n from public.calendar_event_activity where world_id = w;
    res := res || jsonb_build_object('F10 cross-world user sees zero activity rows from w', n = 0);

    -- F11: Privileged service_role system update clears updated_by, logs System activity, and cannot DELETE
    reset role;
    perform set_config('request.jwt.claims', '', true);
    set local role service_role;
    update public.calendar_events set location_text = 'Updated by system' where id = ev_act
    returning updated_by into v_uby;

    select seq, actor_type, actor_label into v_act_seq, cn, v_lbl
    from public.calendar_event_activity
    where event_id = ev_act
    order by seq desc
    limit 1;

    ok := false;
    begin
      delete from public.calendar_events where id = ev_act;
    exception when insufficient_privilege then
      ok := true;
    end;

    res := res || jsonb_build_object(
      'F11 service_role system update clears updated_by, logs System actor, and DELETE stays denied',
      v_uby is null and v_act_seq > v_seq6 and cn = 'system' and v_lbl = 'System' and ok
    );

    -- F12: Superuser DELETE on calendar_events is blocked by ON DELETE RESTRICT FK from activity
    reset role;
    ok := false;
    begin
      delete from public.calendar_events where id = ev_act;
    exception when foreign_key_violation then
      ok := true;
    end;
    res := res || jsonb_build_object('F12 ON DELETE RESTRICT preserves activity history against deletion', ok);

    -- F13: Partial unique index prevents duplicate created rows per event
    ok := false;
    begin
      insert into public.calendar_event_activity (event_id, world_id, actor_id, actor_type, actor_label, action)
      values (ev_act, w, p1, 'partner', 'Dup', 'created');
    exception when unique_violation then
      ok := true;
    end;
    res := res || jsonb_build_object('F13 unique partial index rejects duplicate created rows', ok);

    -- F14: Genuine AFTER INSERT activity failure rolls back parent calendar_events INSERT atomically
    reset role;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', stranger, 'role', 'service_role')::text, true);
    set local role service_role;
    ok := false;
    begin
      insert into public.calendar_events (id, world_id, title, category, event_date, recurrence, created_by)
      values (ev_rb_id, w, tag || '-rollback-test', 'outing', date '2027-03-01', 'none', p1);
    exception when insufficient_privilege then
      ok := true;
    end;
    reset role;
    res := res || jsonb_build_object(
      'F14 activity trigger failure rolls back calendar_events insert atomically',
      ok and not exists (select 1 from public.calendar_events where id = ev_rb_id)
        and not exists (select 1 from public.calendar_event_activity where event_id = ev_rb_id)
    );

    raise exception using errcode = 'T0001', message = 'forced rollback';
  exception when sqlstate 'T0001' then
    null;
  end;

  ------------------------------------------------------------------ Z: rollback residue verification
  reset role;
  select count(*) into leftover from public.calendar_events where title like tag || '%' or id in (ev1, ev2, ev_yearly, ev_occasion, ev_link, ev_act, ev_rb_id);
  res := res || jsonb_build_object('Z1 rollback left no calendar_events behind', leftover = 0);

  select count(*) into leftover from public.memories where title like tag || '%';
  res := res || jsonb_build_object('Z2 rollback left no test memories behind', leftover = 0);

  select count(*) into leftover from public.calendar_event_activity where event_id in (ev1, ev2, ev_yearly, ev_occasion, ev_link, ev_act, ev_rb_id);
  res := res || jsonb_build_object('Z3 rollback left no calendar_event_activity behind', leftover = 0);

  select count(*), count(*) filter (where not value::boolean), string_agg(key, '; ') filter (where not value::boolean)
  into total, failed, failed_list
  from jsonb_each_text(res);

  if total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('CALENDAR EVENTS TEST FAILED: expected %s assertions but ran %s (a check was skipped or duplicated)', expected_checks, total);
  end if;
  if failed > 0 then
    raise exception using errcode = 'T0002',
      message = format('CALENDAR EVENTS TEST FAILED: %s of %s assertions failed: %s', failed, total, failed_list);
  end if;

  raise notice 'CALENDAR EVENTS TEST PASSED: % of % assertions', total - failed, total;
end
$t$;

select 'PASSED' as calendar_events_test;
