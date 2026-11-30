-- Us & Settings RLS test: profiles, couple_worlds and the shared-milestone read the Us page uses.
-- Needs NO new migration: it checks the policies/grants that already exist (security_rls_v1, auth_invitations_v1).
-- Replace the three uuids below (world id, partner one id, partner two id). An un-replaced '<...>' placeholder fails immediately.
--
-- HOW TO RUN (a failed assertion must fail the run):
--     psql "$DIRECT_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/couple_profile_rls_test.sql ; echo "exit code: $?"
--   or paste the whole file into the Supabase SQL editor.
-- WHAT IT DOES: every scenario runs in one sub-transaction that ALWAYS ends in a rollback (private code T0001), so nothing persists.
-- Afterwards it re-reads the partners' display names and the world's name/date and fails if any of them changed.
-- C12-C14 (immutable partner_one_id / partner_two_id / id) use a throwaway third user X (auth user + profile, created inside the rolled-back
-- sub-transaction) so the attempted change KEEPS the caller a world member. That means the existing RLS membership check would let the
-- statement through, and only the missing column privilege can reject it; each of those assertions also requires a 'permission denied'
-- message (an RLS rejection says 'row-level security' and fails the assertion). Needs an English-language server message locale.
-- HOW IT FAILS: a false assertion or a wrong assertion count -> ERROR 'COUPLE/PROFILE RLS TEST FAILED ...' (SQLSTATE T0002).
--   Every negative check handles ONE specific SQLSTATE (42501 for RLS / missing grants, 23514 + constraint name for data rules,
--   22008 for an impossible date); any other error aborts the script with its real message, so it can never count as a pass.
do $t$
declare
  w  uuid := '<WORLD_ID>';
  p1 uuid := '<PARTNER_ONE_ID>';
  p2 uuid := '<PARTNER_TWO_ID>';
  o  uuid := gen_random_uuid();
  tag text := 'CPTEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 55;
  orig_n1 text; orig_n2 text; orig_wname text; orig_wdate date;
  ms1 uuid; ms1p uuid; ms2 uuid;
  x  uuid := gen_random_uuid();
  n int; v text; cn text; msg text; arr text[];
  res jsonb := '{}'::jsonb;
  total int; failed int; failed_list text;
