/**
 * API CONTRACT — single source of truth shared by front end and back end.
 *
 * Every request/response body the UI sends or reads is defined here with Zod.
 * `npm run openapi` turns these schemas into docs/openapi.json for the back end.
 * If you change a schema, re-run that script and commit the JSON.
 */
import { z } from "zod";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";

extendZodWithOpenApi(z);

/* ------------------------------------------------------------------ */
/* Template: sections and fields are config, not code (wildcard-ready) */
/* ------------------------------------------------------------------ */

export const FieldType = z.enum(["text", "number", "enum", "boolean"]);

export const FieldDefinition = z
  .object({
    key: z.string().openapi({ example: "roof_tilt_deg" }),
    section: z.string().openapi({ example: "roof" }),
    label: z.string().openapi({ example: "Roof tilt" }),
    type: FieldType,
    unit: z.string().optional().openapi({ example: "°" }),
    options: z.array(z.string()).optional().openapi({ description: "Allowed values when type = enum" }),
    required: z.boolean().default(true),
    hint: z.string().optional().openapi({ description: "What the installer should capture to answer this" }),
  })
  .openapi("FieldDefinition");

export const SectionDefinition = z
  .object({
    key: z.string().openapi({ example: "roof" }),
    label: z.string().openapi({ example: "Roof" }),
    photoHint: z.string().optional().openapi({ example: "Whole roof face from the street" }),
    photoLabel: z.string().optional().openapi({ description: "Tag shown on photos, e.g. 'Meter cabinet' for the electrical section" }),
  })
  .openapi("SectionDefinition");

export const SurveyTemplate = z
  .object({
    id: z.string().openapi({ example: "core-v1" }),
    name: z.string(),
    sections: z.array(SectionDefinition),
    fields: z.array(FieldDefinition),
  })
  .openapi("SurveyTemplate");

/* ------------------------------------------------------------------ */
/* Inputs: photos and memo                                             */
/* ------------------------------------------------------------------ */

export const Photo = z
  .object({
    id: z.string(),
    url: z.string().openapi({ description: "URL the browser can load (signed URL is fine)" }),
    section: z.string().nullable().openapi({ description: "Section the installer tagged, or null" }),
    createdAt: z.string().datetime(),
  })
  .openapi("Photo");

export const Memo = z
  .object({
    id: z.string(),
    audioUrl: z.string().nullable(),
    durationSec: z.number().nullable(),
    notes: z.string().nullable().openapi({ description: "Typed notes, if any" }),
    transcript: z.string().nullable().openapi({ description: "Filled in by the back end after transcription" }),
  })
  .openapi("Memo");

export const Transcription = z
  .object({
    transcript: z.string().openapi({ description: "Speech-to-text of the uploaded recording" }),
    language: z.string().nullable().openapi({ description: "Detected language, e.g. en or de" }),
  })
  .openapi("Transcription");

/* ------------------------------------------------------------------ */
/* Output: value + evidence + confidence for every field               */
/* ------------------------------------------------------------------ */

export const Box = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0).max(1),
    h: z.number().min(0).max(1),
  })
  .openapi("Box", { description: "Normalised crop box (0–1) inside the photo" });

export const Evidence = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("photo"),
      photoId: z.string(),
      box: Box.optional(),
      caption: z.string().optional().openapi({ example: "Inverter label reads 10 kW" }),
      value: z.union([z.string(), z.number(), z.boolean()]).nullable().optional().openapi({
        description: "What this source alone says. Set it when sources disagree (conflict), so the installer can pick one",
      }),
    }),
    z.object({
      kind: z.literal("memo"),
      quote: z.string().openapi({ example: "the main fuse is 63 amps" }),
      startSec: z.number().optional(),
      value: z.union([z.string(), z.number(), z.boolean()]).nullable().optional().openapi({
        description: "What this source alone says. Set it when sources disagree (conflict)",
      }),
    }),
  ])
  .openapi("Evidence");

export const Confidence = z.enum(["high", "medium", "low"]).openapi("Confidence");

export const FieldStatus = z
  .enum(["ai", "confirmed", "edited", "not_available"])
  .openapi("FieldStatus", {
    description: "ai = untouched copilot output; confirmed/edited/not_available = installer action",
  });

export const FieldValue = z
  .object({
    key: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    confidence: Confidence,
    score: z.number().min(0).max(1).openapi({ description: "Raw model confidence 0–1" }),
    evidence: z.array(Evidence),
    status: FieldStatus,
  })
  .openapi("FieldValue");

export const FlagKind = z.enum(["missing", "conflict", "low_confidence"]).openapi("FlagKind");

export const Flag = z
  .object({
    id: z.string(),
    kind: FlagKind,
    section: z.string(),
    fieldKey: z.string().nullable(),
    message: z.string().openapi({ example: "Main fuse not photographed" }),
    reason: z.string().openapi({ example: "The planner needs the fuse rating to size the inverter and battery" }),
    action: z.enum(["add_photo", "add_note", "confirm"]),
    resolved: z.boolean(),
    resolution: z.enum(["added_evidence", "not_available", "confirmed"]).nullable(),
    resolutionNote: z.string().nullable().openapi({ description: "Why it is not available, if marked so" }),
  })
  .openapi("Flag");

export const SurveyStatus = z
  .enum(["capturing", "processing", "review", "submitted"])
  .openapi("SurveyStatus");

