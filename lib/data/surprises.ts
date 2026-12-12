import type { SupabaseClient } from "@supabase/supabase-js";
import type { SurpriseItem } from "@/types/surprises";

type SurpriseRow = {
  id: string;
  title: string;
  content: string;
  created_by: string;
  unlock_at: string | null;
  opened_at: string | null;
  created_at: string;
};

type WorldPartnersRow = {
  partner_one_id: string;
  partner_two_id: string;
};

const COLS = "id, title, content, created_by, unlock_at, opened_at, created_at";

const toItem = (r: SurpriseRow, meId: string): SurpriseItem => ({
  id: r.id,
  title: r.title,
  content: r.content,
  byMe: r.created_by === meId,
  unlockAt: r.unlock_at,
  openedAt: r.opened_at,
  createdAt: r.created_at,
});

/**
 * Fetches surprises visible to the signed-in user under RLS:
 * - Creator's own non-deleted surprises (both locked and unlocked).
 * - Partner's non-deleted surprises only when unlock_at is null or <= now().
 */
export async function fetchSurprises(supabase: SupabaseClient, meId: string): Promise<SurpriseItem[]> {
  const { data, error } = await supabase
    .from("surprises")
    .select(COLS)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100)
    .returns<SurpriseRow[]>();
  if (error) throw new Error("Surprises could not be loaded");
  return (data ?? []).map((r) => toItem(r, meId));
}

/** Resolves the partner's user id from couple_worlds so inserts satisfy recipient_id = private.other_partner(world_id). */
export async function resolveSurpriseRecipient(supabase: SupabaseClient, worldId: string, meId: string): Promise<string> {
  const { data, error } = await supabase
    .from("couple_worlds")
    .select("partner_one_id, partner_two_id")
    .eq("id", worldId)
    .single<WorldPartnersRow>();
  if (error || !data) throw new Error("Could not find your partner for this surprise");
  return data.partner_one_id === meId ? data.partner_two_id : data.partner_one_id;
}

/** Creates a surprise for the other partner. RLS enforces created_by = auth.uid() and recipient_id = other_partner(world_id). */
export async function createSurprise(
  supabase: SupabaseClient,
  input: { worldId: string; meId: string; title: string; content: string; unlockAt: string | null },
): Promise<string> {
  const recipientId = await resolveSurpriseRecipient(supabase, input.worldId, input.meId);
  const { data, error } = await supabase
    .from("surprises")
    .insert({
      world_id: input.worldId,
      created_by: input.meId,
      recipient_id: recipientId,
      title: input.title,
      content: input.content,
      unlock_at: input.unlockAt,
    })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) throw error ?? new Error("Surprise could not be saved");
  return data.id;
}

/** Updates a surprise created by the caller. Omit unlockAt when unchanged so ordinary edits never alter the schedule. */
export async function updateSurprise(
  supabase: SupabaseClient,
  id: string,
  values: { title: string; content: string; unlock_at?: string | null },
): Promise<void> {
  const { data, error } = await supabase.from("surprises").update(values).eq("id", id).select("id");
  if (error || !data?.length) throw error ?? new Error("Surprise could not be updated");
}

/** Soft-deletes a surprise created by the caller (surprises_update_creator + guard_surprise_update). */
export async function softDeleteSurprise(supabase: SupabaseClient, id: string): Promise<void> {
  const { data, error } = await supabase
    .from("surprises")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) throw error ?? new Error("Surprise could not be removed");
}

/** Marks an unlocked surprise as opened by the recipient (once only; trigger forbids touching any other column). */
export async function openSurprise(supabase: SupabaseClient, id: string): Promise<string> {
  const { data, error } = await supabase
    .from("surprises")
    .update({ opened_at: new Date().toISOString() })
    .eq("id", id)
    .is("opened_at", null)
    .select("opened_at")
    .single<{ opened_at: string }>();
  if (error || !data) throw error ?? new Error("Surprise could not be opened");
  return data.opened_at;
}
