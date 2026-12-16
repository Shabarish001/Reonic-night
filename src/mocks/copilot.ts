/**
 * MOCK ONLY. Fake "AI" that turns the canned profile + the photos that were
 * actually uploaded into fields and flags. It mimics the real behaviour the
 * back end should have:
 *   - evidence only points at photos that exist
 *   - a section with no photo gets a "missing" flag and weaker fields
 *   - low-confidence values get a "confirm" flag
 *   - photo vs memo disagreements get a "conflict" flag
 */
import type { Confidence, Evidence, FieldValue, Flag, Survey } from "@/contract/schemas";
import { profileFor } from "./profiles";

export function confidenceOf(score: number): Confidence {
  if (score >= 0.8) return "high";
  if (score >= 0.55) return "medium";
  return "low";
}

const MISSING_MESSAGES: Record<string, string> = {
  roof: "Roof not photographed",
  electrical: "Main fuse not photographed",
  heating: "Heating type plate not photographed",
  spaces: "No photo of battery or heat pump space",
  household: "No household photo",
  wallbox: "Parking spot not photographed",
};

const MISSING_REASONS: Record<string, string> = {
  roof: "The planner needs roof type, orientation and area to lay out the solar panels.",
  electrical: "The main fuse rating decides inverter and battery size, and whether the cabinet needs an upgrade.",
  heating: "Heating type and age decide whether and how big a heat pump should be.",
  spaces: "The planner needs to know where a battery and the heat pump's outdoor unit can go.",
  household: "Occupants and yearly consumption size the whole system.",
  wallbox: "Parking spot and cable run decide where the wallbox goes.",
};

export function runCopilot(survey: Survey): Pick<Survey, "fields" | "flags"> {
  const profile = profileFor(survey.id);
  const photoBySection = new Map<string, string>();
  for (const p of survey.photos) if (p.section && !photoBySection.has(p.section)) photoBySection.set(p.section, p.id);
  const hasMemo = !!survey.memo;

  const fields: FieldValue[] = [];
  const flags: Flag[] = [];

  for (const def of survey.template.fields) {
    const r = profile.readings[def.key];
    const evidence: Evidence[] = [];
    let score = r?.score ?? 0;
    let value = r?.value ?? null;

    if (r?.photo) {
      const pid = photoBySection.get(r.photo.section);
      if (pid)
        evidence.push({
          kind: "photo",
          photoId: pid,
          box: r.photo.box,
          caption: r.photo.caption,
          ...(r.conflict ? { value: r.value } : {}),
        });
      else score *= 0.55;
    }
    if (r?.memo && hasMemo)
      evidence.push({ kind: "memo", quote: r.memo, ...(r.conflict ? { value: r.memoValue ?? r.value } : {}) });

    if (evidence.length === 0) {
      value = null;
      score = 0.1;
    }
    score = Math.round(score * 100) / 100;

    fields.push({ key: def.key, value, confidence: confidenceOf(score), score, evidence, status: "ai" });

    if (r?.conflict && evidence.length > 1) {
      flags.push({
        id: `conflict:${def.key}`,
        kind: "conflict",
        section: def.section,
        fieldKey: def.key,
        message: r.conflict,
        reason: "What was said and what was photographed disagree. Pick the one that is right, or type the correct value.",
        action: "confirm",
        resolved: false,
        resolution: null,
        resolutionNote: null,
      });
    } else if (value !== null && confidenceOf(score) === "low" && !(r?.photo && !photoBySection.has(r.photo.section))) {
      // (skipped when the low score is only because the section photo is missing: the "missing" flag covers it)
      flags.push({
        id: `low:${def.key}`,
        kind: "low_confidence",
        section: def.section,
        fieldKey: def.key,
        message: `Confirm ${def.label.toLowerCase()}: copilot is unsure`,
        reason: "The evidence is weak. A quick check now saves a callback later.",
        action: "confirm",
        resolved: false,
        resolution: null,
        resolutionNote: null,
      });
    }
  }

  for (const s of survey.template.sections) {
    if (s.key === "household") continue; // household comes from the memo
    if (!photoBySection.has(s.key)) {
      flags.unshift({
        id: `missing:${s.key}`,
        kind: "missing",
        section: s.key,
        fieldKey: null,
        message: MISSING_MESSAGES[s.key] ?? `${s.label} not photographed`,
        reason: MISSING_REASONS[s.key] ?? `The planner needs ${s.label.toLowerCase()} details.`,
        action: "add_photo",
        resolved: false,
        resolution: null,
        resolutionNote: null,
      });
    }
  }
  if (!hasMemo) {
    flags.unshift({
      id: "missing:memo",
      kind: "missing",
      section: "household",
      fieldKey: null,
      message: "No voice memo or notes: household facts are empty",
      reason: MISSING_REASONS.household,
      action: "add_note",
      resolved: false,
      resolution: null,
      resolutionNote: null,
    });
  }

  return { fields, flags };
}

/** Re-run after new evidence, keeping everything the installer already touched. */
export function rerunCopilot(survey: Survey): Pick<Survey, "fields" | "flags"> {
  const next = runCopilot(survey);
  const touched = new Map(survey.fields.filter((f) => f.status !== "ai").map((f) => [f.key, f]));
  const fields = next.fields.map((f) => touched.get(f.key) ?? f);

  const nextIds = new Set(next.flags.map((f) => f.id));
  const kept = survey.flags
    .filter((f) => f.resolved || !nextIds.has(f.id))
    .map((f) => (f.resolved ? f : { ...f, resolved: true, resolution: "added_evidence" as const }));
  const keptIds = new Set(kept.map((f) => f.id));
  const fresh = next.flags.filter(
    (f) => !keptIds.has(f.id) && !(f.fieldKey && touched.has(f.fieldKey)),
  );
  return { fields, flags: [...fresh, ...kept] };
}
