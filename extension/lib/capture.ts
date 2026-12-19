/**
 * Saving a web page as an action item (EXT-04): the context menu, the shortcut and the panel's
 * button all produce a DRAFT the person reviews (title, due date, priority) before it is saved,
 * never a silent save (NOTES §5: Asana's prefill, Notion's missing fields).
 */
import type { CaptureDraft } from "./storage";
import { APP_NAME } from "./env";

export const CAPTURE_MENU_ID = "kw-capture";
export const CAPTURE_MENU_TITLE = `Add to ${APP_NAME} tasks`;

/** Only web pages can be saved (the server refuses anything else too). */
export function isCapturableUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url) && url.length <= 2000;
}

function clean(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

/** "example.com/docs/page" for a link with no other title. */
export function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : decodeURIComponent(u.pathname).replace(/\/$/, "");
    return `${u.host.replace(/^www\./, "")}${path}`.slice(0, 200);
  } catch {
    return url.slice(0, 200);
  }
}

export interface MenuClick {
  pageUrl?: string;
  linkUrl?: string;
  selectionText?: string;
}

export interface TabLike {
  url?: string;
  title?: string;
}

/** A draft from a context-menu click: a link, selected text, or the page itself. */
export function draftFromMenu(info: MenuClick, tab: TabLike | undefined, now = Date.now()): CaptureDraft {
  const selection = clean(info.selectionText) || null;
  if (info.linkUrl) {
    return { url: isCapturableUrl(info.linkUrl) ? info.linkUrl : null, title: (selection ?? titleFromUrl(info.linkUrl)).slice(0, 200), selection: null, source: "menu", at: now };
  }
  const url = info.pageUrl ?? tab?.url ?? null;
  const pageTitle = clean(tab?.title) || (url ? titleFromUrl(url) : "");
  return {
    url: isCapturableUrl(url) ? url : null,
    title: (selection ? selection.slice(0, 120) : pageTitle).slice(0, 200),
    selection: selection && selection.length > 0 ? selection.slice(0, 2000) : null,
    source: "menu",
    at: now,
  };
}

/** A draft for the page in a tab (shortcut or the panel's button). */
export function draftFromTab(tab: TabLike | undefined, source: CaptureDraft["source"], now = Date.now()): CaptureDraft {
  const url = tab?.url ?? null;
  return { url: isCapturableUrl(url) ? url : null, title: (clean(tab?.title) || (url ? titleFromUrl(url) : "")).slice(0, 200), selection: null, source, at: now };
}
