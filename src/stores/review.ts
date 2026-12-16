"use client";

import { create } from "zustand";

/** Which field / flag sheet is open on the review screen. */
type ReviewState = {
  openField: string | null;
  openFlag: string | null;
  showField: (key: string | null) => void;
  showFlag: (id: string | null) => void;
};

export const useReview = create<ReviewState>((set) => ({
  openField: null,
  openFlag: null,
  showField: (openField) => set({ openField, openFlag: null }),
  showFlag: (openFlag) => set({ openFlag, openField: null }),
}));

/** One-shot toast shown on the next screen (e.g. "Draft saved" on the home list). */
type FlashState = { flash: string | null; setFlash: (m: string | null) => void };
export const useFlash = create<FlashState>((set) => ({ flash: null, setFlash: (flash) => set({ flash }) }));
