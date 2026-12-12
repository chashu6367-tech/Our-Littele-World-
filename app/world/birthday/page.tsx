import { getWorldContext } from "@/lib/data/world";
import { getBirthdayExperience } from "@/lib/data/birthday";
import { BirthdayExperienceView } from "@/features/birthday/BirthdayExperienceView";

export default async function BirthdayPage() {
  const ctx = await getWorldContext();
  // Server-side gate: before 2026-12-18T18:30:00.000Z, returns { unlocked: false } with zero birthday queries.
  const experience = await getBirthdayExperience(ctx.me.id);
  return (
    <BirthdayExperienceView
      experience={experience}
      meName={ctx.me.displayName}
      partnerName={ctx.partner?.displayName ?? "your partner"}
      worldName={ctx.world.name}
    />
  );
}
