export interface KeepsakeBook {
  id: string;
  slug: string;
  eyebrow: string;
  title: string;
  subtitle: string | null;
  dedication: string | null;
  authorLine: string;
  pageCount: number;
}

export interface KeepsakePage {
  id: string;
  pageNumber: number;
  isCover: boolean;
  isBlank: boolean;
  storagePath: string;
  url: string;
  width: number;
  height: number;
  mimeType: string;
  altText: string;
}

export type KeepsakeLoadResult =
  | {
      status: "ready";
      book: KeepsakeBook;
      pages: KeepsakePage[];
      source: "supabase" | "local-dev";
      expiresInSeconds?: number;
    }
  | {
      status: "unavailable";
      reason: "not-configured" | "incomplete";
    };
