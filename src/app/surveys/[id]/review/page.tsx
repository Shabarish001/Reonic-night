"use client";

import { AlertTriangle, Camera, ChevronRight, CircleHelp, GitCompareArrows, NotebookPen, Send } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ConfidenceBadge, StatusBadge } from "@/components/confidence";
import { EvidenceIcons } from "@/components/evidence";
import { FieldSheet } from "@/components/review/field-sheet";
import { FlagSheet } from "@/components/review/flag-sheet";
import { ErrorBlock, LoadingBlock, MobileShell, SectionTitle } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Flag, Survey } from "@/contract/schemas";
import { useSubmit, useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn, formatValue } from "@/lib/utils";
import { openItems } from "@/lib/open-items";
import { useFlash, useReview } from "@/stores/review";

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: survey, isLoading, error } = useSurvey(id);
  const submit = useSubmit(id);
  const { openField, openFlag, showField, showFlag } = useReview();
  const setFlash = useFlash((s) => s.setFlash);

  // Coming back to an in-progress draft: return to the field last opened
  useEffect(() => {
    if (!survey) return;
    const last = sessionStorage.getItem(`svc-last-field-${id}`);
    if (last) document.getElementById(`field-${last}`)?.scrollIntoView({ block: "center" });
  }, [id, survey?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (openField) sessionStorage.setItem(`svc-last-field-${id}`, openField);
  }, [id, openField]);

  if (isLoading) return <MobileShell title="Review"><LoadingBlock /></MobileShell>;
  if (error || !survey) return <MobileShell title="Review"><ErrorBlock error={error} /></MobileShell>;

  /** Tap a flag: jump to the field it is about, or open the resolve sheet. */
  const goToFlag = (f: Flag) => {
    if (!f.fieldKey) return showFlag(f.id);
    const key = f.fieldKey;
    document.getElementById(`field-${key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => showField(key), 350);
  };
  const doSubmit = () => submit.mutate(undefined, { onSuccess: () => router.push(paths.done(id)) });

  const open = survey.flags
    .filter((f) => !f.resolved)
    .sort((a, b) => Number(b.kind === "conflict") - Number(a.kind === "conflict"));
  const needsYou = survey.fields.filter((f) => f.confidence === "low" && f.status === "ai").length;
  const filled = survey.fields.filter((f) => f.value !== null).length;
  const items = openItems(survey);
  const unresolved = items.fields;

  /** Jump to the first thing left to resolve. */
  const goToFirstOpen = () => {
    if (items.fields[0]) {
      document.getElementById(`field-${items.fields[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => showField(items.fields[0]), 350);
    } else if (items.looseFlags[0]) showFlag(items.looseFlags[0]);
  };
  const saveDraft = () => {
    // Every edit is already saved as it happens (PATCH field / resolve flag); this just leaves the draft.
    setFlash("Draft saved");
    router.push(paths.visits);
  };

  return (
    <MobileShell
      title={survey.address}
      subtitle={`${survey.customerName} · Draft survey`}
      back={paths.visits}
      footer={
        <div className="space-y-2">
          {items.count > 0 && (
            <button onClick={goToFirstOpen} className="w-full text-center text-sm font-semibold text-medium-600 hover:underline">
              {items.count} {items.count === 1 ? "item" : "items"} left to resolve
            </button>
          )}
          <div className="grid grid-cols-[1fr_1.4fr] gap-2">
            <Button size="lg" variant="outline" className="rounded-full" onClick={saveDraft}>
              Save draft
            </Button>
            <Button size="lg" variant="brand" className="rounded-full" disabled={items.count > 0 || submit.isPending} onClick={doSubmit}>
              <Send /> {submit.isPending ? "Submitting…" : "Submit"}
            </Button>
          </div>
        </div>
      }
    >
      {/* Photo strip */}
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {survey.photos.map((p) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={p.id} src={p.url} alt={p.section ?? ""} className="h-20 w-28 shrink-0 rounded-xl object-cover" />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Stat label="Fields filled" value={`${filled}/${survey.fields.length}`} />
        <Stat label="Open flags" value={open.length} tone={open.length ? "low" : "high"} />
        <Stat label="Low confidence" value={needsYou} tone={needsYou ? "medium" : "high"} />
      </div>

      {open.length > 0 && (
        <>
          <SectionTitle>Needs your attention</SectionTitle>
          <Card className="divide-y divide-ink-100 overflow-hidden border-low-600/30">
            {open.map((f) => (
              <FlagRow key={f.id} flag={f} survey={survey} onClick={() => goToFlag(f)} />
            ))}
          </Card>
        </>
      )}

      {survey.template.sections.map((s) => {
        const defs = survey.template.fields.filter((d) => d.section === s.key);
        return (
          <div key={s.key}>
            <SectionTitle>{s.label}</SectionTitle>
            <Card className="divide-y divide-ink-100 overflow-hidden">
              {defs.map((d) => {
                const f = survey.fields.find((x) => x.key === d.key);
                if (!f) return null;
                const conflict = items.conflicts.has(d.key);
                const attention = !conflict && f.status === "ai" && (f.confidence === "low" || f.value === null);
                return (
                  <button
                    key={d.key}
                    id={`field-${d.key}`}
                    onClick={() => showField(d.key)}
                    className={cn(
                      "flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-ink-50",
                      attention && "bg-medium-100/40 shadow-[inset_3px_0_0_var(--color-medium-600)]",
                      conflict && "bg-low-100/50 shadow-[inset_3px_0_0_var(--color-low-600)]",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-ink-500">{d.label}</p>
                      <p className={cn("truncate text-[15px] font-semibold", f.value === null && "text-ink-300")}>
                        {f.status === "not_available" ? "Not available" : formatValue(f.value, d)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex gap-1">
                        {conflict ? (
                          <span className="flex items-center gap-1 rounded-full bg-low-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                            <GitCompareArrows className="size-3" /> Conflict
                          </span>
                        ) : (
                          <>
                            <StatusBadge status={f.status} />
                            {f.status === "ai" && <ConfidenceBadge confidence={f.confidence} score={f.score} />}
                          </>
                        )}
                      </div>
                      <EvidenceIcons evidence={f.evidence} />
                    </div>
                    <ChevronRight className="size-4 text-ink-300" />
                  </button>
                );
              })}
            </Card>
          </div>
        );
      })}

      <FieldSheet
        survey={survey}
        fieldKey={openField}
        onClose={() => showField(null)}
        unresolved={unresolved}
        onOpen={(key) => {
          document.getElementById(`field-${key}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          showField(key);
        }}
      />
      <FlagSheet survey={survey} flagId={openFlag} onClose={() => showFlag(null)} />
    </MobileShell>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: "low" | "medium" | "high" }) {
  return (
    <Card className="p-3">
      <p
        className={cn(
          "text-xl font-semibold tabular-nums",
          tone === "low" && "text-low-600",
          tone === "medium" && "text-medium-600",
          tone === "high" && "text-high-600",
        )}
      >
        {value}
      </p>
      <p className="text-[11px] text-ink-500">{label}</p>
    </Card>
  );
}

function FlagRow({ flag, survey, onClick }: { flag: Flag; survey: Survey; onClick: () => void }) {
  const Icon = flag.kind === "conflict" ? GitCompareArrows : flag.kind === "low_confidence" ? CircleHelp : AlertTriangle;
  const section = survey.template.sections.find((s) => s.key === flag.section)?.label;
  const cta = flag.action === "add_photo" ? "Add photo" : flag.action === "add_note" ? "Add note" : "Review";
  const CtaIcon = flag.action === "add_photo" ? Camera : flag.action === "add_note" ? NotebookPen : ChevronRight;
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-ink-50">
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full",
          flag.kind === "missing" ? "bg-low-100 text-low-600" : "bg-medium-100 text-medium-600",
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{flag.message}</p>
        <p className="text-xs text-ink-500">{section}</p>
      </div>
      <span className="flex items-center gap-1 rounded-full bg-ink-950 px-2.5 py-1 text-xs font-semibold text-white">
        <CtaIcon className="size-3" /> {cta}
      </span>
    </button>
  );
}
