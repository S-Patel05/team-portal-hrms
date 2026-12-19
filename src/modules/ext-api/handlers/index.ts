import "server-only";
import type { ExtHandlers } from "../types";
import { approvalHandlers } from "./approvals";
import { attendanceHandlers } from "./attendance";
import { chatHandlers } from "./chat";
import { eodHandlers } from "./eod";
import { leaveHandlers } from "./leave";
import { meHandlers } from "./me";
import { myspaceHandlers } from "./myspace";
import { notificationHandlers } from "./notifications";
import { statusHandlers } from "./status";
import { taskHandlers } from "./tasks";
import { tokenHandlers } from "./token";

/** Every route of the v1 contract has exactly one handler (checked by the compiler). */
export const handlers: ExtHandlers = {
  ...tokenHandlers,
  ...meHandlers,
  ...statusHandlers,
  ...attendanceHandlers,
  ...taskHandlers,
  ...leaveHandlers,
  ...approvalHandlers,
  ...notificationHandlers,
  ...eodHandlers,
  ...chatHandlers,
  ...myspaceHandlers,
};
