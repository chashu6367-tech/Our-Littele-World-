import { todayIst } from "@/lib/calendar/dates";
import { getStory } from "@/lib/data/story";
import { getWorldContext } from "@/lib/data/world";
import { StoryView } from "@/features/story/StoryView";

export default async function StoryPage() {
  const ctx = await getWorldContext();
  const partner = ctx.partner?.displayName ?? "Your partner";
  const { entries, truncated } = await getStory(ctx.me.id, partner, ctx.me.displayName);
  return (
    <StoryView
      entries={entries}
      today={todayIst()}
      truncated={truncated}
      worldId={ctx.world.id}
      meId={ctx.me.id}
      meName={ctx.me.displayName}
      partner={partner}
      worldName={ctx.world.name}
      relationshipStartDate={ctx.world.relationshipStartDate}
    />
  );
}
