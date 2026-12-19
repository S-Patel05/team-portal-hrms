import "server-only";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthEndpoint, APIError } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { APP_NAME } from "@/config/brand";
import { db } from "../db/client";
import { env } from "../env";
import { newId } from "../ids";
import { CLIENT_IP_HEADER } from "../http/client-ip";
import { logger } from "../logger";
import { evaluateGoogleSignIn, parseBootstrapEmails, type GoogleClaims } from "./gate";
import { devLoginEnabled } from "./dev-login-guard";
import { SESSION_IDLE_SECONDS, SESSION_UPDATE_AGE_SECONDS } from "./session-policy";
import { accounts, sessions, users, verifications } from "@/modules/identity/schema";
import { employees } from "@/modules/org/schema";
import { admitGoogleSignIn, bindGoogleIdentity, gateLookups, recordSignInAttempt, warnIfBootstrapConfigStale } from "@/modules/identity/service";

function claimsFrom(profile: Record<string, unknown>): GoogleClaims {
  return {
    sub: String(profile.sub ?? ""),
    email: typeof profile.email === "string" ? profile.email : null,
    emailVerified: profile.email_verified as boolean | string | undefined,
    hd: typeof profile.hd === "string" ? profile.hd : null,
  };
}

/**
 * Dev-only login plugin: POST /api/auth/dev/sign-in { employeeId }. Registered only when
 * `devLoginEnabled()` (never in production builds) and re-checked inside the endpoint.
 */
function devLoginPlugin(): BetterAuthPlugin {
  return {
    id: "kw-dev-login",
    endpoints: {
      devSignIn: createAuthEndpoint(
        "/dev/sign-in",
        { method: "POST", body: z.object({ employeeId: z.string().uuid() }) },
        async (ctx) => {
          if (!devLoginEnabled()) throw new APIError("NOT_FOUND");
          const [emp] = await db
            .select({ id: employees.id, userId: employees.userId, status: employees.status })
            .from(employees)
            .where(eq(employees.id, ctx.body.employeeId))
            .limit(1);
          if (!emp?.userId || emp.status !== "active") {
            throw new APIError("FORBIDDEN", { code: "account_inactive", message: "Account inactive" });
          }
          const user = await ctx.context.internalAdapter.findUserById(emp.userId);
          if (!user) throw new APIError("FORBIDDEN", { code: "not_provisioned", message: "No user" });
          const session = await ctx.context.internalAdapter.createSession(user.id);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not create session" });
          await setSessionCookie(ctx, { session, user });
          await recordSignInAttempt({ method: "dev", decision: { ok: true, employeeId: emp.id } });
          return ctx.json({ ok: true });
        },
      ),
    },
  };
}

