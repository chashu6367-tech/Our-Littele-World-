import Link from "next/link";
import { BookOpen } from "lucide-react";
import { StateCard } from "@/components/StateCard";

export default function JournalEntryNotFound() {
  return (
    <div className="pt-6 md:pt-16">
      <StateCard icon={BookOpen} title="This entry isn't here" body="It may have been removed, or it isn't something you can open."
        action={<Link href="/world/journal" className="inline-flex min-h-12 items-center rounded-full bg-ink px-8 text-paper transition-colors hover:bg-rose">Back to journal</Link>} />
    </div>
  );
}
