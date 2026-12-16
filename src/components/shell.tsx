import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Phone-width frame used by every installer screen. */
export function MobileShell({
  title,
  subtitle,
  back,
  right,
  children,
  footer,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: string;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-ink-50 sm:border-x sm:border-ink-200">
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-ink-200/70 bg-ink-50/90 px-3 py-3 backdrop-blur">
        {back ? (
          <Link href={back} className="rounded-full p-1.5 text-ink-700 hover:bg-ink-100" aria-label="Back">
            <ChevronLeft className="size-5" />
          </Link>
        ) : (
          <Logo />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] font-semibold leading-5">{title}</h1>
          {subtitle && <p className="truncate text-xs text-ink-500">{subtitle}</p>}
        </div>
        {right}
      </header>
      <main className={cn("flex-1 px-4 py-4", className)}>{children}</main>
      {footer && (
        <div className="sticky bottom-0 z-30 border-t border-ink-200 bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          {footer}
        </div>
      )}
    </div>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-8 items-center justify-center rounded-lg bg-ink-950 text-[11px] font-black tracking-tight text-white", className)}>
      SV
    </span>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">{children}</h2>
      {right}
    </div>
  );
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return <div className="svc-pulse py-16 text-center text-sm text-ink-500">{label}</div>;
}

export function ErrorBlock({ error }: { error: unknown }) {
  return (
    <div className="rounded-xl bg-low-100 p-4 text-sm text-low-600">
      {error instanceof Error ? error.message : "Something went wrong"}
    </div>
  );
}
