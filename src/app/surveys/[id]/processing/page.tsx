"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, FileText, Image as ImageIcon, Loader2, Mic, ScanSearch, ShieldCheck } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { MobileShell } from "@/components/shell";
import { Progress } from "@/components/ui/progress";
import type { ProcessingStage } from "@/contract/schemas";
import { qk, useProcessingStatus, useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";

const STEPS: { stage: ProcessingStage; label: string; detail: string; Icon: typeof Check }[] = [
  { stage: "reading_photos", label: "Reading photos", detail: "Roof, meter cabinet, heating, spaces", Icon: ImageIcon },
  { stage: "transcribing", label: "Transcribing memo", detail: "Speech to text", Icon: Mic },
  { stage: "extracting", label: "Extracting fields", detail: "Value, evidence and confidence per field", Icon: ScanSearch },
  { stage: "cross_checking", label: "Cross-checking", detail: "Photos against memo, finding gaps", Icon: ShieldCheck },
];
const ORDER: ProcessingStage[] = ["queued", "reading_photos", "transcribing", "extracting", "cross_checking", "done"];

export default function ProcessingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: survey } = useSurvey(id);
  const { data: status } = useProcessingStatus(id, true);

  useEffect(() => {
    if (status?.stage === "done") {
      qc.invalidateQueries({ queryKey: qk.survey(id) });
      qc.invalidateQueries({ queryKey: qk.surveys });
      const t = setTimeout(() => router.replace(paths.review(id)), 700);
      return () => clearTimeout(t);
    }
  }, [status?.stage, id, qc, router]);

  const current = ORDER.indexOf(status?.stage ?? "queued");

  return (
    <MobileShell title="Generating survey" subtitle={survey?.address} back={paths.home}>
      <div className="flex flex-col items-center pt-8 text-center">
        <div className="relative flex size-20 items-center justify-center rounded-3xl bg-ink-950 text-white">
          <FileText className="size-8" />
          <span className="absolute -right-1 -top-1 size-4 rounded-full bg-brand-500 svc-pulse" />
        </div>
        <h2 className="mt-5 text-xl font-semibold">{status?.message ?? "Starting…"}</h2>
        <p className="mt-1 text-sm text-ink-500">
          {survey ? `${survey.photos.length} photos${survey.memo ? " and a memo" : ""}` : " "}
        </p>
        <Progress value={status?.progress ?? 0} className="mt-6 max-w-64" />
      </div>

      <ol className="mt-10 space-y-1">
        {STEPS.map(({ stage, label, detail, Icon }) => {
          const idx = ORDER.indexOf(stage);
          const done = current > idx;
          const active = current === idx;
          return (
            <li key={stage} className={cn("flex items-center gap-3 rounded-2xl p-3 transition-colors", active && "bg-white shadow-sm")}>
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-full",
                  done ? "bg-high-100 text-high-600" : active ? "bg-brand-100 text-brand-600" : "bg-ink-100 text-ink-300",
                )}
              >
                {done ? <Check className="size-4" /> : active ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
              </span>
              <div className="text-left">
                <p className={cn("text-sm font-medium", !done && !active && "text-ink-500")}>{label}</p>
                <p className="text-xs text-ink-500">{detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </MobileShell>
  );
}
