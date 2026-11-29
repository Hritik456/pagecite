import type { ReactNode } from "react";
import { REPO_URL } from "../config";
import { Link } from "../route";
import { LogoMark } from "./Logo";

export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-4 py-5">
      <Link href="/" className="flex items-center gap-2.5 text-[1.25rem] font-bold font-stretch-[112%]">
        <LogoMark className="size-7" markClass="fill-ultra" />
        PageCite
      </Link>
      <nav aria-label="Site" className="flex gap-5 text-[0.9375rem] font-medium sm:gap-7">
        {children}
        <a href={REPO_URL} className="underline-offset-4 hover:underline">
          GitHub
        </a>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-20 flex flex-wrap items-center justify-between gap-4 border-t-2 border-ink py-6 text-[0.9375rem]">
      <p className="flex items-center gap-2">
        <LogoMark className="size-5" markClass="fill-ultra" />
        Built by Ritik Ahirwar
      </p>
      <a href={REPO_URL} className="font-semibold underline underline-offset-4">
        Source on GitHub
      </a>
    </footer>
  );
}

/** A section filed behind a divider tab: the tab names it (structure, not decoration). */
export function Filed({ id, tab, children }: { id?: string; tab: string; children: ReactNode }) {
  const headingId = `${id ?? tab.replace(/\W+/g, "-").toLowerCase()}-title`;
  return (
    <section id={id} aria-labelledby={headingId} className="mt-16 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)]">
      <h2
        id={headingId}
        className="w-fit rounded-t-[3px] border-2 border-b-0 border-ink px-4 py-2.5 text-[1.0625rem] font-bold leading-snug font-stretch-[112%] lg:w-auto lg:self-start lg:rounded-l-[3px] lg:rounded-tr-none lg:border-b-2 lg:border-r-0 lg:py-3"
      >
        {tab}
      </h2>
      <div className="border-2 border-ink p-5 sm:p-7">{children}</div>
    </section>
  );
}
