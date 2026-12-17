-- Our Little World — Keepsake Books v1 (Special Collections: e.g. "The Way She Saw Me").
-- DRAFT: Reviewable migration only. Do NOT execute automatically against production.
-- One private Storage bucket ('keepsake-books') + two read-only tables ('keepsake_books', 'keepsake_book_pages').
-- Equal read access for both partners of the couple_world via private.is_world_member(world_id).
-- Immutable archival content from the client: ZERO INSERT / UPDATE / DELETE privileges or policies for authenticated/anon.
-- Does NOT modify existing Handwritten Letters, Digital Letters, Memories, Places, Surprises, Birthday, or other buckets.

-- PRE-0) STORAGE POLICY PREFLIGHT (read-only evaluation against in-memory probe rows).
-- Stops migration if any existing permissive storage.objects policy grants access to bucket 'keepsake-books'.
do $ks_preflight$
declare
  c_bucket constant text := 'keepsake-books';
  v_uid    uuid := gen_random_uuid();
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
  select c.relrowsecurity into v_rls
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'storage' and c.relname = 'objects';

  if v_rls is distinct from true then
    raise exception 'KEEPSAKE STORAGE PREFLIGHT FAILED: RLS is not enabled on storage.objects.';
  end if;

  select b.public into v_public from storage.buckets b where b.id = c_bucket;
  if v_public is true then
    raise exception 'KEEPSAKE STORAGE PREFLIGHT FAILED: bucket "%" already exists and is PUBLIC.', c_bucket;
  end if;

  v_probes := array[
    jsonb_build_object(
      'uid', v_uid::text,
      'bucket_id', c_bucket,
      'name', gen_random_uuid()::text || '/' || gen_random_uuid()::text || '/page-01.webp',
      'owner_id', v_uid::text,
      'owner', v_uid::text,
      'created_at', now(),
      'updated_at', now()
    ),
    jsonb_build_object(
      'uid', v_uid::text,
      'bucket_id', c_bucket,
      'name', v_uid::text || '/' || gen_random_uuid()::text || '/page-01.webp',
      'owner_id', v_uid::text,
      'owner', v_uid::text,
      'created_at', now(),
      'updated_at', now()
    )
  ];

  select w.id, w.partner_one_id, w.partner_two_id
  into v_world, v_p1, v_p2
  from public.couple_worlds w
  limit 1;

  if v_world is not null and (v_p1 is not null or v_p2 is not null) then
    if v_p1 is not null then
      v_probes := v_probes || jsonb_build_object(
        'uid', v_p1::text,
        'bucket_id', c_bucket,
        'name', v_world::text || '/' || gen_random_uuid()::text || '/page-01.webp',
        'owner_id', v_p1::text,
        'owner', v_p1::text,
        'created_at', now(),
        'updated_at', now()
      );
    end if;
    if v_p2 is not null then
      v_probes := v_probes || jsonb_build_object(
        'uid', v_p2::text,
        'bucket_id', c_bucket,
        'name', v_world::text || '/' || gen_random_uuid()::text || '/page-01.webp',
        'owner_id', v_p2::text,
        'owner', v_p2::text,
        'created_at', now(),
        'updated_at', now()
      );
    end if;
  else
    v_skip := ' (no world exists yet, so member probes were skipped)';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_probes[1]->>'uid', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_probes[1]->>'uid', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  execute 'select exists (select 1 from jsonb_populate_record(null::storage.objects, $1) as objects where (true))'
    into v_hit using v_probes[1];
  reset role;
  if v_hit is not true then
    raise exception 'KEEPSAKE STORAGE PREFLIGHT FAILED: probe check could not evaluate as authenticated.';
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
    where p.schemaname = 'storage'
      and p.tablename = 'objects'
      and p.permissive = 'PERMISSIVE'
      and p.policyname <> 'keepsake_books_objects_select'
      and (
        'public'::name = any(p.roles)
        or exists (
          select 1 from unnest(p.roles) as pr(role_name)
          join pg_roles rl on rl.rolname = pr.role_name
          where pg_has_role('authenticated', rl.oid, 'USAGE')
        )
      )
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
        execute format(
          'select exists (select 1 from jsonb_populate_record(null::storage.objects, $1) as objects where (%s))',
          r.expr
        ) into v_hit using v_probe;
        reset role;
        if v_hit then
          v_bad := v_bad || format('%s [%s, %s]', r.policyname, r.cmd, r.kind);
          v_done := true;
        end if;
      exception
        when insufficient_privilege then null;
        when others then
          v_unk := v_unk || format('%s [%s, %s]: %s', r.policyname, r.cmd, r.kind, sqlerrm);
          v_done := true;
      end;
      exit when v_done;
    end loop;
  end loop;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);

  if cardinality(v_bad) > 0 or cardinality(v_unk) > 0 then
    v_msg := 'KEEPSAKE STORAGE PREFLIGHT FAILED.';
    if cardinality(v_bad) > 0 then
      v_msg := v_msg || format(E'\nPolicies granting unexpected access to "%s":\n  - %s', c_bucket, array_to_string(v_bad, E'\n  - '));
    end if;
    if cardinality(v_unk) > 0 then
      v_msg := v_msg || format(E'\nUnverifiable policies:\n  - %s', array_to_string(v_unk, E'\n  - '));
    end if;
    raise exception '%', v_msg;
  end if;

  raise notice 'KEEPSAKE STORAGE PREFLIGHT PASSED: % policy probe(s) evaluated cleanly for bucket "%".%', v_n, c_bucket, v_skip;
end
$ks_preflight$;

-- 1) Private Storage bucket for pre-rendered book pages (images only, 50 MB per object ceiling)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'keepsake-books',
  'keepsake-books',
  false,
  52428800,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

