import { createClient } from "@/lib/supabase/server";
import type { JournalDetail, JournalList, JournalSummary } from "@/types/journal";
import type { Visibility } from "@/types/world";

type Row = { id: string; title: string | null; body: string; entry_date: string; visibility: Visibility; created_by: string };
const COLS = "id, title, body, entry_date, visibility, created_by";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Entries shown. One extra row is fetched so "there are more" is known exactly instead of guessed from a full page. */
export const JOURNAL_LIMIT = 100;
const EXCERPT_CHARS = 180;
// Cut on code points, not UTF-16 units: slice() could split an emoji and leave a broken character.
const excerpt = (body: string) => { const t = body.replace(/\s+/g, " ").trim(); const cps = Array.from(t); return cps.length > EXCERPT_CHARS ? `${cps.slice(0, EXCERPT_CHARS).join("").trimEnd()}…` : t; };

/**
 * RLS returns own entries + the partner's shared ones; a partner's private entry is never returned. Only soft-deleted rows are
 * excluded explicitly (creators can still read their own). Newest journal date first; created_at then id make the order stable.
 * Fetches JOURNAL_LIMIT + 1 rows, shows the first JOURNAL_LIMIT, and reports truncation only when that extra row exists.
 */
export async function getJournalEntries(meId: string): Promise<JournalList> {
  const { data, error } = await (await createClient()).from("journal_entries").select(COLS)
    .is("deleted_at", null).order("entry_date", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(JOURNAL_LIMIT + 1).returns<Row[]>();
  if (error) throw new Error("Journal could not be loaded"); // -> friendly retryable error page
  const rows = data ?? [];
  const entries: JournalSummary[] = rows.slice(0, JOURNAL_LIMIT).map((r) => ({ id: r.id, title: r.title, excerpt: excerpt(r.body), entryDate: r.entry_date, visibility: r.visibility, byMe: r.created_by === meId }));
  return { entries, truncated: rows.length > JOURNAL_LIMIT };
}

/**
 * null for missing / deleted / private-to-someone-else / malformed ids (indistinguishable on purpose: none of these is an error).
 * A real failure (network, database) throws instead, so a hiccup is never shown as "this entry isn't here" (-> friendly retryable error page).
 */
export async function getJournalEntry(id: string, meId: string, partnerName: string, myName: string): Promise<JournalDetail | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await (await createClient()).from("journal_entries").select(COLS).eq("id", id).is("deleted_at", null).maybeSingle<Row>();
  if (error) throw new Error("Journal entry could not be loaded");
  if (!data) return null;
  return { id: data.id, title: data.title, body: data.body, entryDate: data.entry_date, visibility: data.visibility, byMe: data.created_by === meId,
    creatorName: data.created_by === meId ? myName : partnerName };
}
