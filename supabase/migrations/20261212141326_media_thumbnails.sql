-- Our Little World — Private WebP Thumbnails (additive).
-- Adds nullable thumbnail path columns, strict path CHECKs, and updates private Storage read/upload helpers
-- so listing cards & gallery tiles load small WebP thumbnails while Lightbox keeps full-resolution originals.
-- Preserves all existing RLS policies, visibility rules, Trash/Restore, and Handwritten Letters' no-DELETE policy.

-- 1) Additive nullable thumbnail columns & strict path CHECK constraints
alter table public.memory_media
  add column if not exists thumb_path text;

alter table public.memory_media
  drop constraint if exists memory_media_thumb_path_shape;

alter table public.memory_media
  add constraint memory_media_thumb_path_shape check (
    thumb_path is null or thumb_path ~ (
      '^' || world_id::text || '/' || memory_id::text
      || '/thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'));

alter table public.handwritten_letter_photos
  add column if not exists thumb_path text;

alter table public.handwritten_letter_photos
  drop constraint if exists handwritten_letter_photos_thumb_path_shape;

alter table public.handwritten_letter_photos
  add constraint handwritten_letter_photos_thumb_path_shape check (
    thumb_path is null or thumb_path ~ (
      '^' || world_id::text || '/' || handwritten_letter_id::text
      || '/thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'));

alter table public.places
  add column if not exists cover_thumb_path text;

alter table public.places
  drop constraint if exists places_cover_thumb_path_shape;

alter table public.places
  add constraint places_cover_thumb_path_shape check (
    cover_thumb_path is null or cover_thumb_path ~ (
      '^' || world_id::text || '/' || id::text
      || '/thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'));

-- 2) Additive column privileges (existing V1/V2 grants and RLS policies remain intact)
grant insert (thumb_path) on public.memory_media to authenticated;
grant insert (thumb_path) on public.handwritten_letter_photos to authenticated;
grant update (cover_thumb_path) on public.places to authenticated;

-- 3) Storage helpers (SECURITY INVOKER, search_path = ''): authorize both originals and thumb-<uuid>.webp
--    under the exact same world membership, visibility, creator, and soft-delete restrictions.

create or replace function private.can_read_memory_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(thumb-)?[0-9a-f-]{36}\.[a-z0-9]+$' then exists (
    select 1 from public.memory_media mm
    join public.memories m on m.id = mm.memory_id and m.world_id = mm.world_id
    where (mm.storage_path = p_name or mm.thumb_path = p_name) and mm.deleted_at is null and m.deleted_at is null) else false end;
$$;

create or replace function private.can_upload_memory_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|heic|heif|mp4|mov|webm)|thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp)$'
    then exists (
      select 1 from public.memories m
      where m.world_id = split_part(p_name, '/', 1)::uuid and m.id = split_part(p_name, '/', 2)::uuid
        and m.created_by = (select auth.uid()) and m.deleted_at is null and private.is_world_member(m.world_id))
    else false end;
$$;

create or replace function private.can_read_handwritten_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(thumb-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$'
    then exists (
      select 1 from public.handwritten_letter_photos ph
      join public.handwritten_letters l on l.id = ph.handwritten_letter_id and l.world_id = ph.world_id
      where (ph.storage_path = p_name or ph.thumb_path = p_name) and ph.deleted_at is null and l.deleted_at is null and private.is_world_member(ph.world_id)) else false end;
$$;

create or replace function private.can_upload_handwritten_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|heic|heif)|thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp)$'
    then exists (
      select 1 from public.handwritten_letters l
      where l.world_id = split_part(p_name, '/', 1)::uuid and l.id = split_part(p_name, '/', 2)::uuid
        and l.deleted_at is null and private.is_world_member(l.world_id)) else false end;
$$;

create or replace function private.can_read_place_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(thumb-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$'
    then exists (
      select 1 from public.places p
      where (p.cover_path = p_name or p.cover_thumb_path = p_name) and p.deleted_at is null) else false end;
$$;

create or replace function private.can_upload_place_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|heic|heif)|thumb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp)$'
    then exists (
      select 1 from public.places p
      where p.world_id = split_part(p_name, '/', 1)::uuid and p.id = split_part(p_name, '/', 2)::uuid
        and p.created_by = (select auth.uid()) and p.deleted_at is null and private.is_world_member(p.world_id)) else false end;
$$;
