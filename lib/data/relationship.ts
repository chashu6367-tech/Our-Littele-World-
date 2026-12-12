import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { RelationshipData } from "@/types/world";

type ProfileRow = { id: string; display_name: string };
type WorldRow = { id: string; name: string; relationship_start_date: string | null; partner_one_id: string; partner_two_id: string };

/**
 * Strict loader for Us and Settings. Cached per server request. A failed query is an ERROR (friendly retryable error page), never "missing":
 * only a successful query that returns no row means the world or profile is genuinely absent.
 * Everything is read under the caller's RLS; the email returned is the signed-in user's own.
 */
export const getRelationship = cache(async (): Promise<RelationshipData> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: world, error } = await supabase.from("couple_worlds")
    .select("id, name, relationship_start_date, partner_one_id, partner_two_id").maybeSingle<WorldRow>();
  if (error) throw new Error("World lookup failed");
  if (!world || (world.partner_one_id !== user.id && world.partner_two_id !== user.id)) redirect("/welcome");
  const { data: profiles, error: pErr } = await supabase.from("profiles").select("id, display_name")
    .in("id", [world.partner_one_id, world.partner_two_id]).returns<ProfileRow[]>();
  if (pErr) throw new Error("Profiles could not be loaded");
  const part = (id: string) => ({ displayName: profiles?.find((p) => p.id === id)?.display_name ?? null, isMe: id === user.id });
  return {
    me: { id: user.id, email: user.email ?? null },
    partners: [part(world.partner_one_id), part(world.partner_two_id)],
    world: { id: world.id, name: world.name, relationshipStartDate: world.relationship_start_date },
  };
});
