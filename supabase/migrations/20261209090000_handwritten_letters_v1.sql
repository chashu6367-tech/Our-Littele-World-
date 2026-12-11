-- Our Little World — Handwritten Letters v1. DRAFT: NOT applied to any project until explicitly authorised.
-- One new private bucket (verified, never modified) + two new tables. ALWAYS SHARED between the two partners (there is deliberately no visibility column).
-- Either partner can create, add photos to any handwritten letter, read, and soft-delete. Soft delete only: no Storage DELETE and no Storage UPDATE policy.
-- UNCHANGED on purpose: public.letters and its policies/grants, private.can_see, content_kind, comments/reactions/notifications/activity/timeline, every other bucket.

-- PRE-0) STORAGE POLICY PREFLIGHT (read-only; changes nothing). Existing permissive storage.objects policies are OR-ed with the strict policies created below, so a broad
--    existing policy would silently defeat them. This stops the migration, before anything is created, if any existing policy would let a signed-in user (in no
--    world, or a member of an existing world) read, add, update or delete objects in the handwritten bucket. It never drops or modifies any policy. The same
--    block is re-runnable on its own: supabase/tests/handwritten_storage_policy_preflight.sql.
-- >>> BEGIN storage-policy preflight (this exact block is used by the migration and by supabase/tests/handwritten_storage_policy_preflight.sql) >>>
-- Postgres ORs all PERMISSIVE policies on a table, so ONE existing broad storage.objects policy (using (true), auth.role() = 'authenticated', owner-only, any
-- folder rule without a bucket_id test, ...) would silently grant access to this bucket on top of the strict policies below. This block asks the database itself:
-- as a made-up signed-in user in no world (and, when a world exists, as both partner_one_id and partner_two_id), would any existing policy (other than this feature's own two) allow read / insert / update / delete of an
-- object in the handwritten bucket? It only reads (policy definitions are evaluated against an in-memory probe row; nothing is inserted, and nothing is dropped or changed).
do $hw_preflight$
declare
  c_bucket constant text := 'handwritten-letter-media';
  v_uid    uuid  := gen_random_uuid();                    -- made-up user: signed in, in no world
  v_probes jsonb[];
  v_probe  jsonb;
  v_rls    boolean;
  v_public boolean;
  v_hit    boolean;
  v_done   boolean;
  v_n      int := 0;
  v_msg    text;
  v_world  uuid;
  v_p1     uuid;
  v_p2     uuid;
  v_skip   text := '';
  v_bad    text[] := '{}';
  v_unk    text[] := '{}';
  r        record;
begin
  select c.relrowsecurity into v_rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'storage' and c.relname = 'objects';
  if v_rls is distinct from true then
    raise exception 'HANDWRITTEN STORAGE PREFLIGHT FAILED: row level security is not enabled on storage.objects, so no Storage policy is enforced at all.';
  end if;
  select b.public into v_public from storage.buckets b where b.id = c_bucket;
  if v_public is true then
    raise exception 'HANDWRITTEN STORAGE PREFLIGHT FAILED: bucket "%" already exists and is PUBLIC; its files would be readable by anyone with the URL regardless of policies.', c_bucket;
  end if;

  -- Probe users: a made-up signed-in user in NO world (two paths: an arbitrary one, and one whose first folder is that user's own id, which catches
  -- "folder = auth.uid()" rules that forgot the bucket test) and, if a world already exists, both partner_one_id and partner_two_id on a path inside their own world
  -- (which catches unpinned "member of this world" rules that would bypass this feature's live-photo / soft-delete rules).
  v_probes := array[
    jsonb_build_object('uid', v_uid::text, 'bucket_id', c_bucket, 'name', gen_random_uuid()::text || '/' || gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.png', 'owner_id', v_uid::text, 'owner', v_uid::text, 'created_at', now(), 'updated_at', now()),
    jsonb_build_object('uid', v_uid::text, 'bucket_id', c_bucket, 'name', v_uid::text || '/' || gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.png', 'owner_id', v_uid::text, 'owner', v_uid::text, 'created_at', now(), 'updated_at', now())
  ];
  select w.id, w.partner_one_id, w.partner_two_id into v_world, v_p1, v_p2 from public.couple_worlds w limit 1;
  if v_world is not null and (v_p1 is not null or v_p2 is not null) then
    if v_p1 is not null then
      v_probes := v_probes || jsonb_build_object('uid', v_p1::text, 'bucket_id', c_bucket, 'name', v_world::text || '/' || gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.png', 'owner_id', v_p1::text, 'owner', v_p1::text, 'created_at', now(), 'updated_at', now());
    end if;
    if v_p2 is not null then
      v_probes := v_probes || jsonb_build_object('uid', v_p2::text, 'bucket_id', c_bucket, 'name', v_world::text || '/' || gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.png', 'owner_id', v_p2::text, 'owner', v_p2::text, 'created_at', now(), 'updated_at', now());
    end if;
  else
    v_skip := ' (no world exists yet, so the "member of a world" probes were skipped)';
  end if;

  -- Self-check of the machinery: the trivially true expression must evaluate to true as role authenticated, otherwise "no hits" below would prove nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_probes[1]->>'uid', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_probes[1]->>'uid', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  execute 'select exists (select 1 from jsonb_populate_record(null::storage.objects, $1) as objects where (true))' into v_hit using v_probes[1];
  reset role;
  if v_hit is not true then
    raise exception 'HANDWRITTEN STORAGE PREFLIGHT FAILED: the check could not run as role authenticated, so it cannot prove anything. Nothing was changed.';
  end if;

  for r in
    select p.policyname, p.cmd, v.kind, v.expr
    from pg_policies p
    cross join lateral (values
      ('read',   case when p.cmd in ('SELECT', 'ALL') then p.qual end),
      ('insert', case when p.cmd = 'INSERT' then p.with_check when p.cmd = 'ALL' then coalesce(p.with_check, p.qual) end),
      ('update', case when p.cmd in ('UPDATE', 'ALL') then p.qual end),
      ('delete', case when p.cmd in ('DELETE', 'ALL') then p.qual end)
    ) as v(kind, expr)
    where p.schemaname = 'storage' and p.tablename = 'objects'
      and p.permissive = 'PERMISSIVE'                                   -- RESTRICTIVE policies can only narrow access
      and p.policyname not in ('handwritten_letter_media_objects_select', 'handwritten_letter_media_objects_insert')   -- this feature's own policies
      and (
        'public'::name = any(p.roles)
        or exists (
          select 1 from unnest(p.roles) as pr(role_name)
          join pg_roles rl on rl.rolname = pr.role_name
          where pg_has_role('authenticated', rl.oid, 'USAGE')
        )
      )                                                                 -- policies for public, authenticated, or any custom role authenticated inherits
      and v.expr is not null
    order by p.policyname, v.kind
  loop
    v_done := false;
    foreach v_probe in array v_probes loop
      v_n := v_n + 1;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_probe->>'uid', 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', v_probe->>'uid', true);
      perform set_config('request.jwt.claim.role', 'authenticated', true);
      begin
        set local role authenticated;
        execute format('select exists (select 1 from jsonb_populate_record(null::storage.objects, $1) as objects where (%s))', r.expr) into v_hit using v_probe;
        reset role;
        if v_hit then v_bad := v_bad || format('%s [%s, %s]', r.policyname, r.cmd, r.kind); v_done := true; end if;
      exception
        when insufficient_privilege then null;   -- under role authenticated the policy raises "permission denied": it cannot grant access
        when others then v_unk := v_unk || format('%s [%s, %s]: %s', r.policyname, r.cmd, r.kind, sqlerrm); v_done := true;
      end;
      exit when v_done;
    end loop;
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);

  if cardinality(v_bad) > 0 or cardinality(v_unk) > 0 then
    v_msg := 'HANDWRITTEN STORAGE PREFLIGHT FAILED. Nothing was changed (no policy was dropped or modified).';
    if cardinality(v_bad) > 0 then
      v_msg := v_msg || format(E'\nThese existing storage.objects policies would give a signed-in user access to bucket "%s":\n  - %s', c_bucket, array_to_string(v_bad, E'\n  - '));
    end if;
    if cardinality(v_unk) > 0 then
      v_msg := v_msg || format(E'\nThese policies could not be evaluated, so they cannot be proven safe:\n  - %s', array_to_string(v_unk, E'\n  - '));
    end if;
    raise exception '%', v_msg || E'\nFix: in a separate, reviewed change, limit each listed policy to its own bucket (add  bucket_id = ''<its bucket>''), then re-run this check.';
  end if;
  raise notice 'HANDWRITTEN STORAGE PREFLIGHT PASSED: % policy expression(s) evaluated, none grants a signed-in user any access to bucket "%".%', v_n, c_bucket, v_skip;
end
$hw_preflight$;
-- <<< END storage-policy preflight <<<

-- 0) Private bucket (images only; same size limit and formats as memory-media). Path: <world_id>/<handwritten_letter_id>/<random-uuid>.<ext>
--    SAFE CONFLICT HANDLING: an existing bucket with this id is NEVER modified. It is created only if absent (ON CONFLICT DO NOTHING), and then its
--    configuration is VERIFIED; any mismatch stops the migration with a clear error before any table, policy or function is created. (The Supabase CLI runs a
--    migration file in one transaction, so a failure here leaves nothing behind; if you run it with plain psql, nothing has been created yet at this point.)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('handwritten-letter-media', 'handwritten-letter-media', false, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'])
on conflict (id) do nothing;

do $bucket$
declare b record;
begin
  select id, name, public, file_size_limit, allowed_mime_types into b from storage.buckets where id = 'handwritten-letter-media';
  if b.id is null
     or b.name is distinct from 'handwritten-letter-media'
     or b.public is distinct from false
     or b.file_size_limit is distinct from 52428800
     or b.allowed_mime_types is null
     or cardinality(b.allowed_mime_types) <> 6
     or not (b.allowed_mime_types @> array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif']) then
    raise exception 'Storage bucket "handwritten-letter-media" is missing or already exists with a DIFFERENT configuration (found: name=%, public=%, file_size_limit=%, allowed_mime_types=%; required: private, 52428800 bytes, exactly the six image types jpeg/png/webp/gif/heic/heif). This migration never modifies an existing bucket. Fix or remove that bucket deliberately, then run the migration again.',
      b.name, b.public, b.file_size_limit, b.allowed_mime_types;
  end if;
end
$bucket$;

-- 1) A handwritten letter = a group of photos (one or more), with an optional title.
create table public.handwritten_letters (
  id         uuid primary key default gen_random_uuid(),
  world_id   uuid not null references public.couple_worlds (id) on delete restrict,
  title      text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint handwritten_letters_title_len check (title is null or char_length(btrim(title)) between 1 and 200),
  constraint handwritten_letters_id_world_key unique (id, world_id)   -- target of the composite FK below (photo and letter share one world)
);

create table public.handwritten_letter_photos (
  id                    uuid primary key default gen_random_uuid(),
  handwritten_letter_id uuid not null,
  world_id              uuid not null,
  storage_path          text not null unique,   -- private Storage object path (bucket "handwritten-letter-media")
  file_name             text not null,
  file_size             bigint not null,
  mime_type             text not null,
  uploaded_by           uuid not null references public.profiles (id) on delete restrict,
  created_at            timestamptz not null default now(),
  deleted_at            timestamptz,
  constraint handwritten_letter_photos_letter_fk foreign key (handwritten_letter_id, world_id)
    references public.handwritten_letters (id, world_id) on delete restrict,
  constraint handwritten_letter_photos_file_name_len check (char_length(file_name) between 1 and 200),
  -- Same limits and formats as the Memories image rules (50 MB; jpeg/png/webp/gif/heic/heif). No photo-count limit.
  constraint handwritten_letter_photos_size_bounds check (file_size between 1 and 52428800),
  constraint handwritten_letter_photos_mime check (mime_type in ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif')),
  constraint handwritten_letter_photos_path_shape check (storage_path ~ (
    '^' || world_id::text || '/' || handwritten_letter_id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|heic|heif)$'))
);

-- Newest-first keyset pagination (created_at desc, id desc) and per-letter photo reads.
create index handwritten_letters_world_live_idx       on public.handwritten_letters       (world_id, created_at desc, id desc) where deleted_at is null;
create index handwritten_letter_photos_letter_live_idx on public.handwritten_letter_photos (handwritten_letter_id, created_at, id)   where deleted_at is null;

-- 2) RLS + privileges. Whatever privileges the project's DEFAULT PRIVILEGES handed to these brand-new tables (Supabase normally grants ALL to anon and
--    authenticated on new public tables; an earlier migration in this repo revoked that default, but a restored or re-created project may not carry it) are
--    first REVOKED explicitly, from PUBLIC, anon and authenticated, and only then are the intended few privileges granted back. REVOKE ALL on a table also
--    removes any column-level privileges. So the result does not depend on what the defaults were. world_id / created_by / uploaded_by / storage_path are
--    insert-only; deleted_at is the ONLY updatable column, so nothing else can ever be edited from the client.
alter table public.handwritten_letters       enable row level security;
alter table public.handwritten_letter_photos enable row level security;

revoke all on table public.handwritten_letters, public.handwritten_letter_photos from public, anon, authenticated;

grant select on public.handwritten_letters, public.handwritten_letter_photos to authenticated;
grant insert (world_id, title, created_by) on public.handwritten_letters to authenticated;
grant update (deleted_at)                  on public.handwritten_letters to authenticated;
grant insert (handwritten_letter_id, world_id, storage_path, file_name, file_size, mime_type, uploaded_by) on public.handwritten_letter_photos to authenticated;
grant update (deleted_at)                  on public.handwritten_letter_photos to authenticated;

-- Read: any member of the world. Soft-deleted rows stay readable by the two members on purpose: UPDATE … RETURNING must be able to see the row it just
-- changed (same reason Memories/Journal let the creator see their own deleted rows). The app filters deleted rows out, and Storage access (below) requires live rows.
create policy handwritten_letters_select on public.handwritten_letters for select to authenticated
  using (private.is_world_member(world_id));
create policy handwritten_letters_insert on public.handwritten_letters for insert to authenticated
  with check (created_by = (select auth.uid()) and deleted_at is null and private.is_world_member(world_id));
-- Either partner may soft-delete. The new row must have deleted_at set, so a deleted row cannot be un-deleted through the API.
create policy handwritten_letters_update on public.handwritten_letters for update to authenticated
  using (private.is_world_member(world_id))
  with check (private.is_world_member(world_id) and deleted_at is not null);

create policy handwritten_letter_photos_select on public.handwritten_letter_photos for select to authenticated
  using (private.is_world_member(world_id));
-- Outer columns are qualified with the table name on purpose (unqualified names inside the subquery would resolve to the inner table; see security_rls_v1_fix_media_insert).
create policy handwritten_letter_photos_insert on public.handwritten_letter_photos for insert to authenticated
  with check (
    uploaded_by = (select auth.uid()) and deleted_at is null and private.is_world_member(world_id)
    and exists (select 1 from public.handwritten_letters l
                where l.id = handwritten_letter_photos.handwritten_letter_id and l.world_id = handwritten_letter_photos.world_id and l.deleted_at is null));
create policy handwritten_letter_photos_update on public.handwritten_letter_photos for update to authenticated
  using (private.is_world_member(world_id))
  with check (private.is_world_member(world_id) and deleted_at is not null);

-- 3) Private bucket: see step 0 at the top of this file (it runs first so a mismatch aborts before anything is created).

-- Helpers are SECURITY INVOKER: the caller's own RLS on the two tables still applies. CASE guarantees the regex runs before any uuid cast.
-- READ: a live photo row in a live letter, for a member of that world.
create function private.can_read_handwritten_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$'
    then exists (
      select 1 from public.handwritten_letter_photos ph
      join public.handwritten_letters l on l.id = ph.handwritten_letter_id and l.world_id = ph.world_id
      where ph.storage_path = p_name and ph.deleted_at is null and l.deleted_at is null and private.is_world_member(ph.world_id)) else false end;
$$;
-- UPLOAD: the path points into a live letter of the caller's own world. Either partner may add to any handwritten letter.
create function private.can_upload_handwritten_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|heic|heif)$'
    then exists (
      select 1 from public.handwritten_letters l
      where l.world_id = split_part(p_name, '/', 1)::uuid and l.id = split_part(p_name, '/', 2)::uuid
        and l.deleted_at is null and private.is_world_member(l.world_id)) else false end;
$$;
revoke execute on function private.can_read_handwritten_object(text), private.can_upload_handwritten_object(text) from public, anon;
grant  execute on function private.can_read_handwritten_object(text), private.can_upload_handwritten_object(text) to authenticated;

-- Storage policies (authenticated only).
-- SELECT = a live photo row, OR the uploader's own object for ONE MINUTE after upload. The second branch exists only because Storage inserts with
-- INSERT … RETURNING, which also checks SELECT (same lesson as memories 6.1). It is deliberately NOT "any object in a live letter's folder": orphaned
-- uploads (no photo row) and files of soft-deleted photos become unreadable and unlistable for everyone, the uploader included, after that minute.
-- Signed URLs already issued remain valid until they expire (the app uses 1 hour); soft delete does not revoke them.
-- Relies on storage.objects.owner_id (set by Storage from the JWT sub, text) and created_at: verified by supabase/tests/handwritten_storage_probe.sql
-- and scripts/check-handwritten-storage.mjs on a disposable project BEFORE this is applied anywhere real.
create policy handwritten_letter_media_objects_select on storage.objects for select to authenticated
  using (bucket_id = 'handwritten-letter-media' and (
    private.can_read_handwritten_object(name)
    or (owner_id = (select auth.uid())::text and created_at > now() - interval '1 minute' and private.can_upload_handwritten_object(name))));
create policy handwritten_letter_media_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'handwritten-letter-media' and private.can_upload_handwritten_object(name));
-- No UPDATE policy (objects cannot be overwritten) and NO DELETE policy (files are never removed from the client; soft delete only).

-- ROLLBACK (manual, only if ever needed; dropping the tables deletes handwritten-letter data):
--   drop policy handwritten_letter_media_objects_select on storage.objects; drop policy handwritten_letter_media_objects_insert on storage.objects;
--   drop function private.can_read_handwritten_object(text), private.can_upload_handwritten_object(text);
--   drop table public.handwritten_letter_photos; drop table public.handwritten_letters;
--   Bucket: empty it through the Storage API/dashboard first (direct SQL deletes on storage.objects are blocked), then delete bucket "handwritten-letter-media".
