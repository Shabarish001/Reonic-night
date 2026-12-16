"use client";

import { create } from "zustand";

/** Local, not-yet-sent capture draft (voice memo + notes) per survey. */
type Draft = { audio: Blob | null; audioUrl: string | null; durationSec: number | null; notes: string; transcript: string };
type CaptureState = {
  drafts: Record<string, Draft>;
  setAudio: (id: string, audio: Blob | null, durationSec: number | null, transcript?: string) => void;
  setNotes: (id: string, notes: string) => void;
  setTranscript: (id: string, transcript: string) => void;
  get: (id: string) => Draft;
};

const empty: Draft = { audio: null, audioUrl: null, durationSec: null, notes: "", transcript: "" };

export const useCapture = create<CaptureState>((set, get) => ({
  drafts: {},
  setAudio: (id, audio, durationSec, transcript = "") =>
    set((s) => {
      const prev = s.drafts[id] ?? empty;
      if (prev.audioUrl) URL.revokeObjectURL(prev.audioUrl);
      return {
        drafts: { ...s.drafts, [id]: { ...prev, audio, durationSec, transcript, audioUrl: audio ? URL.createObjectURL(audio) : null } },
      };
    }),
  setNotes: (id, notes) => set((s) => ({ drafts: { ...s.drafts, [id]: { ...(s.drafts[id] ?? empty), notes } } })),
  setTranscript: (id, transcript) =>
    set((s) => ({ drafts: { ...s.drafts, [id]: { ...(s.drafts[id] ?? empty), transcript } } })),
  get: (id) => get().drafts[id] ?? empty,
}));
