"use client";

import { Ban, Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import { ConfidenceBadge, StatusBadge } from "@/components/confidence";
import { EvidenceList } from "@/components/evidence";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import type { FieldPrimitive, Survey } from "@/contract/schemas";
import { useUpdateField } from "@/lib/queries";
import { FieldEditor } from "./field-editor";

/** Field detail as a bottom sheet. "Next unresolved" steps through flagged fields without closing. */
export function FieldSheet({
  survey,
  fieldKey,
  onClose,
  unresolved,
  onOpen,
}: {
  survey: Survey;
  fieldKey: string | null;
  onClose: () => void;
  /** Field keys that still need the installer, in screen order */
  unresolved: string[];
  onOpen: (key: string) => void;
}) {
  const field = survey.fields.find((f) => f.key === fieldKey);
  const def = survey.template.fields.find((d) => d.key === fieldKey);
  return (
    <Sheet open={!!field && !!def} onClose={onClose} title={def?.label ?? ""}>
      {field && def && (
        <Body
          key={field.key + field.status + String(field.value)}
          survey={survey}
          fieldKey={field.key}
          onClose={onClose}
          unresolved={unresolved}
          onOpen={onOpen}
        />
      )}
    </Sheet>
  );
}

function Body({
  survey,
  fieldKey,
  onClose,
  unresolved,
  onOpen,
}: {
  survey: Survey;
  fieldKey: string;
  onClose: () => void;
  unresolved: string[];
  onOpen: (key: string) => void;
}) {
  const field = survey.fields.find((f) => f.key === fieldKey)!;
  const def = survey.template.fields.find((d) => d.key === fieldKey)!;
  const [value, setValue] = useState<FieldPrimitive>(field.value);
  const update = useUpdateField(survey.id);
  const changed = value !== field.value;
  const flag = survey.flags.find((f) => f.fieldKey === fieldKey && !f.resolved);
  const locked = survey.status === "submitted";

  // next field that still needs the installer, after this one (wraps around)
  const others = unresolved.filter((k) => k !== fieldKey);
  const pos = unresolved.indexOf(fieldKey);
  const next = others.length ? (unresolved.slice(pos + 1).find((k) => k !== fieldKey) ?? others[0]) : null;
  const goNext = () => (next ? onOpen(next) : onClose());

  const save = (status: "confirmed" | "edited" | "not_available", v: FieldPrimitive = value) =>
    update.mutate({ key: fieldKey, body: { value: v, status } }, { onSuccess: goNext });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <ConfidenceBadge confidence={field.confidence} score={field.score} />
        <StatusBadge status={field.status} />
        <span className="text-xs text-ink-500">Model confidence {Math.round(field.score * 100)}%</span>
      </div>
      {flag && <p className="rounded-xl bg-medium-100 p-3 text-sm text-medium-600">{flag.message}</p>}

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-500">Value</h3>
        {locked ? <p className="text-lg font-semibold">{String(field.value ?? "—")}</p> : <FieldEditor def={def} value={value} onChange={setValue} />}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-500">Evidence</h3>
        <EvidenceList evidence={field.evidence} photos={survey.photos} />
      </section>

      {!locked && (
        <div className="sticky bottom-0 -mx-5 -mb-4 space-y-2 border-t border-ink-100 bg-white px-5 pb-4 pt-3">
          <div className="flex gap-2">
          <Button variant="outline" onClick={() => save("not_available", null)} disabled={update.isPending}>
            <Ban /> N/A
          </Button>
          {changed ? (
            <Button className="flex-1" onClick={() => save("edited")} disabled={update.isPending}>
              <Check /> Save change
            </Button>
          ) : (
            <Button className="flex-1" onClick={() => save("confirmed")} disabled={update.isPending || field.value === null}>
              <Check /> {field.status === "confirmed" ? "Confirmed" : "Confirm value"}
            </Button>
          )}
          </div>
          <div className="flex items-center justify-between text-xs text-ink-500">
            <span>{others.length ? `${others.length} more to check` : "Nothing else to check"}</span>
            {next && (
              <button onClick={goNext} className="flex items-center gap-0.5 font-semibold text-ink-900 hover:underline">
                Next unresolved <ChevronRight className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
