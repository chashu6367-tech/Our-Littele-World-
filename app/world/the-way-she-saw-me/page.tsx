import { createClient } from "@/lib/supabase/server";
import { getWorldContext } from "@/lib/data/world";
import {
  getKeepsakeBook,
  THE_WAY_SHE_SAW_ME_SLUG,
} from "@/lib/data/keepsake";
import { TheWaySheSawMeView } from "@/features/keepsake/TheWaySheSawMeView";

export default async function TheWaySheSawMePage() {
  const ctx = await getWorldContext();
  const supabase = await createClient();
  const result = await getKeepsakeBook(
    supabase,
    THE_WAY_SHE_SAW_ME_SLUG,
    ctx.world.id,
  );
  return <TheWaySheSawMeView result={result} />;
}
