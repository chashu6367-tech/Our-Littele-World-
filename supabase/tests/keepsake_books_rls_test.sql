-- Our Little World — Keepsake Books v1 RLS, Bucket & Immutability Test.
-- DRAFT. Run ONLY on a DISPOSABLE project/database after applying migration 20261217120000_keepsake_books_v1.sql.
-- Never run against production. Rolls back cleanly at the end via SQLSTATE T0001.

create or replace function pg_temp.ks_as(u uuid) returns void language plpgsql as $f$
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
  tag text := 'KSTEST-' || replace(gen_random_uuid()::text, '-', '');
  expected_checks constant int := 23;

  stranger    uuid := gen_random_uuid();
  other_world uuid;
  other_u1    uuid;
  other_u2    uuid;

  b1    uuid;
  b_oth uuid;
  p_path text;
  o_path text;

  res jsonb := '{}'::jsonb;
  total int;
  failed int;
  failed_list text;
  leftover int;
  n int;
  i int;
  ok boolean;
  cn text;
  hit boolean;
begin
  if not exists (
    select 1 from public.couple_worlds c
    where c.id = w and p1 <> p2 and array[p1, p2] @> array[c.partner_one_id, c.partner_two_id]
  ) then
    raise exception using errcode = 'T0003',
      message = 'Test setup is wrong: replace <WORLD_ID>, <PARTNER_ONE_ID>, and <PARTNER_TWO_ID>.';
  end if;

  begin
    ------------------------------------------------------------------ K: structure, grants, bucket & policies
    reset role;
    res := res || jsonb_build_object(
      'K1 RLS enabled on keepsake_books and keepsake_book_pages',
      (select count(*) from pg_class where oid in ('public.keepsake_books'::regclass, 'public.keepsake_book_pages'::regclass) and relrowsecurity) = 2
    );

    res := res || jsonb_build_object(
      'K2 PUBLIC and anon hold zero privileges on keepsake tables',
      not exists (
        select 1 from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid in ('public.keepsake_books'::regclass, 'public.keepsake_book_pages'::regclass)
          and x.grantee in (0, 'anon'::regrole)
      ) and not exists (
        select 1 from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid in ('public.keepsake_books'::regclass, 'public.keepsake_book_pages'::regclass)
          and x.grantee in (0, 'anon'::regrole)
      )
    );

    res := res || jsonb_build_object(
      'K3 authenticated holds SELECT only on keepsake tables (no INSERT/UPDATE/DELETE)',
      (
        select coalesce(string_agg(distinct c.relname || ':' || x.privilege_type, ',' order by c.relname || ':' || x.privilege_type), '')
        from pg_class c, lateral aclexplode(c.relacl) x
        where c.oid in ('public.keepsake_books'::regclass, 'public.keepsake_book_pages'::regclass)
          and x.grantee = 'authenticated'::regrole
      ) = 'keepsake_book_pages:SELECT,keepsake_books:SELECT'
      and not exists (
        select 1 from pg_attribute a, lateral aclexplode(a.attacl) x
        where a.attrelid in ('public.keepsake_books'::regclass, 'public.keepsake_book_pages'::regclass)
          and x.grantee = 'authenticated'::regrole
      )
    );

    res := res || jsonb_build_object(
      'K4 keepsake tables expose SELECT policies only',
      (select string_agg(tablename || ':' || policyname || ':' || cmd, ',' order by tablename, policyname)
       from pg_policies
       where schemaname = 'public' and tablename in ('keepsake_books', 'keepsake_book_pages'))
      = 'keepsake_book_pages:keepsake_book_pages_select:SELECT,keepsake_books:keepsake_books_select:SELECT'
    );

    res := res || jsonb_build_object(
      'K5 keepsake-books bucket is private, 50 MB, and image MIME restricted',
      exists (
        select 1 from storage.buckets
        where id = 'keepsake-books'
          and public = false
          and file_size_limit = 52428800
          and cardinality(allowed_mime_types) = 3
          and allowed_mime_types @> array['image/webp', 'image/jpeg', 'image/png']
      )
    );

    res := res || jsonb_build_object(
      'K6 storage.objects has exactly one SELECT policy for keepsake-books and zero write policies',
      (select string_agg(policyname || ':' || cmd, ',' order by policyname)
       from pg_policies
       where schemaname = 'storage' and tablename = 'objects' and policyname like 'keepsake\_books\_objects\_%')
      = 'keepsake_books_objects_select:SELECT'
      and not exists (
        select 1 from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
          and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
          and coalesce(qual, '') || coalesce(with_check, '') like '%keepsake-books%'
      )
    );

    res := res || jsonb_build_object(
      'K7 private.can_read_keepsake_object ACL denies public/anon and grants authenticated',
      not exists (
        select 1
        from pg_catalog.pg_proc p,
          lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
        where p.oid = 'private.can_read_keepsake_object(text)'::regprocedure
          and x.grantee = 0
          and x.privilege_type = 'EXECUTE'
      )
      and not has_function_privilege('anon', 'private.can_read_keepsake_object(text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'private.can_read_keepsake_object(text)', 'EXECUTE')
    );

    ------------------------------------------------------------------ A: seed fixtures as postgres/service_role and verify access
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
      insert into public.couple_worlds (name, partner_one_id, partner_two_id) values (tag || '-other-world', other_u1, other_u2) returning id into other_world;
    end if;

    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (stranger, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', tag || '-stranger@example.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

    insert into public.keepsake_books (world_id, slug, eyebrow, title, subtitle, dedication, author_line, page_count)
    values (
      w,
      lower(replace(tag, '-', '')) || '-way',
      'OUR YASHNA WORLD · SPECIAL COLLECTION',
      'The Way She Saw Me',
      'A Man with True Friendship',
      '27 pages. Your handwriting.',
      'AN ORIGINAL BOOK BY CHANDANA',
      27
    ) returning id into b1;

    for i in 1..27 loop
      p_path := w::text || '/' || b1::text || '/page-' || lpad(i::text, 2, '0') || '.webp';
      insert into public.keepsake_book_pages (
        book_id, world_id, page_number, is_cover, is_blank, storage_path, width, height, file_size, mime_type, alt_text
      ) values (
        b1, w, i, i = 1, false, p_path, 1200, 1600, 42000, 'image/webp',
        case when i = 1 then 'Notebook cover' when i = 27 then 'Back cover of The Way She Saw Me' else 'Handwritten page ' || i end
      );
      insert into storage.objects (bucket_id, name, owner_id) values ('keepsake-books', p_path, p1);
    end loop;

    insert into public.keepsake_books (world_id, slug, eyebrow, title, author_line, page_count)
    values (other_world, lower(replace(tag, '-', '')) || '-other', 'COLLECTION', 'Other Book', 'BY SOMEONE', 1)
    returning id into b_oth;
    o_path := other_world::text || '/' || b_oth::text || '/page-01.webp';
    insert into public.keepsake_book_pages (book_id, world_id, page_number, is_cover, is_blank, storage_path, width, height, file_size, mime_type, alt_text)
    values (b_oth, other_world, 1, true, false, o_path, 800, 1000, 12000, 'image/webp', 'Other cover');
    insert into storage.objects (bucket_id, name, owner_id) values ('keepsake-books', o_path, other_u1);

    p_path := w::text || '/' || b1::text || '/page-01.webp';

    -- A1: Partner 1 sees all 27 pages and Storage object, not other_world
    perform pg_temp.ks_as(p1);
    select count(*) into n from public.keepsake_book_pages where book_id = b1;
    select private.can_read_keepsake_object(p_path) into hit;
    res := res || jsonb_build_object('A1 partner one reads all 27 pages and Storage object', n = 27 and hit = true);

    select count(*) into n from public.keepsake_books where id = b_oth;
    select count(*) into i from storage.objects where bucket_id = 'keepsake-books' and name = o_path;
    res := res || jsonb_build_object('A2 partner one cannot read other world book or Storage object', n = 0 and i = 0);

    -- A3: Partner 2 has equal read access to all 27 pages and Storage objects
    perform pg_temp.ks_as(p2);
    select count(*) into n from public.keepsake_book_pages where book_id = b1;
    select count(*) into i from storage.objects where bucket_id = 'keepsake-books' and name like (w::text || '/' || b1::text || '/%');
    res := res || jsonb_build_object('A3 partner two has equal read access to all 27 pages and objects', n = 27 and i = 27);

    -- A4: Cross-world partner sees zero books, pages, or Storage objects in w
    perform pg_temp.ks_as(other_u1);
    select count(*) into n from public.keepsake_books where id = b1;
    select count(*) into i from storage.objects where bucket_id = 'keepsake-books' and name = p_path;
    res := res || jsonb_build_object('A4 cross-world member sees zero books or Storage objects from w', n = 0 and i = 0);

    -- A5: Non-world stranger sees zero rows and private.can_read_keepsake_object returns false
    perform pg_temp.ks_as(stranger);
    select count(*) into n from public.keepsake_books where id = b1;
    select private.can_read_keepsake_object(p_path) into hit;
    res := res || jsonb_build_object('A5 non-world stranger sees zero books and Storage helper returns false', n = 0 and hit = false);

    -- A6: anon cannot query tables or storage helper
    perform pg_temp.ks_as(null);
    ok := true;
    begin
      select count(*) into n from public.keepsake_books;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      select private.can_read_keepsake_object(p_path) into hit;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    res := res || jsonb_build_object('A6 anon denied SELECT on tables and EXECUTE on helper', ok);

    -- A7: Authenticated partners cannot INSERT/UPDATE/DELETE keepsake_books or keepsake_book_pages
    perform pg_temp.ks_as(p1);
    ok := true;
    begin
      insert into public.keepsake_books (world_id, slug, eyebrow, title, author_line, page_count)
      values (w, 'hacked', 'E', 'T', 'A', 1);
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.keepsake_books set title = 'Modified' where id = b1;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.keepsake_book_pages where book_id = b1;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into storage.objects (bucket_id, name, owner_id)
      values ('keepsake-books', w::text || '/' || b1::text || '/page-99.webp', p1);
      ok := false;
    exception when insufficient_privilege then null;
    end;
    res := res || jsonb_build_object('A7 authenticated partner cannot mutate keepsake books, pages, or bucket', ok);

    -- A8: Constraints reject cover+blank conflict, malformed Storage paths, and cross-world page FK
    reset role;
    ok := true;
    begin
      insert into public.keepsake_book_pages (
        book_id, world_id, page_number, is_cover, is_blank, storage_path, width, height, file_size, mime_type, alt_text
      ) values (
        b1, w, 99, true, true, w::text || '/' || b1::text || '/page-99.webp', 100, 100, 100, 'image/webp', 'bad'
      );
      ok := false;
    exception when check_violation then
      get stacked diagnostics cn = constraint_name;
      if cn <> 'keepsake_book_pages_cover_not_blank' then ok := false; end if;
    end;
    begin
      insert into public.keepsake_book_pages (
        book_id, world_id, page_number, is_cover, is_blank, storage_path, width, height, file_size, mime_type, alt_text
      ) values (
        b1, w, 98, false, false, 'not-a-valid-path.webp', 100, 100, 100, 'image/webp', 'bad'
      );
      ok := false;
    exception when check_violation then
      get stacked diagnostics cn = constraint_name;
      if cn <> 'keepsake_book_pages_path_shape' then ok := false; end if;
    end;
    begin
      insert into public.keepsake_book_pages (
        book_id, world_id, page_number, is_cover, is_blank, storage_path, width, height, file_size, mime_type, alt_text
      ) values (
        b1, other_world, 97, false, false, other_world::text || '/' || b1::text || '/page-97.webp', 100, 100, 100, 'image/webp', 'bad'
      );
      ok := false;
    exception when foreign_key_violation then null;
    end;
    res := res || jsonb_build_object('A8 constraints enforce cover-not-blank, path shape, and composite world FK', ok);

    -- A9: Malformed names return false safely without uuid cast error
    perform pg_temp.ks_as(p1);
    res := res || jsonb_build_object(
      'A9 private.can_read_keepsake_object returns false on malformed or PDF paths',
      private.can_read_keepsake_object('../../etc/passwd') = false
      and private.can_read_keepsake_object(w::text || '/' || b1::text || '/book.pdf') = false
    );

    -- A10: Pages order cleanly 1..27 with single cover and non-blank pages 26 & 27
    select count(*) filter (where is_cover), count(*) filter (where is_blank), min(page_number), max(page_number)
    into n, i, leftover, total
    from public.keepsake_book_pages
    where book_id = b1;
    res := res || jsonb_build_object(
      'A10 27 pages maintain single cover and non-blank closing/back cover pages',
      n = 1 and i = 0 and leftover = 1 and total = 27
    );

    -- A11: Storage objects are never deleted by client (either blocked by grant or 0 rows via RLS)
    perform pg_temp.ks_as(p1);
    ok := false;
    begin
      delete from storage.objects where bucket_id = 'keepsake-books' and name = p_path;
      get diagnostics n = row_count;
      ok := (n = 0);
    exception when insufficient_privilege then
      ok := true;
    end;
    reset role;
    select exists (select 1 from storage.objects where bucket_id = 'keepsake-books' and name = p_path) into hit;
    res := res || jsonb_build_object('A11 authenticated cannot delete keepsake storage objects', ok and hit);

    -- A12: Storage objects are never updated/overwritten by either partner
    perform pg_temp.ks_as(p2);
    ok := false;
    begin
      update storage.objects
      set name = w::text || '/' || b1::text || '/page-99.webp'
      where bucket_id = 'keepsake-books' and name = p_path;
      get diagnostics n = row_count;
      ok := (n = 0);
    exception when insufficient_privilege then
      ok := true;
    end;
    reset role;
    select exists (select 1 from storage.objects where bucket_id = 'keepsake-books' and name = p_path) into hit;
    res := res || jsonb_build_object('A12 authenticated cannot update keepsake storage objects', ok and hit);

    -- A13: Partner 2 can still read cover page_number = 1 specifically
    perform pg_temp.ks_as(p2);
    select page_number = 1 and is_cover into ok from public.keepsake_book_pages where book_id = b1 and page_number = 1;
    res := res || jsonb_build_object('A13 partner two queries cover page cleanly', ok = true);

    -- A14: Book metadata matches approved title & page count
    select title = 'The Way She Saw Me' and page_count = 27 into ok from public.keepsake_books where id = b1;
    res := res || jsonb_build_object('A14 book metadata matches expected title and page count', ok = true);

    raise exception using errcode = 'T0001', message = 'forced rollback';
  exception when sqlstate 'T0001' then
    null;
  end;

  ------------------------------------------------------------------ Z: rollback residue verification
  reset role;
  select count(*) into leftover from public.keepsake_books where id in (b1, b_oth);
  res := res || jsonb_build_object('Z1 rollback left no keepsake_books behind', leftover = 0);

  select count(*) into leftover from public.keepsake_book_pages where book_id in (b1, b_oth);
  res := res || jsonb_build_object('Z2 rollback left no keepsake_book_pages behind', leftover = 0);

  select count(*), count(*) filter (where not value::boolean), string_agg(key, '; ') filter (where not value::boolean)
  into total, failed, failed_list
  from jsonb_each_text(res);

  if total <> expected_checks then
    raise exception using errcode = 'T0002',
      message = format('KEEPSAKE BOOKS TEST FAILED: expected %s assertions but ran %s', expected_checks, total);
  end if;
  if failed > 0 then
    raise exception using errcode = 'T0002',
      message = format('KEEPSAKE BOOKS TEST FAILED: %s of %s assertions failed: %s', failed, total, failed_list);
  end if;

  raise notice 'KEEPSAKE BOOKS TEST PASSED: % of % assertions', total - failed, total;
end
$t$;

select 'PASSED' as keepsake_books_rls_test;
