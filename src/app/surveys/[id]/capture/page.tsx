"use client";

import { Sparkles, Wand2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { PhotoPicker, StepBar } from "@/components/capture/photo-picker";
import { VoiceRecorder } from "@/components/capture/recorder";
import { ErrorBlock, LoadingBlock, MobileShell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { api } from "@/contract/api";
import type { Survey } from "@/contract/schemas";
import { useDeletePhoto, useSaveMemo, useSurvey, useUpdatePhoto, useUploadPhoto } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { useCapture } from "@/stores/capture";

const SAMPLE_FILES: Record<string, string> = {
  roof: "roof.svg",
  electrical: "meter.svg",
  heating: "heating.svg",
  spaces: "basement.svg",
  wallbox: "driveway.svg",
};
const SAMPLE_NOTES =
  "Family of four, no solar yet. Main fuse 63 A. Gas boiler from 2009, radiators. Battery in the utility room, heat pump on the side path. About 4,200 kWh a year.";

export default function CapturePage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey, isLoading, error } = useSurvey(id);
  if (isLoading) return <MobileShell title="Capture" back={paths.home}><LoadingBlock /></MobileShell>;
  if (error || !survey) return <MobileShell title="Capture" back={paths.home}><ErrorBlock error={error} /></MobileShell>;
  return <Capture survey={survey} />;
}

function Capture({ survey }: { survey: Survey }) {
  const id = survey.id;
  const router = useRouter();
  const upload = useUploadPhoto(id);
  const remove = useDeletePhoto(id);
  const retag = useUpdatePhoto(id);
  const saveMemo = useSaveMemo(id);
  const draft = useCapture((s) => s.drafts[id]);
  const setAudio = useCapture((s) => s.setAudio);
  const setNotes = useCapture((s) => s.setNotes);
  const [step, setStep] = useState<0 | 1>(0);
  const [uploading, setUploading] = useState(0);
  const [starting, setStarting] = useState(false);

  /** Upload files, auto-tagging each to the next section that has no photo yet. */
  async function addFiles(files: File[], forced?: string) {
    const taken = new Set(survey.photos.map((p) => p.section));
    setUploading(files.length);
    try {
      for (const file of files) {
        const section = forced ?? survey.template.sections.find((s) => !taken.has(s.key))?.key ?? null;
        taken.add(section);
        await upload.mutateAsync({ file, section });
        setUploading((n) => n - 1);
      }
    } finally {
      setUploading(0);
    }
  }

  async function fillSamples() {
    for (const s of survey.template.sections) {
      const name = SAMPLE_FILES[s.key];
      if (!name || survey.photos.some((p) => p.section === s.key)) continue;
      const blob = await (await fetch(`/samples/${name}`)).blob();
      await addFiles([new File([blob], name, { type: "image/svg+xml" })], s.key);
    }
    if (!draft?.notes && !draft?.audio) setNotes(id, SAMPLE_NOTES);
  }

  async function generate() {
    setStarting(true);
    try {
      if (draft?.audio || draft?.notes.trim()) {
        await saveMemo.mutateAsync({ audio: draft.audio, durationSec: draft.durationSec, notes: draft.notes.trim() || undefined });
      }
      await api.generate(id);
      router.push(paths.processing(id));
    } catch {
      setStarting(false);
    }
  }

  const photoCount = survey.photos.length;
  const hasMemo = !!draft?.audio || !!draft?.notes.trim() || !!survey.memo;

  return (
    <MobileShell
      title={survey.address}
      subtitle={survey.customerName}
      back={paths.home}
      footer={
        <div className="space-y-4">
          <StepBar step={step} total={2} />
          <div className="flex items-center justify-between">
            {step === 0 ? (
              <Link href={paths.home} className="px-1 text-[15px] font-medium text-ink-900">
                Back
              </Link>
            ) : (
              <button onClick={() => setStep(0)} className="px-1 text-[15px] font-medium text-ink-900">
                Back
              </button>
            )}
            {step === 0 ? (
              <Button size="lg" className="rounded-full px-8" disabled={photoCount === 0 || uploading > 0} onClick={() => setStep(1)}>
                Next
              </Button>
            ) : (
              <Button size="lg" variant="brand" className="rounded-full px-6" disabled={starting} onClick={generate}>
                <Sparkles /> {starting ? "Starting…" : "Generate survey"}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {step === 0 ? (
        <>
          <h2 className="mt-2 text-[28px] font-semibold leading-8 tracking-tight">Any photos of the home?</h2>
          <p className="mb-5 mt-2 text-[15px] leading-5 text-ink-500">
            About 5 photos: roof, meter cabinet, heating, and space for a battery or heat pump.
          </p>
          <PhotoPicker
            sections={survey.template.sections}
            photos={survey.photos}
            uploading={uploading}
            onAdd={(files) => addFiles(files)}
            onRemove={(pid) => remove.mutate(pid)}
            onRetag={(pid, section) => retag.mutate({ photoId: pid, section })}
          />
          <button onClick={fillSamples} className="mx-auto mt-5 flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
            <Wand2 className="size-3.5" /> Demo: use sample photos
          </button>
        </>
      ) : (
        <>
          <h2 className="mt-2 text-[28px] font-semibold leading-8 tracking-tight">Anything the photos can’t show?</h2>
          <p className="mb-5 mt-2 text-[15px] leading-5 text-ink-500">
            Record a 30-second memo or type notes: occupants, yearly kWh, what the customer wants.
          </p>
          <Card className="space-y-3 p-4">
            <VoiceRecorder
              audioUrl={draft?.audioUrl ?? null}
              durationSec={draft?.durationSec ?? null}
              onDone={(blob, secs) => setAudio(id, blob, secs)}
              onClear={() => setAudio(id, null, null)}
            />
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-ink-300">
              <span className="h-px flex-1 bg-ink-100" /> or type <span className="h-px flex-1 bg-ink-100" />
            </div>
            <Textarea
              placeholder="Occupants, yearly kWh, anything the photos can’t show…"
              value={draft?.notes ?? ""}
              onChange={(e) => setNotes(id, e.target.value)}
            />
          </Card>
          <p className="mt-4 text-center text-xs text-ink-500">
            {photoCount} {photoCount === 1 ? "photo" : "photos"} · {hasMemo ? "memo added" : "no memo (optional)"}
          </p>
        </>
      )}
    </MobileShell>
  );
}
