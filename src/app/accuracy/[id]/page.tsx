"use client";

import { Check, Minus, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DeskShell } from "@/components/desk-shell";
import { LoadingBlock } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { AccuracyRow } from "@/contract/schemas";
import { useAccuracy, useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn, formatValue } from "@/lib/utils";

const RESULT: Record<AccuracyRow["result"], { label: string; tone: "high" | "medium" | "low" | "neutral"; Icon: typeof Check }> = {
  match: { label: "Match", tone: "high", Icon: Check },
  close: { label: "Close", tone: "medium", Icon: Check },
  miss: { label: "Miss", tone: "low", Icon: X },
  not_predicted: { label: "Not found", tone: "neutral", Icon: Minus },
};

export default function AccuracyPage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey } = useSurvey(id);
  const { data: report, isLoading, error } = useAccuracy(id);

  const sections = survey?.template.sections ?? [];
  const pct = report ? Math.round(report.score * 100) : 0;

  return (
    <DeskShell
      crumbs={
        <span>
          <Link href={paths.planner(id)} className="hover:underline">
            {survey?.address ?? id}
          </Link>{" "}
          / Accuracy
        </span>
      }
    >
      {isLoading && <LoadingBlock />}
      {error && (
        <Card className="mx-auto max-w-lg p-8 text-center">
          <p className="text-lg font-semibold">No installer survey on file</p>
          <p className="mt-2 text-sm text-ink-500">
            Accuracy needs the installer’s real survey for this home. Try one of the held-out sample homes.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Link href={paths.accuracy("home-okafor")} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Am Hang 4
            </Link>
            <Link href={paths.accuracy("home-weber")} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Lindenstraße 12
            </Link>
          </div>
        </Card>
      )}
      {report && (
        <>
          <div className="grid gap-4 md:grid-cols-[320px_1fr]">
            <Card className="flex flex-col items-center justify-center p-6 text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">Field accuracy</p>
              <p className={cn("mt-2 text-7xl font-semibold tabular-nums", pct >= 80 ? "text-high-600" : pct >= 60 ? "text-medium-600" : "text-low-600")}>
                {pct}%
              </p>
              <p className="mt-2 text-sm text-ink-500">
                {report.matched} of {report.total} fields match the installer’s survey
              </p>
              <p className="mt-4 text-[11px] text-ink-300">Raw copilot output vs. installer survey · numbers within 10% count as close</p>
            </Card>
            <Card className="p-5">
              <p className="mb-4 text-xs font-semibold uppercase tracking-wider text-ink-500">By section</p>
              <div className="space-y-3">
                {sections.map((s) => {
                  const rows = report.rows.filter((r) => r.section === s.key);
                  if (!rows.length) return null;
                  const ok = rows.filter((r) => r.result === "match" || r.result === "close").length;
                  return (
                    <div key={s.key} className="grid grid-cols-[100px_1fr_56px] items-center gap-3 text-sm">
                      <span className="text-ink-700">{s.label}</span>
                      <div className="h-2.5 overflow-hidden rounded-full bg-ink-100">
                        <div className="h-full rounded-full bg-ink-950" style={{ width: `${(ok / rows.length) * 100}%` }} />
                      </div>
                      <span className="text-right tabular-nums text-ink-500">
                        {ok}/{rows.length}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                {(["match", "close", "miss", "not_predicted"] as const).map((k) => (
                  <Badge key={k} tone={RESULT[k].tone}>
                    {RESULT[k].label}: {report.rows.filter((r) => r.result === k).length}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>

          <Card className="mt-4 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Field</th>
                  <th className="px-4 py-2.5 font-medium">Section</th>
                  <th className="px-4 py-2.5 font-medium">Copilot</th>
                  <th className="px-4 py-2.5 font-medium">Installer</th>
                  <th className="px-4 py-2.5 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {report.rows.map((r) => {
                  const def = survey?.template.fields.find((d) => d.key === r.key);
                  const res = RESULT[r.result];
                  return (
                    <tr key={r.key} className={cn(r.result === "miss" && "bg-low-100/40")}>
                      <td className="px-4 py-2.5 font-medium">{r.label}</td>
                      <td className="px-4 py-2.5 text-ink-500">{sections.find((s) => s.key === r.section)?.label}</td>
                      <td className="px-4 py-2.5">{formatValue(r.predicted, def)}</td>
                      <td className="px-4 py-2.5">{formatValue(r.actual, def)}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={res.tone}>
                          <res.Icon /> {res.label}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </DeskShell>
  );
}
