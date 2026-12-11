import { getWorldContext } from "@/lib/data/world";
import { createClient } from "@/lib/supabase/server";
import { getHandwrittenLetters } from "@/lib/data/handwritten";
import { HandwrittenLettersView } from "@/features/letters/HandwrittenLettersView";

export default async function HandwrittenLettersPage() {
  const ctx = await getWorldContext();
  const letters = await getHandwrittenLetters(await createClient(), ctx.me.id);
  return <HandwrittenLettersView letters={letters} worldId={ctx.world.id} meId={ctx.me.id} partner={ctx.partner?.displayName ?? "your partner"} />;
}
