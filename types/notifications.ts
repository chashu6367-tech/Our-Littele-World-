export type NotificationKind =
  | "new_content"
  | "comment"
  | "reaction"
  | "surprise_unlocked"
  | "milestone_reminder";

export type NotificationAction =
  | "created"
  | "shared"
  | "achieved"
  | "visited"
  | "unlocked"
  | "opened"
  | "birthday_reveal"
  | "milestone_reminder";

export type NotificationReferenceType =
  | "memory"
  | "letter"
  | "handwritten_letter"
  | "surprise"
  | "milestone"
  | "dream"
  | "place"
  | "journal_entry"
  | "song";

export interface NotificationCursor {
  createdAt: string;
  id: string;
}

export interface NotificationContext {
  userId: string;
  worldId: string;
}

export interface NotificationRow {
  id: string;
  world_id: string;
  recipient_id: string;
  actor_id: string | null;
  type: NotificationKind;
  action: NotificationAction;
  title: string;
  body: string | null;
  reference_type: NotificationReferenceType | null;
  reference_id: string | null;
  target_path: string | null;
  visible_at: string;
  read_at: string | null;
  dismissed_at: string | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  worldId: string;
  recipientId: string;
  actorId: string | null;
  /** Canonical partner label from world_partner_identities ("System" for system events, "Partner" fallback). */
  actorLabel: string;
  type: NotificationKind;
  action: NotificationAction;
  title: string;
  body: string | null;
  referenceType: NotificationReferenceType | null;
  referenceId: string | null;
  /** Allowlisted internal /world/... route validated against referenceType/referenceId; null if unsafe or invalid. */
  targetPath: string | null;
  /** True only when targetPath passed strict allowlist + reference-matching validation. */
  isTargetAccessible: boolean;
  visibleAt: string;
  readAt: string | null;
  isRead: boolean;
  dismissedAt: string | null;
  createdAt: string;
  formattedCreatedAt: string;
  formattedVisibleAt: string;
}

export interface NotificationListOptions {
  limit?: number;
  cursor?: NotificationCursor | null;
  includeDismissed?: boolean;
  unreadOnly?: boolean;
  nowMs?: number;
}

export interface NotificationsPageResult {
  items: NotificationItem[];
  nextCursor: NotificationCursor | null;
  hasMore: boolean;
}

export type NotificationMutationFailureReason =
  | "invalid_id"
  | "invalid_action"
  | "not_found"
  | "already_processed"
  | "unauthorized"
  | "forbidden"
  | "locked"
  | "error";

export type NotificationMutationResult =
  | {
      ok: true;
      updatedCount: number;
      readAt?: string;
      dismissedAt?: string;
    }
  | {
      ok: false;
      reason: NotificationMutationFailureReason;
      message: string;
    };
