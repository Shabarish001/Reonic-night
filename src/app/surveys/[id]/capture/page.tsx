"use client";

import { Wand2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { PhotoPicker, StepBar } from "@/components/capture/photo-picker";
import { ErrorBlock, LoadingBlock, MobileShell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import type { Survey } from "@/contract/schemas";
import { useDeletePhoto, useSurvey, useUpdatePhoto, useUploadPhoto } from "@/lib/queries";
import { paths } from "@/lib/routes";

const SAMPLE_FILES: Record<string, string> = {
  roof: "roof.svg",
  electrical: "meter.svg",
  heating: "heating.svg",
  spaces: "basement.svg",
  wallbox: "driveway.svg",
};

/** Page 2 · Capture photos */
export default function CapturePage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey, isLoading, error } = useSurvey(id);
  if (isLoading) return <MobileShell title="Photos" back={paths.newVisit}><LoadingBlock /></MobileShell>;
  if (error || !survey) return <MobileShell title="Photos" back={paths.newVisit}><ErrorBlock error={error} /></MobileShell>;
  return <Capture survey={survey} />;
}

function Capture({ survey }: { survey: Survey }) {
  const id = survey.id;
  const router = useRouter();
  const upload = useUploadPhoto(id);
  const remove = useDeletePhoto(id);
  const retag = useUpdatePhoto(id);
  const [uploading, setUploading] = useState(0);

  /** Upload files, auto-tagging each to the next category that has no photo yet. */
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
  }

  return (
    <MobileShell
      title={survey.address}
      subtitle={survey.customerName || undefined}
      back={paths.newVisit}
      footer={
        <div className="space-y-4">
          <StepBar step={0} total={2} />
          <div className="flex items-center justify-between">
            <Link href={paths.newVisit} className="px-1 text-[15px] font-medium text-ink-900">
              Back
            </Link>
            <Button
              size="lg"
              className="rounded-full px-8"
              disabled={survey.photos.length === 0 || uploading > 0}
              onClick={() => router.push(paths.memo(id))}
            >
              Next
            </Button>
          </div>
        </div>
      }
    >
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
    </MobileShell>
  );
}
