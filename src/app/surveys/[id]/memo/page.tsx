"use client";

import { Sparkles, Wand2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { StepBar } from "@/components/capture/photo-picker";
import { VoiceRecorder } from "@/components/capture/recorder";
import { ErrorBlock, LoadingBlock, MobileShell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { api } from "@/contract/api";
import { useSaveMemo, useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { useCapture } from "@/stores/capture";

const SAMPLE_NOTES =
  "Family of four, no solar yet. Main fuse 63 A. Gas boiler from 2009, radiators. Battery in the utility room, heat pump on the side path. About 4,200 kWh a year.";

const MOCKING = process.env.NEXT_PUBLIC_API_MOCKING !== "disabled";
const DEMO_TRANSCRIPT =
  "Family of four. Main fuse is 63 amps. Gas boiler from 2009 with radiators. They use about 4,200 kWh a year and want a battery in the utility room.";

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
  const [fallback, setFallback] = useState(false);
  const base = useRef(""); // notes typed before this recording started

  async function generate() {
    setStarting(true);
    try {
      if (draft?.audio || draft?.notes.trim()) {
        await saveMemo.mutateAsync({
          audio: draft.audio,
          durationSec: draft.durationSec,
          notes: draft.notes.trim() || undefined,
          liveTranscript: draft.transcript || undefined, // raw speech-to-text; notes holds the edited version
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
            <Button size="lg" variant="brand" className="rounded-full px-6" disabled={starting} onClick={generate}>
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
          transcript={draft?.transcript ?? ""}
          onDone={(blob, secs, text, liveFailed) => {
            setAudio(id, blob, secs, text);
            // Demo only: with mock data on, stand in for the backend's after-upload transcription
            if (liveFailed && MOCKING) {
              setNotes(id, [base.current, DEMO_TRANSCRIPT].filter(Boolean).join(" "));
              setFallback(true);
            } else setFallback(false);
          }}
          onClear={() => setAudio(id, null, null)}
          onStart={() => {
            base.current = (useCapture.getState().drafts[id]?.notes ?? "").trim();
          }}
          onLiveText={(text) => setNotes(id, [base.current, text].filter(Boolean).join(" "))}
        />
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">Transcript and notes</p>
          <Textarea
            placeholder="Speak and it appears here, or type: occupants, yearly kWh, anything the photos can’t show…"
            value={draft?.notes ?? ""}
            onChange={(e) => setNotes(id, e.target.value)}
            className="min-h-32"
          />
          <p className="mt-1 text-[11px] text-ink-500">
            {fallback
              ? "Demo: live transcript wasn’t available in this browser, so a sample transcript was filled in. The backend will transcribe the audio."
              : "You can edit the transcript before generating."}
          </p>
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
