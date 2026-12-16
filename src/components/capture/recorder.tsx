"use client";

import { Mic, RotateCcw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export const MAX_SEC = 30;

/* Minimal typing for the Web Speech API (Chrome/Safari prefix it). */
type SpeechRec = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
function makeRecognizer(): SpeechRec | null {
  if (typeof window === "undefined") return null;
  const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

/**
 * Voice memo: MediaRecorder for the audio, Web Speech API for a live transcript
 * (where the browser has it). Stops by itself at 30 s.
 */
export function VoiceRecorder({
  audioUrl,
  durationSec,
  transcript,
  onDone,
  onClear,
  onStart,
  onLiveText,
}: {
  audioUrl: string | null;
  durationSec: number | null;
  transcript: string;
  /** Called when recording starts */
  onStart?: () => void;
  /** Streams the live transcript (final + interim) while recording. When set, the built-in transcript box is hidden. */
  onLiveText?: (text: string) => void;
  onDone: (blob: Blob, durationSec: number, transcript: string, liveFailed: string | null) => void;
  onClear: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noSpeech, setNoSpeech] = useState<string | null>(null);
  const recordingRef = useRef(false);
  const speechErr = useRef<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const speech = useRef<SpeechRec | null>(null);
  const finalText = useRef("");
  const started = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      rec.current?.stream.getTracks().forEach((t) => t.stop());
      speech.current?.stop();
    },
    [],
  );

  function startSpeech() {
    const sr = makeRecognizer();
    speechErr.current = sr ? null : "unsupported";
    setNoSpeech(speechErr.current);
    if (!sr) return;
    sr.continuous = true;
    sr.interimResults = true;
    sr.lang = "en-US";
    sr.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText.current += r[0].transcript + " ";
        else interim += r[0].transcript;
      }
      const text = (finalText.current + interim).trim();
      setLive(text);
      onLiveText?.(text);
    };
    sr.onerror = (e) => {
      // "no-speech" and "aborted" are normal pauses; anything else means live transcript is off
      if (e.error === "no-speech" || e.error === "aborted") return;
      speechErr.current = e.error ?? "error";
      setNoSpeech(speechErr.current);
    };
    sr.onend = () => {
      // Chrome ends continuous recognition after a pause; keep it going while recording
      if (recordingRef.current && !speechErr.current) {
        try {
          sr.start();
        } catch {
          /* already started */
        }
      }
    };
    try {
      sr.start();
    } catch {
      speechErr.current = "start-failed";
      setNoSpeech(speechErr.current);
    }
    speech.current = sr;
  }

  async function start() {
    setError(null);
    finalText.current = "";
    setLive("");
    recordingRef.current = true;
    // Start speech recognition first, while still inside the tap (iOS Safari needs the user gesture).
    startSpeech();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      mr.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.max(1, Math.min(MAX_SEC, Math.round((Date.now() - started.current) / 1000)));
        const text = finalText.current.trim();
        onDone(new Blob(chunks, { type: mr.mimeType || "audio/webm" }), secs, text, text ? null : (speechErr.current ?? "no-text"));
      };

      rec.current = mr;
      onStart?.();
      started.current = Date.now();
      mr.start();
      setRecording(true);
      setElapsed(0);
      timer.current = setInterval(() => {
        const s = Math.floor((Date.now() - started.current) / 1000);
        setElapsed(s);
        if (s >= MAX_SEC) stop();
      }, 200);
    } catch {
      recordingRef.current = false;
      speech.current?.stop();
      setError("Microphone not available. Type your notes below instead.");
    }
  }

  function stop() {
    recordingRef.current = false;
    if (timer.current) clearInterval(timer.current);
    speech.current?.stop();
    if (rec.current?.state === "recording") rec.current.stop();
    setRecording(false);
  }

  const shownTranscript = recording ? live : transcript;

  return (
    <div className="space-y-3">
      {audioUrl && !recording ? (
        <div className="flex items-center gap-2">
          <audio src={audioUrl} controls className="h-10 min-w-0 flex-1" />
          <span className="text-xs tabular-nums text-ink-500">{durationSec}s</span>
          <button
            type="button"
            onClick={() => {
              onClear();
              start();
            }}
            className="flex items-center gap-1 rounded-full bg-ink-100 px-3 py-2 text-xs font-semibold hover:bg-ink-200"
          >
            <RotateCcw className="size-3.5" /> Re-record
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={recording ? stop : start}
            className={cn(
              "flex size-16 shrink-0 items-center justify-center rounded-full text-white transition-colors",
              recording ? "bg-low-600" : "bg-brand-600 hover:bg-brand-700",
            )}
            aria-label={recording ? "Stop recording" : "Start recording"}
          >
            {recording ? <Square className="size-5 fill-current" /> : <Mic className="size-7" />}
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{recording ? "Recording… tap to stop" : "Tap to record (max 30 s)"}</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100">
              <div className={cn("h-full rounded-full", recording ? "bg-low-600" : "bg-ink-200")} style={{ width: `${(elapsed / MAX_SEC) * 100}%` }} />
            </div>
            <p className="mt-1 text-xs tabular-nums text-ink-500">
              {elapsed}s / {MAX_SEC}s
            </p>
          </div>
        </div>
      )}

      {onLiveText && recording && !noSpeech && (
        <p className="flex items-center gap-1.5 text-xs text-ink-500">
          <span className="size-1.5 rounded-full bg-low-600 svc-pulse" />
          {live ? "Transcribing into the notes below…" : "Listening… start speaking"}
        </p>
      )}
      {onLiveText && recording && noSpeech && (
        <p className="rounded-lg bg-medium-100 px-3 py-2 text-xs leading-4 text-medium-600">
          Live transcript isn’t available in this browser{noSpeech === "unsupported" ? "" : ` (${noSpeech})`}. Audio is still recording.
          For live text, open this page in Chrome or Safari.
        </p>
      )}
      {!onLiveText && (recording || transcript) && (
        <div className="rounded-xl bg-ink-50 p-3">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{recording ? "Live transcript" : "Transcript"}</p>
          <p className={cn("text-sm leading-5", shownTranscript ? "text-ink-900" : "text-ink-300")}>
            {shownTranscript || (noSpeech ? "Live transcript isn’t supported in this browser. The copilot will transcribe after upload." : "Listening…")}
          </p>
        </div>
      )}
      {error && <p className="text-xs text-low-600">{error}</p>}
    </div>
  );
}
