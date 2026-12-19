"use server";

/** Keyboard shortcut preference actions (KEY-02, KEY-03). Always the signed-in person's own rows. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { MAX_BINDINGS_PER_ACTION } from "@/platform/shortcuts/overrides";
import * as svc from "./shortcuts";

const actionId = z.string().min(1).max(80);
const binding = z.string().min(1).max(60);

export const getMyShortcutsAction = defineAction({
  name: "preferences.shortcuts.get",
  input: z.object({}).optional(),
  allowReadOnly: true,
  handler: ({ actor }) => svc.getMyShortcutPrefs(actor),
});

export const saveMyShortcutAction = defineAction({
  name: "preferences.shortcuts.save",
  input: z.object({
    actionId,
    bindings: z.array(binding).max(MAX_BINDINGS_PER_ACTION).nullable(),
    others: z.record(actionId, z.array(binding).max(MAX_BINDINGS_PER_ACTION)).optional(),
  }),
  handler: ({ actor, input }) => svc.saveMyShortcut(actor, input),
});

export const resetMyShortcutsAction = defineAction({
  name: "preferences.shortcuts.reset",
  input: z.object({ actionIds: z.array(actionId).max(200).optional() }),
  handler: ({ actor, input }) => svc.resetMyShortcuts(actor, input.actionIds),
});

export const setMyShortcutSwitchesAction = defineAction({
  name: "preferences.shortcuts.switches",
  input: z.object({ singleKey: z.boolean().optional(), hints: z.boolean().optional() }),
  handler: ({ actor, input }) => svc.setMyShortcutSwitches(actor, input),
});

export const importMyShortcutsAction = defineAction({
  name: "preferences.shortcuts.import",
  input: z.object({
    overrides: z.record(actionId, z.array(binding).max(MAX_BINDINGS_PER_ACTION)),
    singleKey: z.boolean().optional(),
    hints: z.boolean().optional(),
  }),
  handler: ({ actor, input }) => svc.importMyShortcuts(actor, input),
});
