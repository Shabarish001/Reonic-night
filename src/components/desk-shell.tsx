import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "./shell";

/** Desktop frame for planner + accuracy pages. */
export function DeskShell({ children, crumbs, right }: { children: ReactNode; crumbs?: ReactNode; right?: ReactNode }) {
  return (
    <div className="min-h-dvh bg-ink-50">
      <header className="sticky top-0 z-30 border-b border-ink-200 bg-white">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-5">
          <Link href="/planner" className="flex items-center gap-2">
            <Logo className="size-7" />
            <span className="text-sm font-semibold">Site Visit Copilot</span>
            <span className="rounded-md bg-ink-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-500">Planner</span>
          </Link>
          {crumbs && <span className="text-ink-300">/</span>}
          <div className="min-w-0 flex-1 truncate text-sm text-ink-700">{crumbs}</div>
          {right}
          <Link href="/" className="text-xs font-medium text-ink-500 hover:text-ink-900">
            Installer app →
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-6">{children}</main>
    </div>
  );
}
