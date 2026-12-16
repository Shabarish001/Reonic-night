"use client";

import { Ban, CheckCircle2, Home } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { LoadingBlock, MobileShell, SectionTitle } from "@/components/shell";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";

/** Page 7 · Submitted */
export default function DonePage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey } = useSurvey(id);

  const footer = (
    <Link href={paths.visits} className={buttonVariants({ variant: "brand", size: "lg", className: "w-full rounded-full" })}>
      <Home /> Back to site visits
    </Link>
  );
  if (!survey) return <MobileShell title="Submitted" footer={footer}><LoadingBlock /></MobileShell>;

  const label = (key: string) => survey.template.fields.find((d) => d.key === key)?.label ?? key;
  const completed = survey.fields.filter((f) => f.value !== null && f.status !== "not_available").length;
  const checked = survey.fields.filter((f) => f.status === "confirmed" || f.status === "edited").length;
  const naFields = survey.fields.filter((f) => f.status === "not_available");
  const naFlags = survey.flags.filter((f) => f.resolution === "not_available");
  const open = survey.flags.filter((f) => !f.resolved);

  return (
    <MobileShell title="Submitted" subtitle={survey.address} back={paths.visits} footer={footer}>
      <div className="flex flex-col items-center pt-8 text-center">
        <CheckCircle2 className="size-16 text-high-600" />
        <h2 className="mt-4 text-[28px] font-semibold tracking-tight">Sent to planning</h2>
        <p className="mt-2 max-w-72 text-[15px] leading-5 text-ink-500">
          {survey.address} is saved as a plan-ready record with evidence for every answer.
        </p>
      </div>

      <div className="mt-8 grid grid-cols-3 gap-2">
        <Stat value={`${completed}/${survey.fields.length}`} label="Fields completed" />
        <Stat value={checked} label="Checked by you" />
        <Stat value={naFields.length + naFlags.length} label="Not available" />
      </div>

      {(naFields.length > 0 || naFlags.length > 0) && (
        <>
          <SectionTitle>Marked not available</SectionTitle>
          <Card className="divide-y divide-ink-100">
            {naFlags.map((f) => (
              <div key={f.id} className="flex gap-3 px-3.5 py-3 text-sm">
                <Ban className="mt-0.5 size-4 shrink-0 text-ink-300" />
                <div>
                  <p className="font-medium">{f.message}</p>
                  {f.resolutionNote && <p className="text-xs text-ink-500">“{f.resolutionNote}”</p>}
                </div>
              </div>
            ))}
            {naFields
              .filter((f) => !naFlags.some((x) => x.fieldKey === f.key))
              .map((f) => (
                <div key={f.key} className="flex gap-3 px-3.5 py-3 text-sm">
                  <Ban className="mt-0.5 size-4 shrink-0 text-ink-300" />
                  <p className="font-medium">{label(f.key)}</p>
                </div>
              ))}
          </Card>
        </>
      )}

      {open.length > 0 && (
        <p className="mt-4 rounded-xl bg-medium-100 p-3 text-xs text-medium-600">
          Submitted with {open.length} open {open.length === 1 ? "flag" : "flags"}: {open.map((f) => f.message).join(", ")}.
        </p>
      )}
    </MobileShell>
  );
}

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <Card className="p-3 text-center">
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      <p className="text-[11px] text-ink-500">{label}</p>
    </Card>
  );
}
