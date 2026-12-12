/** Handwritten letters are always shared between the two partners: there is no visibility field. */
export interface HandwrittenPhoto { id: string; path: string; fileName: string }
export interface HandwrittenLetterItem {
  id: string;
  title: string | null;
  description: string | null;
  createdAt: string;
  deletedAt: string | null;
  byMe: boolean;
  photoCount: number;
  /** Signed URL of the first live photo only (the card's cover); null if it could not be signed or if trashed. */
  coverUrl: string | null;
}
