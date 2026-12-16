"use client";

import { Check, Home, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { ErrorBlock, LoadingBlock } from "@/components/shell";
import { buttonVariants } from "@/components/ui/button";
import type { SurveySummary } from "@/contract/schemas";
import { useSurveys } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";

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
  const today = (data ?? [])
    .filter((s) => s.status !== "submitted" || isToday(s.scheduledAt ?? s.createdAt))
    .sort((a, b) => (a.scheduledAt ?? a.createdAt).localeCompare(b.scheduledAt ?? b.createdAt));
  const earlier = (data ?? []).filter((s) => !today.includes(s));
  const nextId = today.find((s) => s.status === "capturing")?.id;
  const now = new Date();
  const dateLabel = `${now.toLocaleDateString("en-GB", { weekday: "short" })}, ${now.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;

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
  const sub = [s.address, s.scheduledAt && !done ? time(s.scheduledAt) : null].filter(Boolean).join(" · ");
  return (
    <Link href={hrefFor(s)} className="flex items-center gap-4 rounded-2xl border border-ink-200 bg-white p-4 transition-colors hover:border-ink-300">
      <span
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-xl",
          done ? "bg-high-100 text-high-600" : "bg-brand-100 text-brand-600",
        )}
      >
        {done ? <Check className="size-5" /> : busy ? <Loader2 className="size-5 animate-spin" /> : <Home className="size-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] font-semibold">{s.customerName || s.address}</p>
        <p className="truncate text-sm text-ink-500">{s.customerName ? sub : sub.replace(`${s.address} · `, "")}</p>
      </div>
      {done ? (
        <span className="text-sm font-semibold text-high-600">Plan-ready</span>
      ) : next ? (
        <span className="rounded-full bg-ink-950 px-3 py-1 text-sm font-semibold text-white">Next</span>
      ) : s.status === "review" ? (
        <span className="text-sm font-semibold text-brand-600">Review{s.openFlags ? ` · ${s.openFlags}` : ""}</span>
      ) : (
        <span className="text-sm font-medium text-ink-500">{busy ? "Processing" : "In progress"}</span>
      )}
    </Link>
  );
}
