import { getRelationship } from "@/lib/data/relationship";
import { getUpcomingMilestones } from "@/lib/data/story";
import { UsView } from "@/features/us/UsView";

export default async function UsPage() {
  const data = await getRelationship();
  const milestones = await getUpcomingMilestones(data.me.id);
  return <UsView data={data} milestones={milestones} />;
}
