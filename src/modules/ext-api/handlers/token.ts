import "server-only";
import { exchangeConnectCode, refreshConnection, revokeByToken } from "@/modules/devices/service";
import type { ExtHandlers } from "../types";

/** POST /token and /token/revoke: no bearer; the code, verifier or token is the credential. */
export const tokenHandlers: Pick<ExtHandlers, "token" | "revoke"> = {
  async token(ctx) {
    const body = ctx.body;
    if (body.grant_type === "authorization_code") return exchangeConnectCode({ code: body.code, verifier: body.code_verifier }, ctx.meta);
    return refreshConnection(body.refresh_token, ctx.meta);
  },
  async revoke(ctx) {
    await revokeByToken(ctx.body.token, ctx.meta);
    return { ok: true as const };
  },
};
