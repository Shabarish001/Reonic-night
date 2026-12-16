"use client";

import { Ban, Camera, Loader2, Mic } from "lucide-react";
import { useRef, useState } from "react";
import { VoiceRecorder } from "@/components/capture/recorder";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { api } from "@/contract/api";
import type { Survey } from "@/contract/schemas";
import { useResolveFlag, useTranscribe } from "@/lib/queries";

type Mode = "choose" | "speak" | "not_available";

/**
 * Page 6 · Resolve flag.
 * What is missing and why → add a photo or say it (re-runs only that section),
 * or mark "Not available" with a reason.
 */
export function FlagSheet({ survey, flagId, onClose }: { survey: Survey; flagId: string | null; onClose: () => void }) {
  const flag = survey.flags.find((f) => f.id === flagId && !f.resolved);
  return (
    <Sheet open={!!flag} onClose={onClose} title={flag?.message ?? ""} initialSnap="auto">
      {flag && <Body key={flag.id} survey={survey} flagId={flag.id} onClose={onClose} />}
    </Sheet>
  );
}

function Body({ survey, flagId, onClose }: { survey: Survey; flagId: string; onClose: () => void }) {
  const flag = survey.flags.find((f) => f.id === flagId)!;
  const section = survey.template.sections.find((s) => s.key === flag.section);
  const label = section?.label ?? flag.section;
  const resolve = useResolveFlag(survey.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>(flag.action === "add_note" ? "speak" : "choose");
  const [note, setNote] = useState("");
  const [clip, setClip] = useState<{ url: string; secs: number } | null>(null);
  const transcribe = useTranscribe(survey.id);
  const [reason, setReason] = useState("");
  const [uploading, setUploading] = useState(false);
  const busy = uploading || resolve.isPending;

  async function onPhoto(file: File) {
    setUploading(true);
    try {
      const photo = await api.uploadPhoto(survey.id, file, null);
      await resolve.mutateAsync({ flagId, body: { resolution: "added_evidence", photoId: photo.id } });
      onClose();
    } finally {
      setUploading(false);
    }
  }

  const spoken = note.trim();

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-ink-50 p-3.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Why it’s needed</p>
        <p className="mt-1 text-sm text-ink-900">{flag.reason}</p>
        {section?.photoHint && flag.action === "add_photo" && <p className="mt-2 text-xs text-ink-500">Tip: {section.photoHint}</p>}
      </div>

      {busy ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl bg-brand-50 py-8 text-sm font-medium text-brand-700">
          <Loader2 className="size-4 animate-spin" /> Re-running {label} only…
        </div>
      ) : mode === "choose" ? (
        <div className="space-y-2">
          <Button size="lg" className="w-full" onClick={() => fileRef.current?.click()}>
            <Camera /> Add photo
          </Button>
          <Button size="lg" variant="outline" className="w-full" onClick={() => setMode("speak")}>
            <Mic /> Say it instead
          </Button>
          <button onClick={() => setMode("not_available")} className="flex w-full items-center justify-center gap-1.5 py-2 text-sm font-medium text-ink-500 hover:text-ink-900">
            <Ban className="size-4" /> Mark as not available
          </button>
        </div>
      ) : mode === "speak" ? (
        <div className="space-y-3">
          <VoiceRecorder
            audioUrl={clip?.url ?? null}
            durationSec={clip?.secs ?? null}
            onDone={(blob, secs) => {
              setClip({ url: URL.createObjectURL(blob), secs });
              transcribe.mutate(blob, { onSuccess: (r) => setNote((n) => [n.trim(), r.transcript].filter(Boolean).join(" ")) });
            }}
            onClear={() => {
              transcribe.reset();
              setClip(null);
            }}
          />
          {transcribe.isPending ? (
            <div className="flex min-h-16 items-center justify-center gap-2 rounded-xl bg-ink-50 text-sm text-ink-500">
              <Loader2 className="size-4 animate-spin" /> Transcribing…
            </div>
          ) : (
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Record and the transcript appears here, or type it" className="min-h-16" />
          )}
          {transcribe.isError && <p className="text-xs text-low-600">{transcribe.error?.message || "Couldn’t transcribe the recording."} Type it instead.</p>}
          <Button
            className="w-full"
            disabled={!spoken || transcribe.isPending}
            onClick={() => resolve.mutate({ flagId, body: { resolution: "added_evidence", note: spoken } }, { onSuccess: onClose })}
          >
            Add and re-run {label}
          </Button>
          <button onClick={() => setMode(flag.action === "add_note" ? "not_available" : "choose")} className="w-full py-1 text-sm font-medium text-ink-500 hover:text-ink-900">
            {flag.action === "add_note" ? "Mark as not available" : "Back"}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium">Why isn’t it available?</p>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Cabinet was locked, owner will send a photo" autoFocus />
          <Button
            className="w-full"
            disabled={!reason.trim()}
            onClick={() => resolve.mutate({ flagId, body: { resolution: "not_available", note: reason.trim() } }, { onSuccess: onClose })}
          >
            <Ban /> Mark as not available
          </Button>
          <button onClick={() => setMode(flag.action === "add_note" ? "speak" : "choose")} className="w-full py-1 text-sm font-medium text-ink-500 hover:text-ink-900">
            Back
          </button>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPhoto(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}
