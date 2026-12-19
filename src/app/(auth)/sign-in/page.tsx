import { redirect } from "next/navigation";
import { getActor } from "@/platform/authz";
import { env } from "@/platform/env";
import { devLoginEnabled } from "@/platform/auth/dev-login-guard";
import { listDevLoginEmployees } from "@/modules/identity/service";
import { Banner } from "@/components/shell/banner";
import { GoogleButton } from "./google-button";
import { DevLogin } from "./dev-login";
import { APP_NAME } from "@/config/brand";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/**
 * Sign in (SURFACE-GUIDE §1): one voice line, one sentence, one button. The dev-login list sits below a
 * rule and only exists when DEV_LOGIN=1.
 */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const { next, reason } = await searchParams;
  if (await getActor()) redirect("/dashboard");
  const e = env();
  const googleConfigured = Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
  const devUsers = devLoginEnabled() ? await listDevLoginEmployees() : null;

  return (
    <div className="flex flex-col">
      <h1 className="font-voice text-[2rem] leading-[1.12] text-ink lg:text-[2.25rem]">
        <span className="lg:hidden">Your workday, in one place.</span>
        <span className="hidden lg:inline">Sign in to {APP_NAME}</span>
      </h1>
      <p className="mt-3 text-read text-ink-2">Use your work Google account. No password needed.</p>

      {reason === "signed_out" && (
        <Banner tone="info" className="mt-6" title="You were signed out.">
          If you didn’t expect this, your access may have changed. Ask an admin.
        </Banner>
      )}

      <div className="mt-8">
        <GoogleButton configured={googleConfigured} next={next} />
        {!googleConfigured && <p className="mt-3 text-ui font-normal text-ink-2">Google sign-in isn’t set up on this server yet. An admin needs to add the Google keys.</p>}
      </div>

      {devUsers && <DevLogin users={devUsers} next={next} />}
    </div>
  );
}
