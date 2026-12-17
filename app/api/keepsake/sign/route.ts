import { verifySameOrigin, noStoreJson } from "@/lib/app-lock/server";
import { requireUnlockedKeepsakeWorld } from "@/lib/keepsake/server-auth";
import {
  refreshKeepsakeBookUrls,
  THE_WAY_SHE_SAW_ME_SLUG,
} from "@/lib/data/keepsake";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!verifySameOrigin(req)) {
    return noStoreJson({ error: "Invalid request origin." }, 403);
  }

  const auth = await requireUnlockedKeepsakeWorld();
  if (!auth.ok) {
    return auth.response;
  }

  let slug = THE_WAY_SHE_SAW_ME_SLUG;
  try {
    const raw = await req.text();
    if (raw.trim().length > 0) {
      const parsed = JSON.parse(raw) as { slug?: unknown };
      if (parsed?.slug !== undefined) {
        if (typeof parsed.slug !== "string" || parsed.slug !== THE_WAY_SHE_SAW_ME_SLUG) {
          return noStoreJson({ error: "Invalid keepsake book slug." }, 400);
        }
        slug = parsed.slug;
      }
    }
  } catch {
    return noStoreJson({ error: "Invalid request payload." }, 400);
  }

  try {
    const signed = await refreshKeepsakeBookUrls(auth.supabase, slug, auth.worldId);
    if (!signed) {
      return noStoreJson({ error: "Keepsake book unavailable." }, 404);
    }
    return noStoreJson(signed, 200);
  } catch {
    return noStoreJson({ error: "Could not refresh keepsake page links." }, 502);
  }
}
