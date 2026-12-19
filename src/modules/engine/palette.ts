import { FolderKanban, KeyRound, Sparkles } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "engine" command palette actions (client-safe). Owner: ENGINE. */
export const paletteActions: PaletteAction[] = [
  {
    id: "engine.projects",
    label: "Open client projects",
    group: "Engine",
    icon: FolderKanban,
    href: "/clients",
    permission: "projects.read",
    keywords: ["engine", "projects", "requirements", "sources", "chat"],
  },
  {
    id: "engine.clients",
    label: "Browse clients",
    group: "Engine",
    icon: Sparkles,
    href: "/clients?view=clients",
    permission: "clients.manage",
    keywords: ["client", "company", "contacts"],
  },
  {
    id: "engine.ai-settings",
    label: "AI providers, budgets and usage",
    group: "Admin",
    icon: KeyRound,
    href: "/admin/ai",
    permission: "ai.manage",
    keywords: ["anthropic", "openai", "api key", "vault", "cost", "budget", "model", "effort"],
  },
];
