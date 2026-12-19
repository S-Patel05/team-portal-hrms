/** Chat constants shared by server and client code (client-safe). */
export const CHAT_ATTACHMENT_KIND = "chat.attachment";
export const CHAT_POSTED_TOPIC = "chat.message.posted";
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
/** Realtime channel prefix for a person's chat events (`chat:<employeeId>`). */
export const chatRealtimeChannel = (employeeId: string) => `chat:${employeeId}`;
