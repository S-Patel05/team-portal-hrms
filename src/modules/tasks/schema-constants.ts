/** Client-safe enum values for action items (shared by schema.ts, forms and labels). */
export const ACTION_ITEM_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export const ACTION_ITEM_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const ACTION_ITEM_LINK_TYPES = ["project", "spec", "requirement"] as const;
export const ACTION_ITEM_EVENT_KINDS = [
  "created",
  "status_changed",
  "assigned",
  "claimed",
  "updated",
  "commented",
  "linked",
  "unlinked",
  "deleted",
] as const;

export type ActionItemStatus = (typeof ACTION_ITEM_STATUSES)[number];
export type ActionItemPriority = (typeof ACTION_ITEM_PRIORITIES)[number];
export type ActionItemLinkType = (typeof ACTION_ITEM_LINK_TYPES)[number];
export type ActionItemEventKind = (typeof ACTION_ITEM_EVENT_KINDS)[number];
