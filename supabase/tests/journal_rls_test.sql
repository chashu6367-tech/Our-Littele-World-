-- Journal RLS + validation test. Run ONLY AFTER the Journal integrity migration (20261128120000_journal_v1) has been applied to the database under test
-- (a disposable local database, or the live one only after the owner has separately approved and applied that migration). Never run it before.
--
-- HOW TO RUN (a failed assertion must fail the run):
--     psql "$DIRECT_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/journal_rls_test.sql ; echo "exit code: $?"      # exit code 0 = every assertion passed
--   or paste the whole file into the Supabase SQL editor and run it once: any failure is a red error, a pass ends with a PASSED row.
-- Replace the three uuids below (world id, partner one id, partner two id). An un-replaced '<...>' placeholder fails immediately (invalid uuid).
--
-- WHAT IT DOES: all scenarios run inside one sub-transaction that ALWAYS ends in a rollback (a private error code T0001 forces it), so the
-- database is left unchanged. Notifications/activity have no client INSERT grant, so they are seeded as the privileged role and READ back as
-- the partners. Every row it creates carries a per-run tag (title/body/comment/notification text), and the post-rollback residue checks look
-- only at rows with that tag or that point at the test entries, never at unrelated existing data.
--
-- HOW IT FAILS:
--   * a false assertion  -> after the rollback, ERROR 'JOURNAL RLS TEST FAILED: n of m assertions failed: <labels>' (SQLSTATE T0002)
--   * a wrong error type -> every negative check handles ONE specific SQLSTATE (42501 insufficient_privilege for RLS / missing grants,
--                           23514 check_violation + the exact constraint name for data rules, 23502 not_null_violation). Any other error is NOT
--                           caught: it aborts the whole script with its real message, so an unexpected failure can never count as a pass.
--   * a wrong number of assertions (a check silently skipped) also fails (T0002); a wrong setup (uuids not this world's partners) fails (T0003).
--
-- KNOWN, DEFERRED GAP (pinned on purpose, labelled KNOWN-GAP): private.can_see('journal_entry', ...) has no deleted_at filter, so it is still TRUE for a
-- creator's OWN soft-deleted entry (the partner can never see it: journal_select hides it). Places, songs and letters were fixed in their own
-- migrations; the Journal fix is deferred because it needs a can_see change. When that fix lands, flip the three KNOWN-GAP assertions (H3, H4, H4b).

do $t$
declare
  w   uuid := '<WORLD_ID>';
  p1  uuid := '<PARTNER_ONE_ID>';
  p2  uuid := '<PARTNER_TWO_ID>';
  o   uuid := gen_random_uuid();
  tag text := 'JTEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 76;
  s uuid; pr uuid; s2 uuid; s3 uuid; ids uuid[] := '{}';
  n int; b boolean; v text; fp text; fp2 text; cn text;
  res jsonb := '{}'::jsonb;
  total int; failed int; failed_list text;
begin
  if not exists (select 1 from public.couple_worlds c where c.id = w and p1 <> p2 and array[p1, p2] @> array[c.partner_one_id, c.partner_two_id]) then
    raise exception using errcode = 'T0003', message = 'Test setup is wrong: the three uuids must be this world and its two partners.';
  end if;

  begin
    -- K: policies, grants and can_see are exactly what they should be (fingerprints taken from a disposable local database built from the repository migrations; policies, grants and can_see are identical before and after the Journal migration).
    -- The grant fingerprint uses pg_catalog (has_column_privilege), so it does not depend on which role runs the test; whitespace is normalised for can_see so CRLF/LF checkouts compare equal.
    reset role;
    select md5(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''),'|' order by policyname)) into fp from pg_policies where schemaname='public' and tablename='journal_entries';
    res := res || jsonb_build_object('K1 journal policies unchanged', fp = '37f391a4e49347e631112c13e3dac41f');
    select md5(string_agg(r||':'||p||':'||a.attname,'|' order by r,p,a.attname)) into fp from pg_attribute a cross join (values ('anon'),('authenticated')) rr(r) cross join (values ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) pp(p) where a.attrelid='public.journal_entries'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege(r,'public.journal_entries',a.attname,p);
    select string_agg(r||':'||p, ',' order by r,p) into fp2 from (values ('anon'),('authenticated')) rr(r) cross join (values ('DELETE'),('TRUNCATE'),('TRIGGER')) pp(p) where has_table_privilege(r,'public.journal_entries',p);
    res := res || jsonb_build_object('K2 journal column grants unchanged (anon + authenticated; no table-level DELETE/TRUNCATE/TRIGGER)', fp = '9bb878acb013bc6fd1acd0efdad9d28b' and fp2 is null);
    res := res || jsonb_build_object('K3 body + title constraints present with their exact definitions, and the live-date index', exists (select 1 from pg_constraint where conrelid='public.journal_entries'::regclass and conname='journal_entries_body_check' and md5(regexp_replace(pg_get_constraintdef(oid),'\s+',' ','g'))='0e43f303ef3c8ad17c2a5c5dc4fa1b9c') and exists (select 1 from pg_constraint where conrelid='public.journal_entries'::regclass and conname='journal_entries_title_len' and md5(regexp_replace(pg_get_constraintdef(oid),'\s+',' ','g'))='5f339683b0c54e315ba3643885bc3810') and exists (select 1 from pg_indexes where schemaname='public' and tablename='journal_entries' and indexname='journal_world_date_idx'));
    select md5(regexp_replace(prosrc, '\s+', ' ', 'g')) into fp from pg_proc where oid='private.can_see(public.content_kind,uuid,uuid)'::regprocedure;
    res := res || jsonb_build_object('K4 can_see unchanged by Journal v1 (same body as after letters_v1; whitespace-normalised)', fp = '60a2a8bdd9ac72e4b00770640fc9eddb');
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-shared','shared body','shared',p1) returning id into s;
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-private','private secret body','private',p1) returning id into pr;
    res := res || jsonb_build_object('A1 create shared + private entries as p1', true);
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x','',p1); res := res || jsonb_build_object('A2 empty body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A2 empty body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',E'  \n\t \r\n ',p1); res := res || jsonb_build_object('A3 whitespace-only body (spaces, tabs, newlines, CR, mixed) rejected by the intended rule', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3 whitespace-only body (spaces, tabs, newlines, CR, mixed) rejected by the intended rule', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x','     ',p1); res := res || jsonb_build_object('A3a spaces-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3a spaces-only body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',E'\t\t',p1); res := res || jsonb_build_object('A3b tab-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3b tab-only body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',E'\n\n',p1); res := res || jsonb_build_object('A3c newline-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3c newline-only body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',E'\r\r\n',p1); res := res || jsonb_build_object('A3d carriage-return-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3d carriage-return-only body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',E'\f\x0b',p1); res := res || jsonb_build_object('A3e form-feed / vertical-tab-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A3e form-feed / vertical-tab-only body rejected', cn = 'journal_entries_body_check'); end;
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-x',repeat('a',20001),p1); res := res || jsonb_build_object('A4 body over 20000 chars rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A4 body over 20000 chars rejected', cn = 'journal_entries_body_check'); end;
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-max',repeat('a',20000),'private',p1);
    res := res || jsonb_build_object('A5 body of exactly 20000 chars accepted', true);
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-pad',E' \n real words \t\r\n ','private',p1);
    res := res || jsonb_build_object('A5b body with real text inside surrounding whitespace accepted', true);
    insert into public.journal_entries(world_id,body,visibility,created_by) values (w,tag||' untitled','private',p1);
    res := res || jsonb_build_object('A6 title is optional (NULL accepted)', true);
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,repeat('a',200),tag||' t200','private',p1);
    res := res || jsonb_build_object('A6b title of exactly 200 chars accepted', true);
    begin insert into public.journal_entries(world_id,title,body,created_by) values (w,repeat('a',201),'x',p1); res := res || jsonb_build_object('A7 title over 200 chars rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A7 title over 200 chars rejected', cn = 'journal_entries_title_len'); end;
    insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-date','x',p1) returning entry_date = current_date into b;
    res := res || jsonb_build_object('A10 entry_date defaults to the server current_date', b);
    insert into public.journal_entries(world_id,title,body,entry_date,created_by) values (w,tag||'-back','x','2020-01-01',p1);
    res := res || jsonb_build_object('A11 entry_date can be set explicitly (backdated)', true);
    begin insert into public.journal_entries(world_id,title,body,entry_date,created_by) values (w,tag||'-x','x',null,p1); res := res || jsonb_build_object('A12 null entry_date rejected', false); exception when not_null_violation then res := res || jsonb_build_object('A12 null entry_date rejected', true); end;
    begin update public.journal_entries set body=E' \t\n' where id=s; res := res || jsonb_build_object('A8 update to whitespace-only body rejected', false); exception when check_violation then get stacked diagnostics cn = constraint_name; res := res || jsonb_build_object('A8 update to whitespace-only body rejected', cn = 'journal_entries_body_check'); end;
    insert into public.journal_entries(world_id,title,body,created_by) values (w,tag||'-default','x',p1) returning visibility::text into v;
    res := res || jsonb_build_object('A9 visibility defaults to private', v='private');
    reset role;
    insert into public.notifications(world_id,recipient_id,type,title,reference_type,reference_id) values (w,p2,'new_content',tag||'-n-priv','journal_entry',pr),(w,p2,'new_content',tag||'-n-shared','journal_entry',s);
    insert into public.activity_events(world_id,actor_id,event_type,reference_type,reference_id) values (w,p1,'created','journal_entry',pr),(w,p1,'created','journal_entry',s);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('C1 partner sees only the shared entry', (select count(*) from public.journal_entries where id in (s,pr))=1);
    res := res || jsonb_build_object('C2 partner cannot read private entry by id', (select count(*) from public.journal_entries where id=pr)=0);
    res := res || jsonb_build_object('C3 partner search finds no private title/body', (select count(*) from public.journal_entries where title like tag||'%' and (title ilike '%private%' or body ilike '%secret%'))=0);
    res := res || jsonb_build_object('C4 partner count of this test entries excludes every private entry', (select count(*) from public.journal_entries where title like tag||'%')=1);
    res := res || jsonb_build_object('C5 notification about private entry hidden', (select count(*) from public.notifications where reference_id=pr)=0);
    res := res || jsonb_build_object('C6 notification about shared entry visible', (select count(*) from public.notifications where reference_id=s)=1);
    res := res || jsonb_build_object('C7 activity about private entry hidden', (select count(*) from public.activity_events where reference_id=pr)=0);
    res := res || jsonb_build_object('C8 activity about shared entry visible', (select count(*) from public.activity_events where reference_id=s)=1);
    update public.journal_entries set title=tag||'-hacked' where id in (s,pr); get diagnostics n=row_count;
    res := res || jsonb_build_object('D1 partner cannot edit p1 entries', n=0);
    update public.journal_entries set entry_date='2001-01-01' where id in (s,pr); get diagnostics n=row_count;
    res := res || jsonb_build_object('D4 partner cannot change the journal date of p1 entries', n=0);
    update public.journal_entries set deleted_at=now() where id=s; get diagnostics n=row_count;
    res := res || jsonb_build_object('D2 partner cannot soft-delete p1 entry', n=0);
    begin delete from public.journal_entries where id=s; res := res || jsonb_build_object('D3 no client DELETE', false); exception when insufficient_privilege then res := res || jsonb_build_object('D3 no client DELETE', true); end;
    begin insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-spoof','x','shared',p1); res := res || jsonb_build_object('E1 spoofed created_by rejected', false); exception when insufficient_privilege then res := res || jsonb_build_object('E1 spoofed created_by rejected', true); end;
    begin insert into public.journal_entries(world_id,title,body,visibility,created_by) values (gen_random_uuid(),tag||'-spoof','x','shared',p2); res := res || jsonb_build_object('E2 spoofed world_id rejected', false); exception when insufficient_privilege then res := res || jsonb_build_object('E2 spoofed world_id rejected', true); end;
    begin insert into public.journal_entries(world_id,title,body,visibility,created_by,deleted_at) values (w,tag||'-spoof','x','shared',p2,now()); res := res || jsonb_build_object('E2b cannot insert pre-deleted row', false); exception when insufficient_privilege then res := res || jsonb_build_object('E2b cannot insert pre-deleted row', true); end;
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-p2','from p2','shared',p2) returning id into s2;
    insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-p2-private','p2 secret','private',p2) returning id into s3;
    res := res || jsonb_build_object('E3 partner can create shared + private (equal capability)', true);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    begin update public.journal_entries set created_by=p2 where id=s; res := res || jsonb_build_object('F1 created_by immutable', false); exception when insufficient_privilege then res := res || jsonb_build_object('F1 created_by immutable', true); end;
    begin update public.journal_entries set world_id=gen_random_uuid() where id=s; res := res || jsonb_build_object('F2 world_id immutable', false); exception when insufficient_privilege then res := res || jsonb_build_object('F2 world_id immutable', true); end;
    update public.journal_entries set visibility='private' where id=s2; get diagnostics n=row_count;
    res := res || jsonb_build_object('F3 p1 cannot change p2 entry visibility', n=0);
    res := res || jsonb_build_object('F4 p1 cannot read p2 private entry', (select count(*) from public.journal_entries where id=s3)=0);
    update public.journal_entries set visibility='private' where id=s; get diagnostics n=row_count;
    res := res || jsonb_build_object('G0 creator can switch to private', n=1);
    update public.journal_entries set entry_date='2024-06-01', title=tag||'-shared', body='edited body' where id=s; get diagnostics n=row_count;
    res := res || jsonb_build_object('G0b creator can edit title, body and journal date', n=1);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('G1 shared->private hides it from partner', (select count(*) from public.journal_entries where id=s)=0);
    res := res || jsonb_build_object('G2 its notification is hidden too', (select count(*) from public.notifications where reference_id=s)=0);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    update public.journal_entries set visibility='shared' where id=s;
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('G3 private->shared shows it again', (select count(*) from public.journal_entries where id=s)=1);
    insert into public.comments(world_id,author_id,content_type,content_id,body) values (w,p2,'journal_entry',s,tag||'-c');
    insert into public.reactions(world_id,user_id,content_type,content_id,reaction_type) values (w,p2,'journal_entry',s,'love');
    res := res || jsonb_build_object('H0 partner can comment + react on a live shared entry', true);
    begin insert into public.comments(world_id,author_id,content_type,content_id,body) values (w,p2,'journal_entry',pr,tag||'-x'); res := res || jsonb_build_object('H0b partner cannot comment on a private entry', false); exception when insufficient_privilege then res := res || jsonb_build_object('H0b partner cannot comment on a private entry', true); end;
    b := private.can_see('journal_entry',pr,w);
    res := res || jsonb_build_object('H0c can_see(private entry) false for partner', not b);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    update public.journal_entries set deleted_at=now() where id=s; get diagnostics n=row_count;
    res := res || jsonb_build_object('H1 creator can soft-delete', n=1);
    res := res || jsonb_build_object('H2 creator still reads own deleted row (convention)', (select count(*) from public.journal_entries where id=s)=1);
    b := private.can_see('journal_entry',s,w);
    res := res || jsonb_build_object('H3 KNOWN-GAP (deferred can_see fix): can_see(deleted entry) is still TRUE for the creator', b);
    begin insert into public.comments(world_id,author_id,content_type,content_id,body) values (w,p1,'journal_entry',s,tag||'-x'); res := res || jsonb_build_object('H4 KNOWN-GAP (deferred can_see fix): creator can still comment on their own deleted entry', true); exception when insufficient_privilege then res := res || jsonb_build_object('H4 KNOWN-GAP (deferred can_see fix): creator can still comment on their own deleted entry', false); end;
    begin insert into public.reactions(world_id,user_id,content_type,content_id,reaction_type) values (w,p1,'journal_entry',s,'love'); res := res || jsonb_build_object('H4b KNOWN-GAP (deferred can_see fix): creator can still react to their own deleted entry', true); exception when insufficient_privilege then res := res || jsonb_build_object('H4b KNOWN-GAP (deferred can_see fix): creator can still react to their own deleted entry', false); end;
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('H5 partner cannot read deleted shared entry', (select count(*) from public.journal_entries where id=s)=0);
    res := res || jsonb_build_object('H5b partner sees exactly their own 2 test entries (p1 deleted/private ones excluded)', (select count(*) from public.journal_entries where title like tag||'%')=2);
    b := private.can_see('journal_entry',s,w);
    res := res || jsonb_build_object('H6 can_see(deleted entry) false for partner', not b);
    begin insert into public.comments(world_id,author_id,content_type,content_id,body) values (w,p2,'journal_entry',s,tag||'-x'); res := res || jsonb_build_object('H7 partner cannot comment on deleted entry', false); exception when insufficient_privilege then res := res || jsonb_build_object('H7 partner cannot comment on deleted entry', true); end;
    begin insert into public.reactions(world_id,user_id,content_type,content_id,reaction_type) values (w,p2,'journal_entry',s,'hug'); res := res || jsonb_build_object('H7b partner cannot react to deleted entry', false); exception when insufficient_privilege then res := res || jsonb_build_object('H7b partner cannot react to deleted entry', true); end;
    res := res || jsonb_build_object('H8 existing comment on deleted entry hidden', (select count(*) from public.comments where content_id=s)=0);
    res := res || jsonb_build_object('H8b existing reaction on deleted entry hidden', (select count(*) from public.reactions where content_id=s)=0);
    res := res || jsonb_build_object('H9 notification for deleted entry hidden', (select count(*) from public.notifications where reference_id=s)=0);
    res := res || jsonb_build_object('H10 activity for deleted entry hidden', (select count(*) from public.activity_events where reference_id=s)=0);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p1,'role','authenticated')::text, true); set local role authenticated;
    update public.journal_entries set deleted_at=null where id=s;
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',p2,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('H11 restored entry visible again', (select count(*) from public.journal_entries where id=s)=1);
    res := res || jsonb_build_object('H12 existing comments (the partner''s and the creator''s pinned one) reappear after restore', (select count(*) from public.comments where content_id=s)=2);
    reset role; perform set_config('request.jwt.claims', jsonb_build_object('sub',o,'role','authenticated')::text, true); set local role authenticated;
    res := res || jsonb_build_object('I1 unrelated user sees no entries at all', (select count(*) from public.journal_entries)=0);
    begin insert into public.journal_entries(world_id,title,body,visibility,created_by) values (w,tag||'-x','x','shared',o); res := res || jsonb_build_object('I2 unrelated user cannot insert', false); exception when insufficient_privilege then res := res || jsonb_build_object('I2 unrelated user cannot insert', true); end;
    b := private.can_see('journal_entry',s,w);
    res := res || jsonb_build_object('I3 can_see false for unrelated user', not b);
    reset role; set local role anon;
    begin perform 1 from public.journal_entries; res := res || jsonb_build_object('J1 anon cannot read entries', false); exception when insufficient_privilege then res := res || jsonb_build_object('J1 anon cannot read entries', true); end;
    reset role;
    ids := array[s,pr,s2,s3];
    -- always roll everything back; the variables (res, ids, tag) survive the rollback, the database changes do not
    raise exception using errcode = 'T0001', message = 'rollback';
  exception when sqlstate 'T0001' then null;
  end;

  -- Z: residue. The database is back to its starting state, and we look ONLY at rows made by this run (tag / the test entries' ids).
  reset role;
  res := res || jsonb_build_object('Z1 no test entries remain',        (select count(*) from public.journal_entries where title like tag || '%' or body like tag || '%') = 0);
  res := res || jsonb_build_object('Z2 no test comments remain',       (select count(*) from public.comments where body like tag || '%' or (content_type = 'journal_entry' and content_id = any(ids))) = 0);
  res := res || jsonb_build_object('Z3 no test reactions remain',      (select count(*) from public.reactions where content_type = 'journal_entry' and content_id = any(ids)) = 0);
  res := res || jsonb_build_object('Z4 no test notifications remain',  (select count(*) from public.notifications where title like tag || '%' or (reference_type = 'journal_entry' and reference_id = any(ids))) = 0);
  res := res || jsonb_build_object('Z5 no test activity remains',      (select count(*) from public.activity_events where reference_type = 'journal_entry' and reference_id = any(ids)) = 0);

  select count(*), count(*) filter (where value <> 'true'::jsonb), string_agg(key, ' | ' order by key) filter (where value <> 'true'::jsonb)
    into total, failed, failed_list from jsonb_each(res);
  if failed > 0 or total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('JOURNAL RLS TEST FAILED: %s of %s assertions failed (expected %s assertions): %s', failed, total, expected_checks, coalesce(failed_list, 'none; the assertion count is wrong')),
      hint = 'Nothing was left behind: every change was rolled back.';
  end if;
  raise notice 'JOURNAL RLS TEST PASSED: % of % assertions, all changes rolled back.', total, total;
end $t$;

select 'JOURNAL RLS TEST PASSED' as result;
