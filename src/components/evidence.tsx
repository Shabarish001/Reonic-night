"use client";

import { Mic, Image as ImageIcon } from "lucide-react";
import type { Evidence, Photo } from "@/contract/schemas";
import { cn } from "@/lib/utils";

/** Photo with an optional highlighted crop box (normalised 0–1 coords). */
export function PhotoWithBox({
  photo,
  box,
  className,
  dim = true,
}: {
  photo: Photo;
  box?: { x: number; y: number; w: number; h: number };
  className?: string;
  dim?: boolean;
}) {
  return (
    <div className={cn("relative overflow-hidden rounded-xl bg-ink-100", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.url} alt={photo.section ?? "Site photo"} className="block h-auto w-full" />
      {box && (
        <div
          className={cn("absolute rounded-md border-2 border-brand-500", dim && "shadow-[0_0_0_9999px_rgba(15,13,13,0.45)]")}
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
        />
      )}
    </div>
  );
}

export function EvidenceList({ evidence, photos }: { evidence: Evidence[]; photos: Photo[] }) {
  if (evidence.length === 0)
    return <p className="rounded-xl bg-ink-50 p-3 text-sm text-ink-500">No evidence. The copilot could not find this in the photos or memo.</p>;
  return (
    <div className="space-y-3">
      {evidence.map((e, i) => {
        if (e.kind === "photo") {
          const p = photos.find((x) => x.id === e.photoId);
          if (!p) return null;
          return (
            <figure key={i} className="space-y-1.5">
              <PhotoWithBox photo={p} box={e.box} />
              <figcaption className="flex items-center gap-1.5 text-xs text-ink-700">
                <ImageIcon className="size-3.5 text-ink-500" />
                {e.caption ?? "Photo"}
              </figcaption>
            </figure>
          );
        }
        return (
          <blockquote key={i} className="flex gap-2 rounded-xl bg-ink-50 p-3 text-sm">
            <Mic className="mt-0.5 size-4 shrink-0 text-brand-600" />
            <span className="italic text-ink-700">“{e.quote}”</span>
          </blockquote>
        );
      })}
    </div>
  );
}

export function EvidenceIcons({ evidence }: { evidence: Evidence[] }) {
  const photos = evidence.filter((e) => e.kind === "photo").length;
  const memos = evidence.filter((e) => e.kind === "memo").length;
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
      {photos > 0 && (
        <span className="flex items-center gap-0.5">
          <ImageIcon className="size-3" />
          {photos}
        </span>
      )}
      {memos > 0 && (
        <span className="flex items-center gap-0.5">
          <Mic className="size-3" />
          {memos}
        </span>
      )}
      {photos + memos === 0 && <span>No evidence</span>}
    </span>
  );
}