begin
  if not exists (select 1 from public.couple_worlds c where c.id = w and p1 <> p2 and array[p1, p2] @> array[c.partner_one_id, c.partner_two_id]) then
    raise exception using errcode = 'T0003', message = 'Test setup is wrong: the three uuids must be this world and its two partners.';
  end if;
  reset role;
  select display_name into orig_n1 from public.profiles where id = p1;
  select display_name into orig_n2 from public.profiles where id = p2;
  select name, relationship_start_date into orig_wname, orig_wdate from public.couple_worlds where id = w;

  begin
    reset role;
    -- K: schema facts the app relies on
    res := res || jsonb_build_object('K1 profiles has no email column (a partner email can never be read from it)',
      not exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name ilike '%mail%'));
    select array_agg(a.attname::text order by a.attname) into arr from pg_attribute a where a.attrelid='public.couple_worlds'::regclass and a.attnum>0 and not a.attisdropped
      and has_column_privilege('authenticated','public.couple_worlds',a.attname,'UPDATE');
    res := res || jsonb_build_object('K2 clients may UPDATE only name, relationship_start_date, cover_image_url on couple_worlds', arr = array['cover_image_url','name','relationship_start_date']);
    select array_agg(a.attname::text order by a.attname) into arr from pg_attribute a where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped
      and has_column_privilege('authenticated','public.profiles',a.attname,'UPDATE');
    res := res || jsonb_build_object('K3 clients may UPDATE only display_name, avatar_url on profiles', arr = array['avatar_url','display_name']);
    res := res || jsonb_build_object('K4 clients have no INSERT/DELETE on couple_worlds', not has_table_privilege('authenticated','public.couple_worlds','INSERT') and not has_table_privilege('authenticated','public.couple_worlds','DELETE'));
    res := res || jsonb_build_object('K5 clients have no DELETE on profiles', not has_table_privilege('authenticated','public.profiles','DELETE'));

    -- throwaway third user (rolled back with everything else): lets C12-C14 keep the caller a member while changing identity columns
    insert into auth.users(id, email) values (x, tag || '@example.invalid');
    insert into public.profiles(id, display_name) values (x, tag || '-x') on conflict (id) do nothing;

    -- A: profiles as partner one
    perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    update public.profiles set display_name = tag||'-one' where id = p1; get diagnostics n = row_count;
    res := res || jsonb_build_object('A1 partner one can update their own display name', n = 1);
    update public.profiles set display_name = tag||'-hijack' where id = p2; get diagnostics n = row_count;
    res := res || jsonb_build_object('A2 partner one cannot update partner two''s profile (0 rows)', n = 0);
    begin update public.profiles set id = o where id = p1; res := res || jsonb_build_object('A3 profile id cannot be changed', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('A3 profile id cannot be changed', true); end;
    begin update public.profiles set display_name = '' where id = p1; res := res || jsonb_build_object('A4 empty display name rejected', false);
    exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A4 empty display name rejected', cn = 'profiles_display_name_check'); end;
    begin update public.profiles set display_name = '     ' where id = p1; res := res || jsonb_build_object('A5 spaces-only display name rejected', false);
    exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A5 spaces-only display name rejected', cn = 'profiles_display_name_check'); end;
    begin update public.profiles set display_name = repeat('a',61) where id = p1; res := res || jsonb_build_object('A6 display name over 60 chars rejected', false);
    exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A6 display name over 60 chars rejected', cn = 'profiles_display_name_check'); end;
    update public.profiles set display_name = repeat('a',60) where id = p1; get diagnostics n = row_count;
    res := res || jsonb_build_object('A7 display name of exactly 60 chars accepted', n = 1);
    update public.profiles set display_name = tag||'-one' where id = p1;
    begin insert into public.profiles(id, display_name) values (gen_random_uuid(), tag||'-spoof'); res := res || jsonb_build_object('A8 cannot create a profile for another id', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('A8 cannot create a profile for another id', true); end;
    begin delete from public.profiles where id = p1; res := res || jsonb_build_object('A9 no client DELETE on profiles', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('A9 no client DELETE on profiles', true); end;
    select count(*) into n from public.profiles where id in (p1, p2);
    res := res || jsonb_build_object('A10 partner one can read both partners'' profiles', n = 2);

    -- B: profiles as partner two (equal capability) + sees the change
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    select display_name into v from public.profiles where id = p1;
    res := res || jsonb_build_object('B1 partner two sees partner one''s new name after the update', v = tag||'-one');
    update public.profiles set display_name = tag||'-two' where id = p2; get diagnostics n = row_count;
    res := res || jsonb_build_object('B2 partner two can update their own display name (equal capability)', n = 1);
    update public.profiles set display_name = tag||'-hijack' where id = p1; get diagnostics n = row_count;
    res := res || jsonb_build_object('B3 partner two cannot update partner one''s profile (0 rows)', n = 0);

    -- C: couple_worlds, both partners
    update public.couple_worlds set name = tag||'-by-two' where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('C1 partner two can rename the world', n = 1);
    update public.couple_worlds set relationship_start_date = '2099-12-31' where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('C2 partner two can set a FUTURE relationship date', n = 1);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    select name into v from public.couple_worlds where id = w;
    res := res || jsonb_build_object('C3 partner one sees the new world name', v = tag||'-by-two');
    select count(*) into n from public.couple_worlds where id = w and relationship_start_date = '2099-12-31';
    res := res || jsonb_build_object('C4 partner one sees the future date partner two set', n = 1);
    update public.couple_worlds set name = tag||'-by-one' where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('C5 partner one can rename the world', n = 1);
    update public.couple_worlds set relationship_start_date = '2020-02-29' where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('C6 partner one can set a past date (leap day)', n = 1);
    update public.couple_worlds set relationship_start_date = null where id = w; get diagnostics n = row_count;
    select count(*) into n from public.couple_worlds where id = w and relationship_start_date is null;
    res := res || jsonb_build_object('C7 the date can be cleared again', n = 1);
    begin update public.couple_worlds set relationship_start_date = '2026-02-30' where id = w; res := res || jsonb_build_object('C8 impossible calendar date rejected', false);
    exception when datetime_field_overflow then res := res || jsonb_build_object('C8 impossible calendar date rejected', true); end;
    begin update public.couple_worlds set name = '' where id = w; res := res || jsonb_build_object('C9 empty world name rejected', false);
    exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('C9 empty world name rejected', cn = 'couple_worlds_name_check'); end;
    begin update public.couple_worlds set name = repeat('a',81) where id = w; res := res || jsonb_build_object('C10 world name over 80 chars rejected', false);
    exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('C10 world name over 80 chars rejected', cn = 'couple_worlds_name_check'); end;
    update public.couple_worlds set name = repeat('a',80) where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('C11 world name of exactly 80 chars accepted', n = 1);
    update public.couple_worlds set name = tag||'-by-one' where id = w;
    -- C13: partner one changes partner_two_id to X: the new row (p1, X) keeps p1 a member, so RLS would allow it; only the column privilege can stop it.
    begin
      begin
        update public.couple_worlds set partner_two_id = x where id = w; get diagnostics n = row_count;
        res := res || jsonb_build_object('C13 partner_two_id cannot be changed even when the caller stays a member (column privilege, not RLS)', false);
        raise exception using errcode = 'T0004', message = 'undo C13';   -- the change went through: undo it so later checks are unaffected
      exception
        when insufficient_privilege then get stacked diagnostics msg = message_text;
          res := res || jsonb_build_object('C13 partner_two_id cannot be changed even when the caller stays a member (column privilege, not RLS)', msg ~* '^permission denied');
        when sqlstate 'T0004' then null;
      end;
    end;
    -- C14: the world id cannot be changed (the caller stays a member of the unchanged partners)
    begin
      begin
        update public.couple_worlds set id = gen_random_uuid() where id = w;
        res := res || jsonb_build_object('C14 world id cannot be changed (column privilege)', false);
        raise exception using errcode = 'T0004', message = 'undo C14';
      exception
        when insufficient_privilege then get stacked diagnostics msg = message_text;
          res := res || jsonb_build_object('C14 world id cannot be changed (column privilege)', msg ~* '^permission denied');
        when sqlstate 'T0004' then null;
      end;
    end;
    begin delete from public.couple_worlds where id = w; res := res || jsonb_build_object('C15 no client DELETE on couple_worlds', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('C15 no client DELETE on couple_worlds', true); end;
    begin insert into public.couple_worlds(partner_one_id, partner_two_id) values (p1, o); res := res || jsonb_build_object('C16 no client INSERT on couple_worlds', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('C16 no client INSERT on couple_worlds', true); end;

    -- C12: partner TWO changes partner_one_id to X: the new row (X, p2) keeps p2 a member, so the RLS membership check passes by itself.
    -- Only the missing column privilege can reject this, and the assertion requires a 'permission denied' (not 'row-level security') error.
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    begin
      begin
        update public.couple_worlds set partner_one_id = x where id = w; get diagnostics n = row_count;
        res := res || jsonb_build_object('C12 partner_one_id cannot be changed even when the caller stays a member (column privilege, not RLS)', false);
        raise exception using errcode = 'T0004', message = 'undo C12';
      exception
        when insufficient_privilege then get stacked diagnostics msg = message_text;
          res := res || jsonb_build_object('C12 partner_one_id cannot be changed even when the caller stays a member (column privilege, not RLS)', msg ~* '^permission denied');
        when sqlstate 'T0004' then null;
      end;
    end;
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;

    -- D: milestones as the Us page reads them (shared + upcoming only)
    insert into public.milestones(world_id,title,milestone_date,visibility,created_by) values (w, tag||'-p1-shared', '2099-01-01', 'shared', p1) returning id into ms1;
    insert into public.milestones(world_id,title,milestone_date,visibility,created_by) values (w, tag||'-p1-PRIVATE', '2099-01-02', 'private', p1) returning id into ms1p;
    select count(*) into n from public.milestones where visibility = 'shared' and milestone_date >= current_date and title like tag||'%';
    res := res || jsonb_build_object('D1 partner one''s Us query returns own shared milestone only (own private excluded by the filter)', n = 1);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    insert into public.milestones(world_id,title,milestone_date,visibility,created_by) values (w, tag||'-p2-shared', '2099-01-03', 'shared', p2) returning id into ms2;
    select count(*) into n from public.milestones where visibility = 'shared' and milestone_date >= current_date and title like tag||'%';
    res := res || jsonb_build_object('D2 partner two''s Us query returns both shared milestones', n = 2);
    select count(*) into n from public.milestones where id = ms1p;
    res := res || jsonb_build_object('D3 partner one''s private milestone is invisible to partner two (by id)', n = 0);
    select count(*) into n from public.milestones where title like tag||'%';
    res := res || jsonb_build_object('D4 partner two sees no private milestone even with no filter', n = 2);
    select count(*) into n from public.milestones where title ilike '%PRIVATE%' and title like tag||'%';
    res := res || jsonb_build_object('D5 partner two''s search finds no private milestone title', n = 0);
    select string_agg(title, ',' order by milestone_date, created_at) into v from public.milestones where visibility = 'shared' and milestone_date >= current_date and title like tag||'%';
    res := res || jsonb_build_object('D6 upcoming order is chronological', v = tag||'-p1-shared,'||tag||'-p2-shared');

    -- E: an outsider (authenticated but not a member) and anon
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',o,'role','authenticated')::text, true); set local role authenticated;
    select count(*) into n from public.couple_worlds; res := res || jsonb_build_object('E1 outsider sees no world', n = 0);
    select count(*) into n from public.profiles where id in (p1, p2); res := res || jsonb_build_object('E2 outsider sees neither partner profile', n = 0);
    select count(*) into n from public.milestones where title like tag||'%'; res := res || jsonb_build_object('E3 outsider sees no milestones', n = 0);
    update public.couple_worlds set name = tag||'-outsider' where id = w; get diagnostics n = row_count;
    res := res || jsonb_build_object('E4 outsider cannot rename the world (0 rows)', n = 0);
    update public.profiles set display_name = tag||'-outsider' where id in (p1, p2); get diagnostics n = row_count;
    res := res || jsonb_build_object('E5 outsider cannot edit either profile (0 rows)', n = 0);
    reset role; set local role anon;
    begin perform 1 from public.couple_worlds; res := res || jsonb_build_object('E6 anon cannot read couple_worlds', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('E6 anon cannot read couple_worlds', true); end;
    begin perform 1 from public.profiles; res := res || jsonb_build_object('E7 anon cannot read profiles', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('E7 anon cannot read profiles', true); end;
    begin update public.couple_worlds set name = 'x' where id = w; res := res || jsonb_build_object('E8 anon cannot update couple_worlds', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('E8 anon cannot update couple_worlds', true); end;
    begin update public.profiles set display_name = 'x' where id = p1; res := res || jsonb_build_object('E9 anon cannot update profiles', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('E9 anon cannot update profiles', true); end;
    begin perform 1 from public.milestones; res := res || jsonb_build_object('E10 anon cannot read milestones', false);
    exception when insufficient_privilege then res := res || jsonb_build_object('E10 anon cannot read milestones', true); end;
    reset role;
    raise exception using errcode = 'T0001', message = 'rollback';
  exception when sqlstate 'T0001' then null;
  end;

  -- Z: residue. Everything must be back to the starting state.
  reset role;
  res := res || jsonb_build_object('Z1 no test milestones remain', (select count(*) from public.milestones where title like tag || '%') = 0);
  res := res || jsonb_build_object('Z2 partner one display name unchanged', (select display_name from public.profiles where id = p1) is not distinct from orig_n1);
  res := res || jsonb_build_object('Z3 partner two display name unchanged', (select display_name from public.profiles where id = p2) is not distinct from orig_n2);
  res := res || jsonb_build_object('Z4 world name and date unchanged', (select (name = orig_wname and relationship_start_date is not distinct from orig_wdate) from public.couple_worlds where id = w));

  res := res || jsonb_build_object('Z5 no throwaway test user or profile remains', (select count(*) from public.profiles where display_name like tag || '%') = 0 and (select count(*) from auth.users where email like tag || '%') = 0);

  select count(*), count(*) filter (where value <> 'true'::jsonb), string_agg(key, ' | ' order by key) filter (where value <> 'true'::jsonb)
    into total, failed, failed_list from jsonb_each(res);
  if failed > 0 or total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('COUPLE/PROFILE RLS TEST FAILED: %s of %s assertions failed (expected %s assertions): %s', failed, total, expected_checks, coalesce(failed_list, 'none; the assertion count is wrong')),
      hint = 'Nothing was left behind: every change was rolled back.';
  end if;
  raise notice 'COUPLE/PROFILE RLS TEST PASSED: % of % assertions, all changes rolled back.', total, total;
end $t$;

select 'COUPLE/PROFILE RLS TEST PASSED' as result;
