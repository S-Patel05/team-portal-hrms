import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/platform/auth/server";
import { withResolvedClientIp } from "@/platform/http/auth-request";

const handler = toNextJsHandler(auth);

// Better Auth reads the client IP only from CLIENT_IP_HEADER, which is resolved here through
// TRUSTED_PROXY_HOPS (never the client-chosen left-most X-Forwarded-For entry).
export const GET = (request: Request) => handler.GET(withResolvedClientIp(request));
export const POST = (request: Request) => handler.POST(withResolvedClientIp(request));