do $bucket_verify$
declare
  b record;
begin
  select id, name, public, file_size_limit, allowed_mime_types
  into b
  from storage.buckets
  where id = 'keepsake-books';

  if b.id is null
     or b.name is distinct from 'keepsake-books'
     or b.public is distinct from false
     or b.file_size_limit is distinct from 52428800
     or b.allowed_mime_types is null
     or cardinality(b.allowed_mime_types) <> 3
     or not (b.allowed_mime_types @> array['image/webp', 'image/jpeg', 'image/png']) then
    raise exception 'Storage bucket "keepsake-books" has unexpected configuration: name=%, public=%, size=%, mimes=%',
      b.name, b.public, b.file_size_limit, b.allowed_mime_types;
  end if;
end
$bucket_verify$;

-- 2) Keepsake books & ordered page records
create table public.keepsake_books (
  id          uuid primary key default gen_random_uuid(),
  world_id    uuid not null references public.couple_worlds (id) on delete restrict,
  slug        text not null,
  eyebrow     text not null,
  title       text not null,
  subtitle    text,
  dedication  text,
  author_line text not null,
  page_count  int  not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint keepsake_books_slug_shape check (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and char_length(slug) between 1 and 80
  ),
  constraint keepsake_books_eyebrow_len check (char_length(btrim(eyebrow)) between 1 and 120),
  constraint keepsake_books_title_len check (char_length(btrim(title)) between 1 and 160),
  constraint keepsake_books_subtitle_len check (subtitle is null or char_length(btrim(subtitle)) between 1 and 200),
  constraint keepsake_books_dedication_len check (dedication is null or char_length(btrim(dedication)) between 1 and 1000),
  constraint keepsake_books_author_len check (char_length(btrim(author_line)) between 1 and 160),
  constraint keepsake_books_page_count_bounds check (page_count between 1 and 200),
  constraint keepsake_books_world_slug_unique unique (world_id, slug),
  constraint keepsake_books_id_world_unique unique (id, world_id)
);

drop trigger if exists keepsake_books_set_updated_at on public.keepsake_books;
create trigger keepsake_books_set_updated_at
  before update on public.keepsake_books
  for each row execute function public.set_updated_at();

create table public.keepsake_book_pages (
  id           uuid primary key default gen_random_uuid(),
  book_id      uuid not null,
  world_id     uuid not null,
  page_number  int  not null,
  is_cover     boolean not null default false,
  is_blank     boolean not null default false,
  storage_path text not null unique,
  width        int not null,
  height       int not null,
  file_size    bigint not null,
  mime_type    text not null,
  alt_text     text not null,
  created_at   timestamptz not null default now(),

  constraint keepsake_book_pages_book_fk foreign key (book_id, world_id)
    references public.keepsake_books (id, world_id) on delete restrict,
  constraint keepsake_book_pages_book_page_unique unique (book_id, page_number),
  constraint keepsake_book_pages_number_bounds check (page_number between 1 and 200),
  constraint keepsake_book_pages_cover_not_blank check (not (is_cover and is_blank)),
  constraint keepsake_book_pages_dim_bounds check (width between 1 and 10000 and height between 1 and 10000),
  constraint keepsake_book_pages_size_bounds check (file_size between 1 and 52428800),
  constraint keepsake_book_pages_mime_allowed check (mime_type in ('image/webp', 'image/jpeg', 'image/png')),
  constraint keepsake_book_pages_alt_len check (char_length(btrim(alt_text)) between 1 and 300),
  constraint keepsake_book_pages_path_shape check (
    storage_path ~ (
      '^' || world_id::text || '/' || book_id::text
      || '/page-[0-9]{2,3}\.(webp|jpg|jpeg|png)$'
    )
  )
);

create index keepsake_book_pages_book_order_idx
  on public.keepsake_book_pages (book_id, page_number);

-- 3) RLS & Least-Privilege Grants (read-only for world members; no client mutation)
alter table public.keepsake_books      enable row level security;
alter table public.keepsake_book_pages enable row level security;

revoke all on table public.keepsake_books, public.keepsake_book_pages
  from public, anon, authenticated, service_role;

grant select on public.keepsake_books, public.keepsake_book_pages to authenticated;
grant select, insert, update on public.keepsake_books, public.keepsake_book_pages to service_role;

drop policy if exists keepsake_books_select on public.keepsake_books;
create policy keepsake_books_select on public.keepsake_books
  for select to authenticated
  using (private.is_world_member(world_id));

drop policy if exists keepsake_book_pages_select on public.keepsake_book_pages;
create policy keepsake_book_pages_select on public.keepsake_book_pages
  for select to authenticated
  using (private.is_world_member(world_id));

-- 4) Private Storage read helper + Storage RLS policy (read-only for world members)
create or replace function private.can_read_keepsake_object(p_name text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/page-[0-9]{2,3}\.(webp|jpg|jpeg|png)$'
      then exists (
        select 1
        from public.keepsake_book_pages p
        join public.keepsake_books b on b.id = p.book_id and b.world_id = p.world_id
        where p.storage_path = p_name
          and private.is_world_member(p.world_id)
      )
    else false
  end;
$$;

revoke all on function private.can_read_keepsake_object(text) from public, anon, service_role;
grant execute on function private.can_read_keepsake_object(text) to authenticated;

drop policy if exists keepsake_books_objects_select on storage.objects;
create policy keepsake_books_objects_select on storage.objects
  for select to authenticated
  using (bucket_id = 'keepsake-books' and private.can_read_keepsake_object(name));

-- No INSERT / UPDATE / DELETE policies on storage.objects for bucket 'keepsake-books'.
