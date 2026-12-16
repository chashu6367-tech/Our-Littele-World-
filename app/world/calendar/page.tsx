import { getWorldContext } from "@/lib/data/world";
import { getCalendarData } from "@/lib/data/calendar";
import { CalendarView } from "@/features/calendar/CalendarView";

export default async function CalendarPage() {
  const ctx = await getWorldContext();
  const data = await getCalendarData(
    ctx.me.id,
    ctx.world.id,
    ctx.world.relationshipStartDate,
  );
  return <CalendarView data={data} worldId={ctx.world.id} meId={ctx.me.id} />;
}
