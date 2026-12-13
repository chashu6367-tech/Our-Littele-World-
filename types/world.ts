export interface WorldContext {
  me: { id: string; displayName: string; greetingName?: string };
  partner: { displayName: string } | null;
  world: { id: string; name: string; relationshipStartDate: string | null };
}

export type Visibility = "shared" | "private";
/** A lightweight Home preview row. Rows come from RLS-filtered queries; nothing is filtered client-side for privacy. */
export interface PreviewItem { id: string; title: string; date: string | null; visibility: Visibility; byMe: boolean }
export interface HomePreview { memories: PreviewItem[]; milestones: PreviewItem[]; dreams: PreviewItem[]; isEmpty: boolean }

/** One of the two partners as shown on Us / Settings. No ids and no email: those never reach the client for the partner. */
export interface RelationshipPartner { displayName: string | null; isMe: boolean }
export interface RelationshipData {
  me: { id: string; email: string | null };
  /** Fixed order (partner one, partner two), so both partners see the identical layout. */
  partners: [RelationshipPartner, RelationshipPartner];
  world: { id: string; name: string; relationshipStartDate: string | null };
}
