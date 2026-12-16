"use client";

import { Mic, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const TARGET_SEC = 30;

/** Voice memo via MediaRecorder. Calls onDone with the blob + duration. */
export function VoiceRecorder({
  audioUrl,
  durationSec,
  onDone,
  onClear,
}: {
  audioUrl: string | null;
  durationSec: number | null;
  onDone: (blob: Blob, durationSec: number) => void;
  onClear: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    rec.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.max(1, Math.round((Date.now() - started.current) / 1000));
        onDone(new Blob(chunks, { type: mr.mimeType || "audio/webm" }), secs);
      };
      rec.current = mr;
      started.current = Date.now();
      mr.start();
      setRecording(true);
      setElapsed(0);
      timer.current = setInterval(() => {
        const s = Math.round((Date.now() - started.current) / 1000);
        setElapsed(s);
        if (s >= 60) stop();
      }, 250);
    } catch {
      setError("Microphone not available. Type your notes below instead.");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    if (rec.current?.state === "recording") rec.current.stop();
    setRecording(false);
  }

  if (audioUrl && !recording) {
    return (
      <div className="flex items-center gap-2">
        <audio src={audioUrl} controls className="h-10 min-w-0 flex-1" />
        <span className="text-xs tabular-nums text-ink-500">{durationSec}s</span>
        <Button variant="ghost" size="icon" onClick={onClear} aria-label="Delete memo">
          <Trash2 />
        </Button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={recording ? stop : start}
          className={cn(
            "flex size-14 shrink-0 items-center justify-center rounded-full text-white transition-colors",
            recording ? "bg-low-600" : "bg-brand-600 hover:bg-brand-700",
          )}
          aria-label={recording ? "Stop recording" : "Start recording"}
        >
          {recording ? <Square className="size-5 fill-current" /> : <Mic className="size-6" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{recording ? "Recording…" : "Record a 30-second memo"}</p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100">
            <div
              className={cn("h-full rounded-full", recording ? "bg-low-600" : "bg-ink-200")}
              style={{ width: `${Math.min(100, (elapsed / TARGET_SEC) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs tabular-nums text-ink-500">
            {elapsed}s / {TARGET_SEC}s · say what the photos can’t show
          </p>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-low-600">{error}</p>}
    </div>
  );
}
