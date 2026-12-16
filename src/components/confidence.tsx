import { AlertTriangle, CheckCircle2, CircleDot, Pencil, Ban } from "lucide-react";
import type { Confidence, FieldStatus } from "@/contract/schemas";
import { Badge } from "./ui/badge";

const LABEL: Record<Confidence, string> = { high: "High", medium: "Medium", low: "Low" };

export function ConfidenceBadge({ confidence, score }: { confidence: Confidence; score?: number }) {
  const Icon = confidence === "high" ? CheckCircle2 : confidence === "medium" ? CircleDot : AlertTriangle;
  return (
    <Badge tone={confidence} title={score !== undefined ? `Evidence-based confidence: ${LABEL[confidence]} (not a calibrated probability)` : undefined}>
      <Icon />
      {LABEL[confidence]}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: FieldStatus }) {
  if (status === "confirmed")
    return (
      <Badge tone="dark">
        <CheckCircle2 /> Confirmed
      </Badge>
    );
  if (status === "edited")
    return (
      <Badge tone="dark">
        <Pencil /> Edited
      </Badge>
    );
  if (status === "not_available")
    return (
      <Badge>
        <Ban /> N/A
      </Badge>
    );
  return null;
}