export const Survey = z
  .object({
    id: z.string(),
    address: z.string(),
    customerName: z.string(),
    status: SurveyStatus,
    createdAt: z.string().datetime(),
    scheduledAt: z.string().datetime().nullable().openapi({ description: "Planned visit time, if booked (optional)" }),
    submittedAt: z.string().datetime().nullable(),
    template: SurveyTemplate.openapi({ description: "Embedded so each home can carry its own fields" }),
    photos: z.array(Photo),
    memo: Memo.nullable(),
    fields: z.array(FieldValue).openapi({ description: "Empty until processing is done" }),
    flags: z.array(Flag),
  })
  .openapi("Survey");

export const SurveySummary = Survey.pick({
  id: true,
  address: true,
  customerName: true,
  status: true,
  createdAt: true,
  scheduledAt: true,
})
  .extend({
    photoCount: z.number(),
    openFlags: z.number(),
    openItems: z.number().openapi({
      description:
        "Things the installer still has to resolve before Submit: open flags + untouched low-confidence or empty fields. status review + openItems > 0 = In progress; status submitted = Plan-ready",
    }),
  })
  .openapi("SurveySummary");

/* ------------------------------------------------------------------ */
/* Processing job                                                      */
/* ------------------------------------------------------------------ */

export const ProcessingStage = z
  .enum(["queued", "reading_photos", "transcribing", "extracting", "cross_checking", "done", "failed"])
  .openapi("ProcessingStage");

export const SectionProgress = z
  .object({
    section: z.string(),
    state: z.enum(["pending", "running", "done"]),
  })
  .openapi("SectionProgress");

export const ProcessingStatus = z
  .object({
    stage: ProcessingStage,
    progress: z.number().min(0).max(1),
    message: z.string().nullable(),
    sections: z.array(SectionProgress).openapi({ description: "One entry per template section, in order" }),
    current: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("photo"), photoId: z.string() }),
        z.object({ kind: z.literal("memo"), quote: z.string().nullable() }),
      ])
      .nullable()
      .openapi({ description: "What the copilot is reading right now" }),
  })
  .openapi("ProcessingStatus");

/* ------------------------------------------------------------------ */
/* Accuracy (judging)                                                  */
/* ------------------------------------------------------------------ */

export const AccuracyRow = z
  .object({
    key: z.string(),
    label: z.string(),
    section: z.string(),
    predicted: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    actual: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    result: z.enum(["match", "close", "miss", "not_predicted"]),
  })
  .openapi("AccuracyRow");

export const AccuracyReport = z
  .object({
    surveyId: z.string(),
    score: z.number().min(0).max(1),
    matched: z.number(),
    total: z.number(),
    rows: z.array(AccuracyRow),
  })
  .openapi("AccuracyReport");

/* ------------------------------------------------------------------ */
/* Request bodies                                                      */
/* ------------------------------------------------------------------ */

export const CreateSurveyBody = z
  .object({
    address: z.string().min(1).openapi({ description: "Address, or the customer name if the address is not known yet" }),
    customerName: z.string().default(""),
    templateId: z.string().optional().openapi({ description: "Defaults to the current core template" }),
  })
  .openapi("CreateSurveyBody");

export const UpdateFieldBody = z
  .object({
    value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    status: FieldStatus.exclude(["ai"]),
  })
  .openapi("UpdateFieldBody");

export const UpdatePhotoBody = z
  .object({ section: z.string().nullable() })
  .openapi("UpdatePhotoBody", { description: "Re-tag a photo to another section" });

export const ResolveFlagBody = z
  .object({
    resolution: z.enum(["added_evidence", "not_available", "confirmed"]),
    photoId: z.string().optional().openapi({ description: "When added_evidence via a new photo" }),
    note: z.string().optional().openapi({
      description: "added_evidence: typed or spoken note (transcript). not_available: the reason (required).",
    }),
  })
  .openapi("ResolveFlagBody");

export const ApiError = z
  .object({ error: z.string(), details: z.unknown().optional() })
  .openapi("ApiError");

/* ------------------------------------------------------------------ */
/* TS types                                                            */
/* ------------------------------------------------------------------ */

export type FieldDefinition = z.infer<typeof FieldDefinition>;
export type SectionDefinition = z.infer<typeof SectionDefinition>;
export type SurveyTemplate = z.infer<typeof SurveyTemplate>;
export type Photo = z.infer<typeof Photo>;
export type Memo = z.infer<typeof Memo>;
export type Transcription = z.infer<typeof Transcription>;
export type Box = z.infer<typeof Box>;
export type Evidence = z.infer<typeof Evidence>;
export type Confidence = z.infer<typeof Confidence>;
export type FieldStatus = z.infer<typeof FieldStatus>;
export type FieldValue = z.infer<typeof FieldValue>;
export type Flag = z.infer<typeof Flag>;
export type Survey = z.infer<typeof Survey>;
export type SurveySummary = z.infer<typeof SurveySummary>;
export type ProcessingStatus = z.infer<typeof ProcessingStatus>;
export type ProcessingStage = z.infer<typeof ProcessingStage>;
export type AccuracyRow = z.infer<typeof AccuracyRow>;
export type AccuracyReport = z.infer<typeof AccuracyReport>;
export type CreateSurveyBody = z.infer<typeof CreateSurveyBody>;
export type UpdateFieldBody = z.infer<typeof UpdateFieldBody>;
export type ResolveFlagBody = z.infer<typeof ResolveFlagBody>;
export type UpdatePhotoBody = z.infer<typeof UpdatePhotoBody>;
export type FieldPrimitive = string | number | boolean | null;
