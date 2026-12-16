"use client";

import { Ban, Camera, Loader2, NotebookPen } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { api } from "@/contract/api";
import type { Survey } from "@/contract/schemas";
import { useResolveFlag } from "@/lib/queries";

/** Resolve a "missing" flag: add a photo or note (re-runs that section) or mark not available. */
export function FlagSheet({ survey, flagId, onClose }: { survey: Survey; flagId: string | null; onClose: () => void }) {
  const flag = survey.flags.find((f) => f.id === flagId);
  const section = survey.template.sections.find((s) => s.key === flag?.section);
  const resolve = useResolveFlag(survey.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const busy = uploading || resolve.isPending;

  async function onPhoto(file: File) {
    if (!flag) return;
    setUploading(true);
    try {
      const photo = await api.uploadPhoto(survey.id, file, null);
      await resolve.mutateAsync({ flagId: flag.id, body: { resolution: "added_evidence", photoId: photo.id } });
      onClose();
    } finally {
      setUploading(false);
    }
  }

  return (
    <Sheet open={!!flag} onClose={onClose} title={flag?.message ?? ""}>
      {flag && (
        <div className="space-y-4">
          <p className="text-sm text-ink-700">
            {flag.action === "add_note"
              ? "Add a short note so the copilot can fill in the household facts."
              : `Add a photo for ${section?.label ?? flag.section}. The copilot will re-read this section and update the fields.`}
          </p>
          {section?.photoHint && flag.action === "add_photo" && (
            <p className="rounded-xl bg-ink-50 p-3 text-xs text-ink-500">Tip: {section.photoHint}</p>
          )}

          {busy ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl bg-brand-50 py-8 text-sm font-medium text-brand-700">
              <Loader2 className="size-4 animate-spin" /> Re-running {section?.label ?? "section"}…
            </div>
          ) : flag.action === "add_note" ? (
            <div className="space-y-2">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Occupants, yearly kWh, EV…" />
              <Button
                className="w-full"
                disabled={!note.trim()}
                onClick={() =>
                  resolve.mutate({ flagId: flag.id, body: { resolution: "added_evidence", note: note.trim() } }, { onSuccess: onClose })
                }
              >
                <NotebookPen /> Add note and re-run
              </Button>
            </div>
          ) : (
            <>
              <Button size="lg" className="w-full" onClick={() => fileRef.current?.click()}>
                <Camera /> Add photo
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onPhoto(f);
                  e.target.value = "";
                }}
              />
            </>
          )}

          {!busy && (
            <Button
              variant="outline"
              className="w-full"
              onClick={() => resolve.mutate({ flagId: flag.id, body: { resolution: "not_available" } }, { onSuccess: onClose })}
            >
              <Ban /> Mark as not available
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}
