/** Handwritten letters are always shared between the two partners: there is no visibility field. */
export interface HandwrittenPhoto { id: string; path: string; fileName: string }
export interface HandwrittenLetterItem {
  id: string; title: string | null; createdAt: string; byMe: boolean;
  photoCount: number;
  /** Signed URL of the first live photo only (the card's cover); null if it could not be signed. */
  coverUrl: string | null;
}
