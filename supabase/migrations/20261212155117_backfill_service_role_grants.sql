-- Our Little World — Narrow service_role grants for local thumbnail backfill.
-- Grants only SELECT and thumbnail-column UPDATE required by scripts/backfill-thumbnails.mjs.
-- Does not grant any privileges to anon or authenticated, and preserves all RLS & Storage policies.

grant select on public.memory_media, public.handwritten_letter_photos, public.places to service_role;
grant select (id, deleted_at) on public.handwritten_letters to service_role;
grant update (thumb_path) on public.memory_media to service_role;
grant update (thumb_path) on public.handwritten_letter_photos to service_role;
grant update (cover_thumb_path) on public.places to service_role;
