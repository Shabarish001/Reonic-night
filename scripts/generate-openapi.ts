/**
 * Generates docs/openapi.json from the Zod contract.
 * Run: npm run openapi
 */
import { writeFileSync } from "node:fs";
import { OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import * as S from "../src/contract/schemas";

const r = new OpenAPIRegistry();
const id = z.object({ id: z.string() });
const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const err = { 400: json(S.ApiError, "Invalid body"), 404: json(S.ApiError, "Not found") };

r.registerPath({ method: "get", path: "/api/template", summary: "Current default survey template", responses: { 200: json(S.SurveyTemplate, "Template") } });
r.registerPath({ method: "get", path: "/api/surveys", summary: "List homes (installer + planner lists)", responses: { 200: json(z.array(S.SurveySummary), "Homes") } });
r.registerPath({
  method: "post",
  path: "/api/surveys",
  summary: "Start a site visit (flow 1)",
  request: { body: json(S.CreateSurveyBody, "New home") },
  responses: { 201: json(S.Survey, "Created survey, status = capturing"), ...err },
});
r.registerPath({ method: "get", path: "/api/surveys/{id}", summary: "Full survey with template, photos, memo, fields and flags", request: { params: id }, responses: { 200: json(S.Survey, "Survey"), ...err } });
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/photos",
  summary: "Upload one photo (flow 2, and flag resolution in flow 5)",
  request: {
    params: id,
    body: {
      content: {
        "multipart/form-data": {
          schema: z.object({
            file: z.string().openapi({ format: "binary" }),
            section: z.string().optional().openapi({ description: "Section key the installer tagged; omitted when added from a flag" }),
          }),
        },
      },
    },
  },
  responses: { 201: json(S.Photo, "Stored photo"), ...err },
});
r.registerPath({
  method: "patch",
  path: "/api/surveys/{id}/photos/{photoId}",
  summary: "Re-tag a photo to another section (capture step)",
  request: { params: z.object({ id: z.string(), photoId: z.string() }), body: json(S.UpdatePhotoBody, "New section") },
  responses: { 200: json(S.Photo, "Updated photo"), ...err },
});
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/transcribe",
  summary: "Transcribe a recorded voice memo (speech-to-text on the back end). Returns the text; does not save the memo.",
  request: {
    params: id,
    body: { content: { "multipart/form-data": { schema: z.object({ audio: z.string().openapi({ format: "binary" }) }) } } },
  },
  responses: { 200: json(S.Transcription, "Transcript"), ...err },
});
r.registerPath({
  method: "delete",
  path: "/api/surveys/{id}/photos/{photoId}",
  summary: "Remove a photo (capture step)",
  request: { params: z.object({ id: z.string(), photoId: z.string() }) },
  responses: { 200: json(z.object({ ok: z.literal(true) }), "Deleted"), ...err },
});
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/memo",
  summary: "Save voice memo and/or typed notes (flow 2). Replaces any previous memo.",
  request: {
    params: id,
    body: {
      content: {
        "multipart/form-data": {
          schema: z.object({
            audio: z.string().openapi({ format: "binary", description: "audio/webm or audio/mp4 from MediaRecorder" }).optional(),
            durationSec: z.string().optional(),
            notes: z.string().optional(),
            liveTranscript: z.string().optional().openapi({ description: "Browser speech-to-text while recording; a hint, re-transcribe server-side" }),
          }),
        },
      },
    },
  },
  responses: { 201: json(S.Memo, "Stored memo (transcript may be null until processed)"), ...err },
});
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/generate",
  summary: "Start AI processing (flow 3). Sets survey.status = processing and returns at once.",
  request: { params: id },
  responses: { 202: json(S.ProcessingStatus, "Job accepted"), ...err },
});
r.registerPath({
  method: "get",
  path: "/api/surveys/{id}/status",
  summary: "Poll processing. When stage = done, survey.status must be review and fields/flags filled.",
  request: { params: id },
  responses: { 200: json(S.ProcessingStatus, "Progress"), ...err },
});
r.registerPath({
  method: "patch",
  path: "/api/surveys/{id}/fields/{key}",
  summary: "Installer confirms, edits or marks a field N/A (flow 5). Also resolves open flags on that field.",
  request: { params: z.object({ id: z.string(), key: z.string() }), body: json(S.UpdateFieldBody, "Change") },
  responses: { 200: json(S.FieldValue, "Updated field"), ...err },
});
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/flags/{flagId}/resolve",
  summary: "Resolve a flag (flow 5). added_evidence re-runs that section and returns the updated survey.",
  request: { params: z.object({ id: z.string(), flagId: z.string() }), body: json(S.ResolveFlagBody, "Resolution") },
  responses: { 200: json(S.Survey, "Updated survey"), ...err },
});
r.registerPath({
  method: "post",
  path: "/api/surveys/{id}/submit",
  summary: "Submit to planning (flow 6). status = submitted.",
  request: { params: id },
  responses: { 200: json(S.Survey, "Submitted survey"), ...err },
});
r.registerPath({
  method: "get",
  path: "/api/surveys/{id}/accuracy",
  summary: "Compare raw copilot output with the installer's real survey (flow 8). 404 if no ground truth.",
  request: { params: id },
  responses: { 200: json(S.AccuracyReport, "Report"), ...err },
});

const doc = new OpenApiGeneratorV31(r.definitions).generateDocument({
  openapi: "3.1.0",
  info: { title: "Site Visit Copilot API", version: "0.1.0", description: "Contract between the front end and the back end. Source: src/contract/schemas.ts" },
});
writeFileSync("docs/openapi.json", JSON.stringify(doc, null, 2) + "\n");
console.log("wrote docs/openapi.json");
