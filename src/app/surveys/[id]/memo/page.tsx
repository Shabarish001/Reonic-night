"use client";

import { Loader2, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { StepBar } from "@/components/capture/photo-picker";
import { VoiceRecorder } from "@/components/capture/recorder";
import { ErrorBlock, LoadingBlock, MobileShell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { api } from "@/contract/api";
import { useSaveMemo, useSurvey, useTranscribe } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { useCapture } from "@/stores/capture";

const SAMPLE_NOTES =
  "Family of four, no solar yet. Main fuse 63 A. Gas boiler from 2009, radiators. Battery in the utility room, heat pump on the side path. About 4,200 kWh a year.";

/** Page 3 · Voice memo */
export default function MemoPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: survey, isLoading, error } = useSurvey(id);
  const saveMemo = useSaveMemo(id);
  const draft = useCapture((s) => s.drafts[id]);
  const setAudio = useCapture((s) => s.setAudio);
  const setNotes = useCapture((s) => s.setNotes);
  const [starting, setStarting] = useState(false);
  const setTranscript = useCapture((s) => s.setTranscript);
  const transcribe = useTranscribe(id);

  /** Send the recording to the back end for speech-to-text, then put the text in the notes. */
  async function runTranscription(audio: Blob) {
    try {
      const { transcript } = await transcribe.mutateAsync(audio);
      const d = useCapture.getState().drafts[id];
      const prevAuto = d?.transcript ?? "";
      // Replace the previous recording's transcript if it's still there, keep anything typed
      const typed = (d?.notes ?? "").replace(prevAuto, "").trim();
      setTranscript(id, transcript);
      setNotes(id, [transcript, typed].filter(Boolean).join("\n\n"));
    } catch {
      /* error shown below with a retry */
    }
  }

  async function generate() {
    setStarting(true);
    try {
      if (draft?.audio || draft?.notes.trim()) {
        await saveMemo.mutateAsync({
          audio: draft.audio,
          durationSec: draft.durationSec,
          notes: draft.notes.trim() || undefined,
          liveTranscript: draft.transcript || undefined, // unedited back-end transcript; notes holds the edited version
        });
      }
      await api.generate(id);
      router.push(paths.processing(id));
    } catch {
      setStarting(false);
    }
  }

  if (isLoading) return <MobileShell title="Voice memo" back={paths.capture(id)}><LoadingBlock /></MobileShell>;
  if (error || !survey) return <MobileShell title="Voice memo" back={paths.capture(id)}><ErrorBlock error={error} /></MobileShell>;

  const hasMemo = !!draft?.audio || !!draft?.notes.trim();

  return (
    <MobileShell
      title={survey.address}
      subtitle={survey.customerName || undefined}
      back={paths.capture(id)}
      footer={
        <div className="space-y-4">
          <StepBar step={1} total={2} />
          <div className="flex items-center justify-between">
            <Link href={paths.capture(id)} className="px-1 text-[15px] font-medium text-ink-900">
              Back
            </Link>
            <Button size="lg" variant="brand" className="rounded-full px-6" disabled={starting || transcribe.isPending} onClick={generate}>
              <Sparkles /> {starting ? "Starting…" : "Generate survey"}
            </Button>
          </div>
        </div>
      }
    >
      <h2 className="mt-2 text-[28px] font-semibold leading-8 tracking-tight">Anything the photos can’t show?</h2>
      <p className="mb-5 mt-2 text-[15px] leading-5 text-ink-500">
        Up to 30 seconds: occupants, yearly kWh, what the customer wants.
      </p>
      <Card className="space-y-3 p-4">
        <VoiceRecorder
          audioUrl={draft?.audioUrl ?? null}
          durationSec={draft?.durationSec ?? null}
          onDone={(blob, secs) => {
            setAudio(id, blob, secs, draft?.transcript ?? "");
            runTranscription(blob);
          }}
          onClear={() => {
            transcribe.reset();
            setAudio(id, null, null, draft?.transcript ?? "");
          }}
        />
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">Transcript and notes</p>
          {transcribe.isPending ? (
            <div className="flex min-h-32 items-center justify-center gap-2 rounded-xl border border-ink-200 bg-ink-50 text-sm text-ink-500">
              <Loader2 className="size-4 animate-spin" /> Transcribing your recording…
            </div>
          ) : (
            <Textarea
              placeholder="Record and the transcript appears here, or type: occupants, yearly kWh, anything the photos can’t show…"
              value={draft?.notes ?? ""}
              onChange={(e) => setNotes(id, e.target.value)}
              className="min-h-32"
            />
          )}
          {transcribe.isError ? (
            <p className="mt-1.5 flex items-center gap-2 text-xs text-low-600">
              Couldn’t transcribe the recording. Type your notes, or
              <button
                type="button"
                onClick={() => draft?.audio && runTranscription(draft.audio)}
                className="flex items-center gap-1 font-semibold underline"
              >
                <RotateCcw className="size-3" /> try again
              </button>
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-ink-500">
              {draft?.transcript ? "Transcribed from your recording. You can edit it before generating." : "After you stop recording, the audio is transcribed here."}
            </p>
          )}
        </div>
      </Card>
      <div className="mt-4 flex flex-col items-center gap-2 text-xs text-ink-500">
        <span>
          {survey.photos.length} {survey.photos.length === 1 ? "photo" : "photos"} · {hasMemo ? "memo added" : "memo is optional"}
        </span>
        {!hasMemo && (
          <button onClick={() => setNotes(id, SAMPLE_NOTES)} className="flex items-center gap-1 font-medium text-brand-600 hover:underline">
            <Wand2 className="size-3.5" /> Demo: use sample notes
          </button>
        )}
      </div>
    </MobileShell>
  );
}
