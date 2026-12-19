import type { FileAccessPolicy } from "@/platform/storage/types";

/**
 * Org file policies (Foundation base; PEOPLE may add kinds).
 *  - employee.photo: any signed-in user (shown in directory), inline images.
 *  - employee.document: the employee themself or holders of people.manage (ORG-07). Audited.
 *  - company.logo: any signed-in user, inline.
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  { ownerKind: "employee.photo", allowInline: true, canRead: () => true },
  {
    ownerKind: "employee.document",
    auditDownloads: true,
    canRead: (actor, file) => file.ownerId === actor.employeeId || actor.permissions.get("people.manage") === "org",
  },
  { ownerKind: "company.logo", allowInline: true, canRead: () => true },
];
