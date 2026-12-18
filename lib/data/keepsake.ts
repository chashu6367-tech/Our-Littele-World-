import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { KeepsakeBook, KeepsakeLoadResult, KeepsakePage } from "@/types/keepsake";

export const KEEPSAKE_BUCKET = "keepsake-books";
export const THE_WAY_SHE_SAW_ME_SLUG = "the-way-she-saw-me";
export const KEEPSAKE_SIGNED_URL_SECONDS = 600;

export const THE_WAY_SHE_SAW_ME_OPENING = {
  eyebrow: "OUR YASHNA WORLD · SPECIAL COLLECTION",
  title: "The Way She Saw Me",
  subtitle: "A Man with True Friendship",
  dedication:
    "27 pages. Your handwriting. Your imagination. A part of our story I'll always keep.",
  authorLine: "AN ORIGINAL BOOK BY CHANDANA",
  pageCount: 27,
} as const;

type BookRow = {
  id: string;
  slug: string;
  eyebrow: string;
  title: string;
  subtitle: string | null;
  dedication: string | null;
  author_line: string;
  page_count: number;
};

type PageRow = {
  id: string;
  page_number: number;
  is_cover: boolean;
  is_blank: boolean;
  storage_path: string;
  width: number;
  height: number;
  mime_type: string;
  alt_text: string;
};

type DevManifest = {
  slug: string;
  eyebrow: string;
  title: string;
  subtitle: string | null;
  dedication: string | null;
  author_line: string;
  page_count: number;
  pages: Array<{
    page_number: number;
    file_name: string;
    is_cover: boolean;
    is_blank: boolean;
    width: number;
    height: number;
    mime_type: string;
    alt_text: string;
  }>;
};

export function canServeLocalDevKeepsake(): boolean {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.VERCEL === "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview"
  ) {
    return false;
  }
  return true;
}

export function resolveLocalDevKeepsakeFile(fileName: string): string | null {
  if (process.env.NODE_ENV !== "development" || !canServeLocalDevKeepsake()) {
    return null;
  }
  // Keep dev-only fixture reads dynamically resolved outside production server file traces.
  const proc = globalThis["process"];
  return ["dev-assets", THE_WAY_SHE_SAW_ME_SLUG, fileName].reduce(
    (acc, part) => path.join(acc, part),
    proc.cwd(),
  );
}

function loadLocalDevBook(slug: string): KeepsakeLoadResult | null {
  if (process.env.NODE_ENV !== "development" || slug !== THE_WAY_SHE_SAW_ME_SLUG) return null;
  const manifestPath = resolveLocalDevKeepsakeFile("manifest.json");
  if (!manifestPath || !fs.existsSync(manifestPath)) return null;

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as DevManifest;
  if (!Array.isArray(manifest.pages) || manifest.pages.length !== manifest.page_count) {
    return null;
  }

  const book: KeepsakeBook = {
    id: "dev-the-way-she-saw-me",
    slug: THE_WAY_SHE_SAW_ME_SLUG,
    eyebrow: THE_WAY_SHE_SAW_ME_OPENING.eyebrow,
    title: THE_WAY_SHE_SAW_ME_OPENING.title,
    subtitle: THE_WAY_SHE_SAW_ME_OPENING.subtitle,
    dedication: THE_WAY_SHE_SAW_ME_OPENING.dedication,
    authorLine: THE_WAY_SHE_SAW_ME_OPENING.authorLine,
    pageCount: manifest.page_count,
  };

  const pages: KeepsakePage[] = manifest.pages
    .slice()
    .sort((a, b) => a.page_number - b.page_number)
    .map((p) => ({
      id: `dev-page-${p.page_number}`,
      pageNumber: p.page_number,
      isCover: !!p.is_cover,
      isBlank: !!p.is_blank,
      storagePath: `dev-assets/${THE_WAY_SHE_SAW_ME_SLUG}/${p.file_name}`,
      url: `/api/keepsake/dev-page/${p.page_number}`,
      width: p.width,
      height: p.height,
      mimeType: p.mime_type,
      altText: p.alt_text,
    }));

  return { status: "ready", source: "local-dev", book, pages };
}

function isMissingSchemaError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    Boolean(err.message && /relation .* does not exist|could not find the table/i.test(err.message))
  );
}

const KEEPSAKE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function signKeepsakePagePaths(
  supabase: SupabaseClient,
  paths: string[],
): Promise<Map<string, string>> {
  if (paths.length === 0) {
    throw new Error("No keepsake pages to sign");
  }

  const { data: signed, error: signErr } = await supabase.storage
    .from(KEEPSAKE_BUCKET)
    .createSignedUrls(paths, KEEPSAKE_SIGNED_URL_SECONDS);

  if (signErr || !signed) {
    throw new Error("Keepsake page URLs could not be signed");
  }

  const urlMap = new Map<string, string>();
  for (const item of signed) {
    if (item.path && item.signedUrl) {
      urlMap.set(item.path, item.signedUrl);
    }
  }

  if (paths.some((p) => !urlMap.get(p))) {
    throw new Error("Some keepsake page URLs failed to sign");
  }

  return urlMap;
}

/**
 * Re-signs all page URLs for an existing keepsake book using the caller's
 * RLS-bound session client (never service_role).
 */
