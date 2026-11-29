"use client";
import { startTransition } from "react";
import { useRouter } from "next/navigation";
import { CloudOff } from "lucide-react";
import { StateCard } from "@/components/StateCard";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  // reset() alone only re-renders the client boundary with the same failed server result; refresh() re-requests the page's server data first.
  const retry = () => startTransition(() => { router.refresh(); reset(); });
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <StateCard icon={CloudOff} title="Something slipped" body="That didn't work as expected. Your world is fine — please try again."
        action={<button onClick={retry} className="min-h-11 rounded-full bg-ink px-6 text-paper hover:bg-rose">Try again</button>} />
    </main>
  );
}
