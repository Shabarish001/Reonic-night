/**
 * Typed API client. Every call the UI makes goes through here.
 *
 * - Base URL comes from NEXT_PUBLIC_API_BASE_URL ("" = same origin, which MSW intercepts).
 * - Responses are validated with the Zod schemas, so a contract drift shows up
 *   as a clear error in the console instead of a broken screen.
 */
import { z } from "zod";
import {
  AccuracyReport,
  CreateSurveyBody,
  FieldValue,
  Memo,
  Transcription,
  Photo,
  ProcessingStatus,
  ResolveFlagBody,
  Survey,
  SurveySummary,
  SurveyTemplate,
  UpdateFieldBody,
  UpdatePhotoBody,
} from "./schemas";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

/** Route table — the back end implements exactly these. */
export const routes = {
  template: () => `/api/template`,
  surveys: () => `/api/surveys`,
  survey: (id: string) => `/api/surveys/${id}`,
  photos: (id: string) => `/api/surveys/${id}/photos`,
  photo: (id: string, photoId: string) => `/api/surveys/${id}/photos/${photoId}`,
  memo: (id: string) => `/api/surveys/${id}/memo`,
  transcribe: (id: string) => `/api/surveys/${id}/transcribe`,
  generate: (id: string) => `/api/surveys/${id}/generate`,
  status: (id: string) => `/api/surveys/${id}/status`,
  field: (id: string, key: string) => `/api/surveys/${id}/fields/${key}`,
  flag: (id: string, flagId: string) => `/api/surveys/${id}/flags/${flagId}/resolve`,
  submit: (id: string) => `/api/surveys/${id}/submit`,
  accuracy: (id: string) => `/api/surveys/${id}/accuracy`,
} as const;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {}
    throw new ApiError(res.status, msg);
  }
  const json = await res.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    console.error(`[contract] ${path} returned an unexpected shape`, parsed.error.issues, json);
    throw new ApiError(500, `Response from ${path} does not match the contract`);
  }
  return parsed.data;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  getTemplate: () => request(routes.template(), SurveyTemplate),

  listSurveys: () => request(routes.surveys(), z.array(SurveySummary)),

  createSurvey: (body: CreateSurveyBody) => request(routes.surveys(), Survey, jsonInit("POST", body)),

  getSurvey: (id: string) => request(routes.survey(id), Survey),

  /** multipart/form-data: file (image), section (optional string) */
  uploadPhoto: (id: string, file: File, section: string | null) => {
    const fd = new FormData();
    fd.append("file", file);
    if (section) fd.append("section", section);
    return request(routes.photos(id), Photo, { method: "POST", body: fd });
  },

  updatePhoto: (id: string, photoId: string, body: UpdatePhotoBody) =>
    request(routes.photo(id, photoId), Photo, jsonInit("PATCH", body)),

  deletePhoto: (id: string, photoId: string) =>
    request(routes.photo(id, photoId), z.object({ ok: z.literal(true) }), { method: "DELETE" }),

  /**
   * Speech-to-text for a recording, done on the back end. multipart/form-data: audio (webm or mp4).
   * Synchronous: a 30 s memo should come back in a few seconds.
   */
  transcribe: (id: string, audio: Blob) => {
    const fd = new FormData();
    fd.append("audio", audio, audio.type.includes("mp4") ? "memo.mp4" : "memo.webm");
    return request(routes.transcribe(id), Transcription, { method: "POST", body: fd });
  },

  /**
   * multipart/form-data: audio (optional webm/mp4 blob), durationSec, notes (the transcript as edited
   * by the installer, plus anything typed), liveTranscript (the unedited transcript from /transcribe)
   */
  saveMemo: (
    id: string,
    input: { audio?: Blob | null; durationSec?: number | null; notes?: string; liveTranscript?: string },
  ) => {
    const fd = new FormData();
    if (input.liveTranscript) fd.append("liveTranscript", input.liveTranscript);
    if (input.audio) fd.append("audio", input.audio, "memo.webm");
    if (input.durationSec) fd.append("durationSec", String(input.durationSec));
    if (input.notes) fd.append("notes", input.notes);
    return request(routes.memo(id), Memo, { method: "POST", body: fd });
  },

  /** Starts (or restarts) AI processing. Returns immediately; poll getStatus. */
  generate: (id: string) => request(routes.generate(id), ProcessingStatus, { method: "POST" }),

  getStatus: (id: string) => request(routes.status(id), ProcessingStatus),

  updateField: (id: string, key: string, body: UpdateFieldBody) =>
    request(routes.field(id, key), FieldValue, jsonInit("PATCH", body)),

  resolveFlag: (id: string, flagId: string, body: ResolveFlagBody) =>
    request(routes.flag(id, flagId), Survey, jsonInit("POST", body)),

  submit: (id: string) => request(routes.submit(id), Survey, { method: "POST" }),

  getAccuracy: (id: string) => request(routes.accuracy(id), AccuracyReport),
};

