"use client";

import { Check, ChevronDown, ImagePlus, Loader2, Plus, X } from "lucide-react";
import { useRef } from "react";
import type { Photo, SectionDefinition } from "@/contract/schemas";
import { cn } from "@/lib/utils";

/**
 * Photo step, modelled on the AllTrails / Yelp photo steps:
 * one big "+" pill, the first photo large, the rest in a 2-column grid,
 * each with a section tag (changeable) and a round remove button.
 */
export function PhotoPicker({
  sections,
  photos,
  uploading,
  onAdd,
  onRemove,
  onRetag,
}: {
  sections: SectionDefinition[];
  photos: Photo[];
  uploading: number;
  onAdd: (files: File[]) => void;
  onRemove: (photoId: string) => void;
  onRetag: (photoId: string, section: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = () => input.current?.click();

  return (
    <div>
      <MissingHint sections={sections} photos={photos} />

      {photos.length === 0 && uploading === 0 ? (
        <button
          type="button"
          onClick={pick}
          className="flex w-full items-center gap-4 rounded-2xl border border-ink-200 bg-white p-4 text-left hover:border-ink-500"
        >
          <span className="flex size-24 shrink-0 items-center justify-center rounded-xl bg-ink-50">
            <ImagePlus className="size-7 text-ink-700" />
          </span>
          <span>
            <span className="block text-sm font-semibold">Add photo</span>
            <span className="mt-0.5 block text-xs text-ink-500">Take a picture or choose from your library</span>
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={pick}
          aria-label="Add photos"
          className="flex h-14 w-full items-center justify-center rounded-full border-2 border-ink-950 bg-white text-ink-950 hover:bg-ink-100"
        >
          <Plus className="size-6" strokeWidth={1.75} />
        </button>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {photos.map((p, i) => (
          <figure
            key={p.id}
            className={cn("relative overflow-hidden rounded-2xl bg-ink-100", i === 0 ? "col-span-2 aspect-[3/2]" : "aspect-square")}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={p.section ?? "Site photo"} className="absolute inset-0 size-full object-cover" />
            <label className="absolute left-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-ink-900 shadow-sm">
              <select
                value={p.section ?? ""}
                onChange={(e) => onRetag(p.id, e.target.value || null)}
                className="appearance-none bg-transparent pr-3.5 outline-none"
                aria-label="Section"
              >
                <option value="">Untagged</option>
                {sections.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.photoLabel ?? s.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none -ml-3.5 size-3" />
            </label>
            <button
              type="button"
              onClick={() => onRemove(p.id)}
              aria-label="Remove photo"
              className="absolute right-2.5 top-2.5 flex size-9 items-center justify-center rounded-full bg-white/80 text-ink-950 backdrop-blur hover:bg-white"
            >
              <X className="size-4" />
            </button>
          </figure>
        ))}
        {Array.from({ length: uploading }).map((_, i) => (
          <div
            key={`u${i}`}
            className={cn(
              "flex items-center justify-center rounded-2xl bg-ink-100 text-ink-500",
              photos.length === 0 && i === 0 ? "col-span-2 aspect-[3/2]" : "aspect-square",
            )}
          >
            <Loader2 className="size-5 animate-spin" />
          </div>
        ))}
      </div>

      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onAdd(files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Segmented step indicator (AllTrails style). */
export function StepBar({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex gap-1.5">
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} className={cn("h-1 flex-1 rounded-full", i <= step ? "bg-ink-950" : "bg-ink-200")} />
      ))}
    </div>
  );
}

/** "Still missing: …" hint. The last section (Other) is optional. */
function MissingHint({ sections, photos }: { sections: SectionDefinition[]; photos: Photo[] }) {
  const required = sections.filter((s) => s.key !== "household");
  const missing = required.filter((s) => !photos.some((p) => p.section === s.key));
  return (
    <div className="mb-4 rounded-xl bg-white px-3.5 py-3 text-sm ring-1 ring-ink-200">
      {missing.length === 0 ? (
        <p className="flex items-center gap-1.5 font-medium text-high-600">
          <Check className="size-4" /> All key photos added
        </p>
      ) : (
        <p>
          <span className="text-ink-500">Still missing: </span>
          <span className="font-semibold">{missing.map((s) => s.photoLabel ?? s.label).join(", ")}</span>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {required.map((s) => {
          const done = photos.some((p) => p.section === s.key);
          return (
            <span
              key={s.key}
              title={s.photoHint}
              className={cn(
                "flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                done ? "bg-ink-950 text-white" : "bg-ink-100 text-ink-500",
              )}
            >
              {done && <Check className="size-3" />}
              {s.photoLabel ?? s.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
