"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Mic } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { MobileShell } from "@/components/shell";
import { Progress } from "@/components/ui/progress";
import { qk, useProcessingStatus, useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Page 4 · Processing, by section */
export default function ProcessingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: survey } = useSurvey(id);
  const { data: status } = useProcessingStatus(id, true);

  useEffect(() => {
    if (status?.stage === "done") {
      qc.invalidateQueries({ queryKey: qk.survey(id) });
      const t = setTimeout(() => router.replace(paths.review(id)), 600);
      return () => clearTimeout(t);
    }
  }, [status?.stage, id, qc, router]);

  const current = status?.current;
  const photo = current?.kind === "photo" ? survey?.photos.find((p) => p.id === current.photoId) : undefined;

  return (
    <MobileShell title="Generating survey" subtitle={survey?.address}>
      {/* What the copilot is reading right now */}
      <div className="relative aspect-[3/2] overflow-hidden rounded-2xl bg-ink-950">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={photo.id} src={photo.url} alt="" className="absolute inset-0 size-full object-cover opacity-90" />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center text-white">
            {current?.kind === "memo" ? (
              <>
                <Mic className="size-8 text-brand-500" />
                <p className="text-sm italic text-white/80">{current.quote ? `“${current.quote}”` : "Listening to the voice memo"}</p>
              </>
            ) : (
              <Loader2 className="size-8 animate-spin text-white/70" />
            )}
          </div>
        )}
        <div className="absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-ink-950/70 to-transparent" />
        <div className="absolute left-0 right-0 top-0 h-0.5 bg-brand-500 svc-pulse" />
        <p className="absolute left-3 top-3 flex items-center gap-1.5 rounded-lg bg-white/90 px-2.5 py-1 text-xs font-semibold text-ink-900">
          <span className="size-1.5 rounded-full bg-brand-500 svc-pulse" />
          {status?.message ?? "Starting…"}
        </p>
      </div>

      <Progress value={status?.progress ?? 0} className="mt-4" />

      <ol className="mt-5 space-y-1">
        {survey?.template.sections.map((s) => {
          const state = status?.sections.find((x) => x.section === s.key)?.state ?? "pending";
          const n = survey.photos.filter((p) => p.section === s.key).length;
          return (
            <li
              key={s.key}
              className={cn("flex items-center gap-3 rounded-2xl p-3 transition-colors", state === "running" && "bg-white shadow-sm")}
            >
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-full",
                  state === "done" ? "bg-high-100 text-high-600" : state === "running" ? "bg-brand-100 text-brand-600" : "bg-ink-100 text-ink-300",
                )}
              >
                {state === "done" ? <Check className="size-4" /> : state === "running" ? <Loader2 className="size-4 animate-spin" /> : <span className="size-1.5 rounded-full bg-current" />}
              </span>
              <div className="flex-1">
                <p className={cn("text-sm font-medium", state === "pending" && "text-ink-500")}>{s.label}</p>
                <p className="text-xs text-ink-500">
                  {n ? `${n} ${n === 1 ? "photo" : "photos"}` : "No photo"}
                  {survey.memo ? " · memo" : ""}
                </p>
              </div>
              <span className="text-xs text-ink-500">{state === "done" ? "Done" : state === "running" ? "Reading" : ""}</span>
            </li>
          );
        })}
        <li className={cn("flex items-center gap-3 rounded-2xl p-3", status?.stage === "cross_checking" && "bg-white shadow-sm")}>
          <span
            className={cn(
              "flex size-9 items-center justify-center rounded-full",
              status?.stage === "done" ? "bg-high-100 text-high-600" : status?.stage === "cross_checking" ? "bg-brand-100 text-brand-600" : "bg-ink-100 text-ink-300",
            )}
          >
            {status?.stage === "done" ? <Check className="size-4" /> : status?.stage === "cross_checking" ? <Loader2 className="size-4 animate-spin" /> : <span className="size-1.5 rounded-full bg-current" />}
          </span>
          <div className="flex-1">
            <p className="text-sm font-medium">Cross-check</p>
            <p className="text-xs text-ink-500">Photos against memo, finding what’s missing</p>
          </div>
        </li>
      </ol>
    </MobileShell>
  );
}
