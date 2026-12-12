import { getWorldContext } from "@/lib/data/world";
import { createClient } from "@/lib/supabase/server";
import { fetchSurprises } from "@/lib/data/surprises";
import { SurprisesView } from "@/features/surprises/SurprisesView";

export default async function SurprisesPage() {
  const ctx = await getWorldContext();
  const surprises = await fetchSurprises(await createClient(), ctx.me.id);
  return (
    <SurprisesView
      initial={surprises}
      worldId={ctx.world.id}
      meId={ctx.me.id}
      partner={ctx.partner?.displayName ?? "your partner"}
    />
  );
}
