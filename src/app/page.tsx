"use client";

import { AlertTriangle, Camera, ChevronRight, LayoutDashboard, Plus } from "lucide-react";
import Link from "next/link";
import { ErrorBlock, LoadingBlock, MobileShell, SectionTitle } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { SurveySummary } from "@/contract/schemas";
import { useSurveys } from "@/lib/queries";
import { nextStepFor, paths } from "@/lib/routes";
import { timeAgo } from "@/lib/utils";

const STATUS: Record<SurveySummary["status"], { label: string; tone: "neutral" | "medium" | "brand" | "high" }> = {
  capturing: { label: "Capturing", tone: "neutral" },
  processing: { label: "Processing", tone: "medium" },
  review: { label: "Needs review", tone: "brand" },
  submitted: { label: "Plan-ready", tone: "high" },
};

export default function HomePage() {
  const { data, isLoading, error } = useSurveys();
  const active = data?.filter((s) => s.status !== "submitted") ?? [];
  const done = data?.filter((s) => s.status === "submitted") ?? [];

  return (
    <MobileShell
      title="Site Visit Copilot"
      subtitle="Your site visits"
      right={
        <Link href={paths.plannerList} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <LayoutDashboard /> Planner
        </Link>
      }
      footer={
        <Link href={paths.newHome} className={buttonVariants({ variant: "brand", size: "lg", className: "w-full" })}>
          <Plus /> New home
        </Link>
      }
    >
      {isLoading && <LoadingBlock />}
      {error && <ErrorBlock error={error} />}
      {data && (
        <>
          <SectionTitle>In progress</SectionTitle>
          {active.length === 0 && <p className="text-sm text-ink-500">Nothing in progress. Tap “New home” to start.</p>}
          <div className="space-y-2">
            {active.map((s) => (
              <HomeRow key={s.id} s={s} />
            ))}
          </div>
          {done.length > 0 && (
            <>
              <SectionTitle>Submitted</SectionTitle>
              <div className="space-y-2">
                {done.map((s) => (
                  <HomeRow key={s.id} s={s} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </MobileShell>
  );
}

function HomeRow({ s }: { s: SurveySummary }) {
  const st = STATUS[s.status];
  return (
    <Link href={nextStepFor(s)}>
      <Card className="flex items-center gap-3 p-3.5 transition-colors hover:border-ink-300">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold">{s.address}</p>
          </div>
          <p className="truncate text-xs text-ink-500">
            {s.customerName} · {timeAgo(s.createdAt)}
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <Badge tone={st.tone}>{st.label}</Badge>
            <Badge>
              <Camera /> {s.photoCount}
            </Badge>
            {s.openFlags > 0 && (
              <Badge tone="low">
                <AlertTriangle /> {s.openFlags} {s.openFlags === 1 ? "flag" : "flags"}
              </Badge>
            )}
          </div>
        </div>
        <ChevronRight className="size-5 text-ink-300" />
      </Card>
    </Link>
  );
}