function buildAuth() {
  const e = env();
  const googleConfigured = Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
  // Unset = no primary-domain sign-ins (alternate, admin-approved Google accounts only).
  const domain = e.GOOGLE_WORKSPACE_DOMAIN ?? "";
  if (!domain && googleConfigured) logger.warn("GOOGLE_WORKSPACE_DOMAIN is not set: only allowlisted alternate Google accounts can sign in");
  // First Super Admins on an empty production database (PITFALLS A3, BUILD-CONTRACT §10):
  // provisioned on the first verified primary-domain sign-in of exactly these addresses
  // (first = Owner); never escalates anyone. Malformed configuration → inert.
  const bootstrapSuperAdminEmails = parseBootstrapEmails(e.BOOTSTRAP_SUPER_ADMIN_EMAILS, e.BOOTSTRAP_SUPER_ADMIN_EMAIL);
  if ((e.BOOTSTRAP_SUPER_ADMIN_EMAILS || e.BOOTSTRAP_SUPER_ADMIN_EMAIL) && bootstrapSuperAdminEmails.length === 0) {
    logger.warn("BOOTSTRAP_SUPER_ADMIN_EMAILS is malformed; bootstrap provisioning is disabled");
  }
  // Each address is honoured once ever; nag when the variable outlives its purpose.
  void warnIfBootstrapConfigStale(bootstrapSuperAdminEmails);

  return betterAuth({
    appName: APP_NAME,
    baseURL: e.BETTER_AUTH_URL ?? e.APP_URL,
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: [e.APP_URL],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    advanced: {
      cookiePrefix: "kw",
      database: { generateId: () => newId() },
      useSecureCookies: e.NODE_ENV === "production",
      // Sessions and Better Auth's own rate limits use the same client IP as the audit log: the auth
      // route (src/app/api/auth/[...all]/route.ts) resolves it through TRUSTED_PROXY_HOPS and passes it
      // in this header, replacing anything the client sent. Raw X-Forwarded-For is never read here.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    emailAndPassword: { enabled: false },
    account: {
      // No implicit linking: Google subs are bound explicitly by the gate (PITFALLS A3).
      accountLinking: { enabled: false },
    },
    session: {
      // Idle timeout; the 7-day ABSOLUTE cap is enforced in getActor (session-policy.ts).
      expiresIn: SESSION_IDLE_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      // Never cache sessions in cookies: deactivation must bite immediately (AUTH-05).
      cookieCache: { enabled: false },
    },
    onAPIError: { errorURL: "/sign-in/denied" },
    socialProviders: googleConfigured
      ? {
          google: {
            clientId: e.GOOGLE_CLIENT_ID!,
            clientSecret: e.GOOGLE_CLIENT_SECRET!,
            prompt: "select_account",
            // NOTE: no provider-level `hd` (it would block allowlisted alternates). The hd
            // CLAIM is verified in the gate below.
            disableSignUp: true,
            disableImplicitSignUp: true,
            async mapProfileToUser(profile) {
              const raw = profile as unknown as Record<string, unknown>;
              const claims = claimsFrom(raw);
              const decision = await admitGoogleSignIn(
                {
                  ...claims,
                  givenName: typeof raw.given_name === "string" ? raw.given_name : null,
                  familyName: typeof raw.family_name === "string" ? raw.family_name : null,
                  fullName: typeof raw.name === "string" ? raw.name : null,
                },
                { workspaceDomain: domain, bootstrapSuperAdminEmails },
              );
              await recordSignInAttempt({ claims, method: "google", decision });
              if (!decision.ok) {
                logger.warn({ reason: decision.reason }, "google sign-in denied");
                return { email: claims.email?.toLowerCase() ?? "", name: String(profile.name ?? "") };
              }
              await bindGoogleIdentity(decision, claims.sub);
              // Canonical email keeps users 1:1 with employees for alternate identities.
              return { email: decision.canonicalEmail, name: String(profile.name ?? ""), image: profile.picture };
            },
          },
        }
      : {},
    user: {
      /** Defence in depth: re-run the gate on every provider-driven sign-in. */
      async validateUserInfo({ source }) {
        if (source.method !== "oauth" || source.oauth?.providerId !== "google") return { error: "provider_not_allowed" };
        if (source.action !== "sign-in") return { error: "sign_up_disabled" };
        const claims = claimsFrom(source.oauth.profile ?? {});
        const decision = await evaluateGoogleSignIn(claims, domain, gateLookups);
        return decision.ok ? undefined : { error: decision.reason };
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Users are pre-provisioned with their employee record; Better Auth never creates them.
          before: async () => false,
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [emp] = await db
              .select({ status: employees.status })
              .from(employees)
              .where(and(eq(employees.userId, session.userId as string)))
              .limit(1);
            if (!emp || emp.status !== "active") return false;
            return { data: session };
          },
        },
      },
    },
    plugins: [...(devLoginEnabled() ? [devLoginPlugin()] : []), nextCookies()],
  });
}

type Auth = ReturnType<typeof buildAuth>;
const g = globalThis as typeof globalThis & { __kwAuth?: Auth };
export const auth: Auth = g.__kwAuth ?? (g.__kwAuth = buildAuth());
