"use client";

import { CheckCircle2, LayoutDashboard, Target } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { MobileShell } from "@/components/shell";
import { buttonVariants } from "@/components/ui/button";
import { useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";

export default function DonePage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey } = useSurvey(id);
  const edited = survey?.fields.filter((f) => f.status !== "ai").length ?? 0;
  return (
    <MobileShell
      title="Submitted"
      back={paths.home}
      footer={
        <div className="grid gap-2">
          <Link href={paths.planner(id)} className={buttonVariants({ size: "lg" })}>
            <LayoutDashboard /> Open planner view
          </Link>
          <Link href={paths.home} className={buttonVariants({ variant: "outline", size: "lg" })}>
            Back to my visits
          </Link>
        </div>
      }
    >
      <div className="flex flex-col items-center pt-16 text-center">
        <CheckCircle2 className="size-16 text-high-600" />
        <h2 className="mt-4 text-2xl font-semibold">Plan-ready</h2>
        <p className="mt-2 max-w-72 text-sm text-ink-500">
          {survey?.address} is saved as a structured record with evidence for every field. The planner can design without a callback.
        </p>
        {survey && (
          <p className="mt-4 text-xs text-ink-500">
            {survey.fields.length} fields · {edited} checked by you · {survey.photos.length} photos
          </p>
        )}
        <Link href={paths.accuracy(id)} className="mt-6 flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
          <Target className="size-4" /> Check copilot accuracy
        </Link>
      </div>
    </MobileShell>
  );
}
