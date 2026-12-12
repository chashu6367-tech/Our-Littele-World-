/** A surprise row shaped for the client. Locked surprises from a partner are never returned by RLS. */
export interface SurpriseItem {
  id: string;
  title: string;
  content: string;
  byMe: boolean;
  unlockAt: string | null;
  openedAt: string | null;
  createdAt: string;
}
