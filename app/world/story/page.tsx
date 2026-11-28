import { getWorldContext } from "@/lib/data/world";
import { getStory } from "@/lib/data/story";
import { buildStory } from "@/lib/story/timeline";
import { StoryView } from "@/features/story/StoryView";

export default async function StoryPage() {
  const ctx = await getWorldContext();
  const { entries, truncated } = await getStory(ctx.me.id);
  const groups = buildStory(entries, new Date().toISOString().slice(0, 10)); // UTC calendar day, same as the Home "Coming up" preview
  return <StoryView groups={groups} total={entries.length} truncated={truncated} worldId={ctx.world.id} meId={ctx.me.id} partner={ctx.partner?.displayName ?? "Your partner"} />;
}
