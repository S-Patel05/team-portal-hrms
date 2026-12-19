import { MessageSquare, MessagesSquare, Search } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "chat" command palette actions (client-safe). */
export const paletteActions: PaletteAction[] = [
  { id: "chat.open", label: "Open team chat", group: "Chat", icon: MessagesSquare, keywords: ["chat", "messages", "channels", "talk", "discussion"], href: "/chat" },
  { id: "chat.new-dm", label: "Message a colleague", group: "Actions", icon: MessageSquare, keywords: ["dm", "direct message", "chat with", "send message"], href: "/chat?new=dm" },
  { id: "chat.search", label: "Search messages", group: "Chat", icon: Search, keywords: ["find message", "chat search", "conversation"], href: "/chat?search=1" },
];
