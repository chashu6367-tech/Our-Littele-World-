-- Our Little World — Handwritten Letters v2 (additive).
-- Adds optional letter-level description, allows both world members to edit title/description,
-- and allows either partner to restore soft-deleted letters from Trash.
-- Preserves all V1 tables, photo rows, Storage bucket, Storage policies, and equal world-member permissions.

alter table public.handwritten_letters
  add column if not exists description text;

alter table public.handwritten_letters
  drop constraint if exists handwritten_letters_description_len;

alter table public.handwritten_letters
  add constraint handwritten_letters_description_len
  check (description is null or char_length(btrim(description)) between 1 and 20000);

-- Additive column privileges (preserves existing V1 SELECT, INSERT, and UPDATE(deleted_at) grants).
grant insert (description) on public.handwritten_letters to authenticated;
grant update (title, description) on public.handwritten_letters to authenticated;

-- Allow both partners in the world to edit title/description, soft-delete (deleted_at = now()), and restore (deleted_at = null).
-- Permanent DELETE remains disallowed (no DELETE grant and no DELETE policy).
drop policy if exists handwritten_letters_update on public.handwritten_letters;
create policy handwritten_letters_update on public.handwritten_letters
  for update to authenticated
  using (private.is_world_member(world_id))
  with check (private.is_world_member(world_id));
