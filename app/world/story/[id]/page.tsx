import { notFound } from "next/navigation";
import { getWorldContext } from "@/lib/data/world";
import { getMilestone } from "@/lib/data/story";
import { MilestoneDetailView } from "@/features/story/MilestoneDetailView";

export default async function MilestonePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorldContext();
  const milestone = await getMilestone(
    id,
    ctx.me.id,
    ctx.partner?.displayName ?? "Your partner",
    ctx.me.displayName,
  );
  if (!milestone) notFound(); // identical for missing / private-to-someone-else / malformed
  return <MilestoneDetailView milestone={milestone} worldId={ctx.world.id} meId={ctx.me.id} />;
}
