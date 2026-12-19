import type { ReactNode } from "react";
import { Clock, TreePalm, Wallet, MessageCircle } from "lucide-react";
import { AppLogo } from "@/components/shell/brand";
import { AreaTile } from "@/components/shell/area-tile";
import type { AreaHue } from "@/components/shell/area";
import { APP_NAME } from "@/config/brand";

const POINTS: { icon: typeof Clock; hue: AreaHue; text: string }[] = [
  { icon: Clock, hue: "sky", text: "Clock in, take a break and send your end-of-day report." },
  { icon: TreePalm, hue: "teal", text: "Request leave and see the days you have left." },
  { icon: Wallet, hue: "lime", text: "See your salary slips and every transfer." },
  { icon: MessageCircle, hue: "pink", text: "Talk with your team and on client projects." },
];

/**
 * Sign-in frame (DIRECTION-V3 §7, SURFACE-GUIDE §1): the one brand moment. The warm canvas, the
 * product mark, the form on the left; on desktops a hero-tinted panel says in plain words what the
 * portal is for. Phones: one calm column.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh grid-cols-1 bg-canvas text-ink lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-h-dvh flex-col">
        <header className="flex h-16 items-center px-5 md:px-10">
          <AppLogo className="h-6" />
        </header>
        <main className="flex flex-1 items-center justify-center px-4 py-8 md:px-10">
          <div className="w-full max-w-[28rem]">{children}</div>
        </main>
        <p className="px-6 pb-6 text-center text-meta text-ink-2 md:px-10 lg:text-left">{APP_NAME} · for company staff only. Every sign-in is recorded.</p>
      </div>
      <aside aria-label={`What ${APP_NAME} is for`} className="hidden p-4 lg:flex">
        <div className="kw-hero flex w-full flex-col justify-center px-12 py-14 xl:px-16">
          <p className="font-voice max-w-[14ch] text-[2.75rem] leading-[1.08] text-ink">Your workday, in one place.</p>
          <ul className="mt-10 flex max-w-md flex-col gap-4">
            {POINTS.map(({ icon, hue, text }) => (
              <li key={text} className="flex items-center gap-4 text-read text-ink">
                <AreaTile icon={icon} hue={hue} size="lg" className="bg-surface" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
