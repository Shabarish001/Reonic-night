"use client";

import { Mic, Target } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ConfidenceBadge, StatusBadge } from "@/components/confidence";
import { DeskShell } from "@/components/desk-shell";
import { EvidenceIcons, PhotoWithBox } from "@/components/evidence";
import { ErrorBlock, LoadingBlock } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Survey } from "@/contract/schemas";
import { useSurvey } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { cn, formatValue } from "@/lib/utils";

/** Highlights the quoted part of the transcript. */
function Transcript({ text, quotes }: { text: string; quotes: string[] }) {
  const q = quotes.find((x) => text.toLowerCase().includes(x.toLowerCase()));
  if (!q) return <p className="text-sm leading-6 text-ink-700">{text}</p>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return (
    <p className="text-sm leading-6 text-ink-700">
      {text.slice(0, i)}
      <mark className="rounded bg-brand-100 px-0.5 text-brand-700">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </p>
  );
}

export default function PlannerPage() {
  const { id } = useParams<{ id: string }>();
  const { data: survey, isLoading, error } = useSurvey(id);
  const [selected, setSelected] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);

  if (isLoading) return <DeskShell><LoadingBlock /></DeskShell>;
  if (error || !survey) return <DeskShell><ErrorBlock error={error} /></DeskShell>;
  return <Planner survey={survey} selected={selected} setSelected={setSelected} photoId={photoId} setPhotoId={setPhotoId} />;
}

function Planner({
  survey,
  selected,
  setSelected,
  photoId,
  setPhotoId,
}: {
  survey: Survey;
  selected: string | null;
  setSelected: (k: string) => void;
  photoId: string | null;
  setPhotoId: (id: string | null) => void;
}) {
  const field = survey.fields.find((f) => f.key === selected);
  const photoEv = field?.evidence.find((e) => e.kind === "photo");
  const memoQuotes = field?.evidence.flatMap((e) => (e.kind === "memo" ? [e.quote] : [])) ?? [];
  const activePhoto =
    survey.photos.find((p) => p.id === (photoEv?.kind === "photo" ? photoEv.photoId : photoId)) ?? survey.photos[0];
  const box = photoEv?.kind === "photo" && photoEv.photoId === activePhoto?.id ? photoEv.box : undefined;
  const get = (k: string) => {
    const f = survey.fields.find((x) => x.key === k);
    const d = survey.template.fields.find((x) => x.key === k);
    return f && d ? formatValue(f.value, d) : "—";
  };
  const keyFacts = useMemo(
    () => [
      ["Roof", `${get("usable_roof_area_m2")} · ${get("roof_orientation")} · ${get("roof_tilt_deg")}`],
      ["Main fuse", `${get("main_fuse_a")} · ${get("grid_connection")}`],
      ["Heating", `${get("heating_type")} · ${get("heating_age_years")}`],
      ["Consumption", get("annual_consumption_kwh")],
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [survey],
  );

  return (
    <DeskShell
      crumbs={survey.address}
      right={
        <Link href={paths.accuracy(survey.id)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Target /> Accuracy
        </Link>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold">{survey.address}</h1>
            {survey.status === "submitted" ? <Badge tone="high">Plan-ready</Badge> : <Badge>In review</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-500">
            {survey.customerName} · {survey.template.name} · {survey.photos.length} photos
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {keyFacts.map(([k, v]) => (
            <div key={k} className="rounded-xl border border-ink-200 bg-white px-3 py-2">
              <p className="text-[11px] text-ink-500">{k}</p>
              <p className="text-sm font-semibold">{v}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* Left: source material */}
        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card className="p-3">
            {activePhoto && <PhotoWithBox photo={activePhoto} box={box} />}
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {survey.photos.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setPhotoId(p.id)}
                  className={cn("shrink-0 overflow-hidden rounded-lg border-2", p.id === activePhoto?.id ? "border-brand-500" : "border-transparent")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.section ?? ""} className="h-14 w-20 object-cover" />
                </button>
              ))}
            </div>
            {photoEv?.kind === "photo" && photoEv.caption && (
              <p className="mt-2 text-xs text-ink-700">
                <span className="font-semibold">{survey.template.fields.find((d) => d.key === selected)?.label}:</span> {photoEv.caption}
              </p>
            )}
          </Card>
          {survey.memo?.transcript && (
            <Card className="p-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">
                <Mic className="size-3.5" /> Voice memo transcript {survey.memo.durationSec ? `· ${survey.memo.durationSec}s` : ""}
              </p>
              <Transcript text={survey.memo.transcript} quotes={memoQuotes} />
              {survey.memo.notes && <p className="mt-3 border-t border-ink-100 pt-3 text-sm text-ink-700">{survey.memo.notes}</p>}
            </Card>
          )}
        </div>

        {/* Right: structured record */}
        <div className="space-y-4">
          {survey.template.sections.map((s) => (
            <Card key={s.key} className="overflow-hidden">
              <h2 className="border-b border-ink-100 bg-ink-50 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-ink-500">{s.label}</h2>
              <div className="divide-y divide-ink-100">
                {survey.template.fields
                  .filter((d) => d.section === s.key)
                  .map((d) => {
                    const f = survey.fields.find((x) => x.key === d.key);
                    if (!f) return null;
                    return (
                      <button
                        key={d.key}
                        onClick={() => setSelected(d.key)}
                        className={cn(
                          "grid w-full grid-cols-[1fr_1.2fr_auto] items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-ink-50",
                          selected === d.key && "bg-brand-50 shadow-[inset_3px_0_0_var(--color-brand-500)]",
                        )}
                      >
                        <span className="text-ink-500">{d.label}</span>
                        <span className="font-semibold">{f.status === "not_available" ? "Not available" : formatValue(f.value, d)}</span>
                        <span className="flex items-center gap-2">
                          <EvidenceIcons evidence={f.evidence} />
                          {f.status === "ai" ? <ConfidenceBadge confidence={f.confidence} /> : <StatusBadge status={f.status} />}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </DeskShell>
  );
}