export async function refreshKeepsakeBookUrls(
  supabase: SupabaseClient,
  slug: string,
  worldId: string,
): Promise<{ urls: Record<string, string>; expiresInSeconds: number } | null> {
  if (!KEEPSAKE_SLUG_RE.test(slug)) {
    return null;
  }

  const { data: bookRow, error: bookErr } = await supabase
    .from("keepsake_books")
    .select("id, page_count")
    .eq("world_id", worldId)
    .eq("slug", slug)
    .maybeSingle<{ id: string; page_count: number }>();

  if (bookErr || !bookRow) {
    return null;
  }

  const { data: pageRows, error: pagesErr } = await supabase
    .from("keepsake_book_pages")
    .select("id, page_number, storage_path")
    .eq("book_id", bookRow.id)
    .eq("world_id", worldId)
    .order("page_number", { ascending: true })
    .returns<Array<{ id: string; page_number: number; storage_path: string }>>();

  if (pagesErr) {
    throw new Error("Keepsake pages could not be loaded");
  }

  const rows = pageRows ?? [];
  if (rows.length !== bookRow.page_count || rows.length === 0) {
    return null;
  }

  const urlMap = await signKeepsakePagePaths(
    supabase,
    rows.map((r) => r.storage_path),
  );

  const urls: Record<string, string> = {};
  for (const r of rows) {
    const signedUrl = urlMap.get(r.storage_path);
    if (!signedUrl) {
      throw new Error("Some keepsake page URLs failed to sign");
    }
    urls[r.id] = signedUrl;
  }

  return {
    urls,
    expiresInSeconds: KEEPSAKE_SIGNED_URL_SECONDS,
  };
}

/**
 * Loads the keepsake book and signs all pages from the private "keepsake-books" Storage bucket.
 * Falls back to authenticated local dev fixtures ONLY in non-Vercel local development
 * before the migration / book ingestion is applied.
 */
export async function getKeepsakeBook(
  supabase: SupabaseClient,
  slug: string,
  worldId: string,
): Promise<KeepsakeLoadResult> {
  const { data: bookRow, error: bookErr } = await supabase
    .from("keepsake_books")
    .select("id, slug, eyebrow, title, subtitle, dedication, author_line, page_count")
    .eq("world_id", worldId)
    .eq("slug", slug)
    .maybeSingle<BookRow>();

  if (bookErr) {
    if (isMissingSchemaError(bookErr)) {
      const devFallback = loadLocalDevBook(slug);
      if (devFallback) return devFallback;
      return { status: "unavailable", reason: "not-configured" };
    }
    throw new Error("Keepsake book could not be loaded");
  }

  if (!bookRow) {
    const devFallback = loadLocalDevBook(slug);
    if (devFallback) return devFallback;
    return { status: "unavailable", reason: "not-configured" };
  }

  const { data: pageRows, error: pagesErr } = await supabase
    .from("keepsake_book_pages")
    .select("id, page_number, is_cover, is_blank, storage_path, width, height, mime_type, alt_text")
    .eq("book_id", bookRow.id)
    .eq("world_id", worldId)
    .order("page_number", { ascending: true })
    .returns<PageRow[]>();

  if (pagesErr) {
    throw new Error("Keepsake pages could not be loaded");
  }

  const rows = pageRows ?? [];
  if (rows.length !== bookRow.page_count || rows.length === 0) {
    return { status: "unavailable", reason: "incomplete" };
  }

  const urlMap = await signKeepsakePagePaths(
    supabase,
    rows.map((r) => r.storage_path),
  );

  const pages: KeepsakePage[] = rows.map((r) => ({
    id: r.id,
    pageNumber: r.page_number,
    isCover: r.is_cover,
    isBlank: r.is_blank,
    storagePath: r.storage_path,
    url: urlMap.get(r.storage_path) ?? "",
    width: r.width,
    height: r.height,
    mimeType: r.mime_type,
    altText: r.alt_text,
  }));

  if (pages.some((p) => !p.url)) {
    throw new Error("Some keepsake page URLs failed to sign");
  }

  return {
    status: "ready",
    source: "supabase",
    book: {
      id: bookRow.id,
      slug: bookRow.slug,
      eyebrow: bookRow.eyebrow,
      title: bookRow.title,
      subtitle: bookRow.subtitle,
      dedication: bookRow.dedication,
      authorLine: bookRow.author_line,
      pageCount: bookRow.page_count,
    },
    pages,
    expiresInSeconds: KEEPSAKE_SIGNED_URL_SECONDS,
  };
}

/**
 * Loads ONLY the signed URL for page 1 (the book cover) for the Journal entrance card,
 * strictly under caller RLS (never service_role) and failing safely to null so Journal stays resilient.
 */
export async function getKeepsakeCoverUrl(
  supabase: SupabaseClient,
  slug: string,
  worldId: string,
): Promise<string | null> {
  if (!KEEPSAKE_SLUG_RE.test(slug)) {
    return null;
  }

  try {
    const { data: coverRow, error: coverErr } = await supabase
      .from("keepsake_book_pages")
      .select("storage_path, keepsake_books!inner(slug)")
      .eq("world_id", worldId)
      .eq("keepsake_books.slug", slug)
      .eq("page_number", 1)
      .maybeSingle<{ storage_path: string }>();

    if (coverErr || !coverRow?.storage_path) {
      const devBook = loadLocalDevBook(slug);
      return devBook?.status === "ready" ? (devBook.pages[0]?.url ?? null) : null;
    }

    const urlMap = await signKeepsakePagePaths(supabase, [coverRow.storage_path]);
    return urlMap.get(coverRow.storage_path) ?? null;
  } catch {
    return null;
  }
}
