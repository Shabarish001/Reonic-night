"use client";

import { Check, Home, Loader2, PencilLine, Plus } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ErrorBlock, LoadingBlock } from "@/components/shell";
import { buttonVariants } from "@/components/ui/button";
import type { SurveySummary } from "@/contract/schemas";
import { useSurveys } from "@/lib/queries";
import { useFlash } from "@/stores/review";
import { useEffect } from "react";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";

const subscribeNever = () => () => {};
const todayLabel = () => {
  const now = new Date();
  return `${now.toLocaleDateString("en-GB", { weekday: "short" })}, ${now.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
};
const isToday = (iso: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function hrefFor(s: SurveySummary) {
  switch (s.status) {
    case "capturing":
      return paths.capture(s.id);
    case "processing":
      return paths.processing(s.id);
    case "review":
      return paths.review(s.id);
    default:
      return paths.done(s.id);
  }
}

/** Page 1 · Site visits */
export default function SiteVisitsPage() {
  const { data, isLoading, error } = useSurveys();
  const { flash, setFlash } = useFlash();
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash, setFlash]);
  // In progress first (come back and finish), then not started, then done today
  const rank = (s: SurveySummary) => (s.status === "review" || s.status === "processing" ? 0 : s.status === "capturing" ? 1 : 2);
  const today = (data ?? [])
    .filter((s) => s.status !== "submitted" || isToday(s.scheduledAt ?? s.createdAt))
    .sort((a, b) => rank(a) - rank(b) || (a.scheduledAt ?? a.createdAt).localeCompare(b.scheduledAt ?? b.createdAt));
  const earlier = (data ?? []).filter((s) => !today.includes(s));
  const nextId = today.find((s) => s.status === "capturing")?.id;
  // Read the clock on the client only: Next cannot prerender `new Date()` (the server snapshot is empty).
  const dateLabel = useSyncExternalStore(subscribeNever, todayLabel, () => "");

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-ink-50 sm:border-x sm:border-ink-200">
      <main className="flex-1 px-6 pt-14">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{dateLabel}</p>
        <h1 className="mt-1 font-serif text-[44px] leading-[1.05] tracking-tight">Site visits</h1>

        {isLoading && <LoadingBlock />}
        {error && <ErrorBlock error={error} />}

        {data && (
          <>
            <h2 className="mb-3 mt-8 text-sm font-semibold text-ink-500">Today</h2>
            {today.length === 0 && <p className="text-sm text-ink-500">No visits today. Tap “New home” to start one.</p>}
            <div className="space-y-3">
              {today.map((s) => (
                <VisitRow key={s.id} s={s} next={s.id === nextId} />
              ))}
            </div>

            {earlier.length > 0 && (
              <>
                <h2 className="mb-3 mt-8 text-sm font-semibold text-ink-500">Earlier this week</h2>
                <div className="space-y-3">
                  {earlier.map((s) => (
                    <VisitRow key={s.id} s={s} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </main>
      {flash && (
        <div className="fixed inset-x-0 top-4 z-50 mx-auto flex w-fit items-center gap-2 rounded-full bg-ink-950 px-4 py-2 text-sm font-medium text-white shadow-lg">
          <Check className="size-4" /> {flash}
        </div>
      )}
      <div className="sticky bottom-0 bg-gradient-to-t from-ink-50 via-ink-50 to-transparent px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6">
        <Link href={paths.newVisit} className={buttonVariants({ size: "lg", className: "h-14 w-full rounded-2xl text-base" })}>
          <Plus className="!size-5" /> New home
        </Link>
      </div>
    </div>
  );
}

function VisitRow({ s, next }: { s: SurveySummary; next?: boolean }) {
  const done = s.status === "submitted";
  const busy = s.status === "processing";
  const draft = s.status === "review";
  const sub = draft
    ? s.openItems > 0
      ? `${s.openItems} ${s.openItems === 1 ? "item" : "items"} left`
      : "Ready to submit"
    : busy
      ? "Processing…"
      : [s.customerName ? s.address : null, s.scheduledAt && !done ? time(s.scheduledAt) : null].filter(Boolean).join(" · ");
  return (
    <Link href={hrefFor(s)} className="flex items-center gap-4 rounded-2xl border border-ink-200 bg-white p-4 transition-colors hover:border-ink-300">
      <span
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-xl",
          done ? "bg-high-100 text-high-600" : draft || busy ? "bg-medium-100 text-medium-600" : "bg-brand-100 text-brand-600",
        )}
      >
        {done ? <Check className="size-5" /> : busy ? <Loader2 className="size-5 animate-spin" /> : draft ? <PencilLine className="size-5" /> : <Home className="size-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] font-semibold">{s.customerName || s.address}</p>
        <p className={cn("truncate text-sm", draft && s.openItems > 0 ? "font-medium text-medium-600" : "text-ink-500")}>{sub}</p>
      </div>
      {done ? (
        <span className="text-sm font-semibold text-high-600">Plan-ready</span>
      ) : draft || busy ? (
        <span className="rounded-full bg-medium-100 px-3 py-1 text-sm font-semibold text-medium-600">In progress</span>
      ) : next ? (
        <span className="rounded-full bg-ink-950 px-3 py-1 text-sm font-semibold text-white">Next</span>
      ) : (
        <span className="text-sm font-medium text-ink-500">Not started</span>
      )}
    </Link>
  );
}
