/**
 * MOCK ONLY. MSW request handlers that implement the contract in
 * src/contract/api.ts against the in-browser mock db.
 * The real back end must implement the same routes with the same shapes.
 */
import { openItems } from "@/lib/open-items";
import { http, HttpResponse, delay } from "msw";
import {
  CreateSurveyBody,
  ResolveFlagBody,
  UpdateFieldBody,
  UpdatePhotoBody,
  type AccuracyReport,
  type AccuracyRow,
  type FieldPrimitive,
  type ProcessingStatus,
  type Survey,
  type SurveySummary,
} from "@/contract/schemas";
import { coreTemplate, templates } from "@/contract/templates";
import { rerunCopilot, runCopilot } from "./copilot";
import { findSurvey, getDb, putSurvey, save } from "./db";
import { profileFor } from "./profiles";

const notFound = () => HttpResponse.json({ error: "Survey not found" }, { status: 404 });
const bad = (details: unknown) => HttpResponse.json({ error: "Invalid body", details }, { status: 400 });
const uid = () => Math.random().toString(36).slice(2, 10);

/** Shrink uploaded images so they fit in localStorage. */
async function fileToDataUrl(file: File, max = 900): Promise<string> {
  if (file.type.startsWith("image/svg")) return blobToDataUrl(file);
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/* Processing timeline: each section takes SECTION_MS, then a cross-check pass. */
const SECTION_MS = 1300;
const CROSS_MS = 1200;

function statusFor(survey: Survey): ProcessingStatus {
  const keys = survey.template.sections.map((s) => s.key);
  const job = getDb().jobs[survey.id];
  if (!job) {
    const done = survey.status !== "capturing";
    return {
      stage: done ? "done" : "queued",
      progress: done ? 1 : 0,
      message: done ? "Draft survey ready" : "Not started",
      sections: keys.map((section) => ({ section, state: done ? "done" : "pending" })),
      current: null,
    };
  }
  const t = Date.now() - job.startedAt;
  const total = keys.length * SECTION_MS + CROSS_MS;
  const idx = Math.floor(t / SECTION_MS);
  const sections = keys.map((section, i) => ({
    section,
    state: (i < idx ? "done" : i === idx ? "running" : "pending") as "done" | "running" | "pending",
  }));

  if (t >= total) {
    if (survey.status === "processing") {
      putSurvey({ ...survey, status: "review", ...runCopilot(survey) });
      delete getDb().jobs[survey.id];
      save();
    }
    return { stage: "done", progress: 1, message: "Draft survey ready", sections, current: null };
  }
  if (idx >= keys.length) {
    return { stage: "cross_checking", progress: t / total, message: "Cross-checking photos against the memo", sections, current: null };
  }
  const key = keys[idx];
  const label = survey.template.sections[idx].label;
  const photos = survey.photos.filter((p) => p.section === key);
  const within = (t % SECTION_MS) / SECTION_MS;
  // first half of a section: its photos; second half: the memo
  if (photos.length && (within < 0.6 || !survey.memo)) {
    const photo = photos[Math.min(photos.length - 1, Math.floor((within / 0.6) * photos.length))];
    return { stage: "reading_photos", progress: t / total, message: `${label}: reading photo`, sections, current: { kind: "photo", photoId: photo.id } };
  }
  const quote = Object.entries(profileFor(survey.id).readings).find(
    ([k, r]) => r.memo && survey.template.fields.find((d) => d.key === k)?.section === key,
  )?.[1].memo ?? null;
  return {
    stage: survey.memo ? "transcribing" : "extracting",
    progress: t / total,
    message: survey.memo ? `${label}: listening to the memo` : `${label}: extracting fields`,
    sections,
    current: survey.memo ? { kind: "memo", quote } : null,
  };
}

function same(a: FieldPrimitive, b: FieldPrimitive): AccuracyRow["result"] {
  if (a === null || a === undefined) return "not_predicted";
  if (typeof a === "number" && typeof b === "number") {
    if (a === b) return "match";
    return Math.abs(a - b) / Math.max(1, Math.abs(b)) <= 0.1 ? "close" : "miss";
  }
  if (typeof a === "string" && typeof b === "string") {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    if (x === y) return "match";
    return x.includes(y) || y.includes(x) || x.split(/[ ,]+/)[0] === y.split(/[ ,]+/)[0] ? "close" : "miss";
  }
  return a === b ? "match" : "miss";
}

export const handlers = [
  http.get("/api/template", () => HttpResponse.json(coreTemplate)),

  http.get("/api/surveys", async () => {
    await delay(150);
    const list: SurveySummary[] = getDb().surveys.map((s) => ({
      id: s.id,
      address: s.address,
      customerName: s.customerName,
      status: s.status,
      createdAt: s.createdAt,
      scheduledAt: s.scheduledAt,
      photoCount: s.photos.length,
      openFlags: s.flags.filter((f) => !f.resolved).length,
      openItems: s.status === "review" ? openItems(s).count : 0,
    }));
    return HttpResponse.json(list);
  }),

  http.post("/api/surveys", async ({ request }) => {
    const body = CreateSurveyBody.safeParse(await request.json());
    if (!body.success) return bad(body.error.issues);
    const survey: Survey = {
      id: `home-${uid()}`,
      address: body.data.address,
      customerName: body.data.customerName,
      status: "capturing",
      createdAt: new Date().toISOString(),
      scheduledAt: null,
      submittedAt: null,
      template: templates[body.data.templateId ?? ""] ?? coreTemplate,
      photos: [],
      memo: null,
      fields: [],
      flags: [],
    };
    putSurvey(survey);
    return HttpResponse.json(survey, { status: 201 });
  }),

  http.get("/api/surveys/:id", async ({ params }) => {
    await delay(120);
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    if (s.status === "processing") statusFor(s);
    return HttpResponse.json(findSurvey(s.id));
  }),

  http.post("/api/surveys/:id/photos", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const fd = await request.formData();
    const file = fd.get("file");
    if (!(file instanceof File)) return bad("file is required");
    const section = (fd.get("section") as string | null) || null;
    const photo = { id: `ph-${uid()}`, url: await fileToDataUrl(file), section, createdAt: new Date().toISOString() };
    putSurvey({ ...s, photos: [...s.photos, photo] });
    return HttpResponse.json(photo, { status: 201 });
  }),

  http.patch("/api/surveys/:id/photos/:photoId", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const body = UpdatePhotoBody.safeParse(await request.json());
    if (!body.success) return bad(body.error.issues);
    const photo = s.photos.find((p) => p.id === params.photoId);
    if (!photo) return HttpResponse.json({ error: "Unknown photo" }, { status: 404 });
    const next = { ...photo, section: body.data.section };
    putSurvey({ ...s, photos: s.photos.map((p) => (p.id === photo.id ? next : p)) });
    return HttpResponse.json(next);
  }),

  http.delete("/api/surveys/:id/photos/:photoId", ({ params }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    putSurvey({ ...s, photos: s.photos.filter((p) => p.id !== params.photoId) });
    return HttpResponse.json({ ok: true });
  }),

  http.post("/api/surveys/:id/transcribe", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const fd = await request.formData();
    if (!(fd.get("audio") instanceof Blob)) {
      return HttpResponse.json({ error: { code: "NO_AUDIO", message: "Attach the recording as `audio`." } }, { status: 400 });
    }
    await new Promise((r) => setTimeout(r, 1800)); // pretend speech-to-text takes a moment
    return HttpResponse.json({ transcript: profileFor(s.id).transcript, language: "en" });
  }),

  http.post("/api/surveys/:id/memo", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const fd = await request.formData();
    const audio = fd.get("audio");
    const notes = (fd.get("notes") as string | null) || null;
    const durationSec = fd.get("durationSec") ? Number(fd.get("durationSec")) : null;
    const live = (fd.get("liveTranscript") as string | null) || null;
    const memo = {
      id: `memo-${uid()}`,
      audioUrl: audio instanceof Blob ? await blobToDataUrl(audio) : null,
      durationSec,
      notes,
      transcript: live ?? (audio instanceof Blob ? profileFor(s.id).transcript : notes),
    };
    putSurvey({ ...s, memo });
    return HttpResponse.json(memo, { status: 201 });
  }),

  http.post("/api/surveys/:id/generate", ({ params }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    getDb().jobs[s.id] = { startedAt: Date.now() };
    putSurvey({ ...s, status: "processing" });
    return HttpResponse.json(statusFor(findSurvey(s.id)!), { status: 202 });
  }),

  http.get("/api/surveys/:id/status", ({ params }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    return HttpResponse.json(statusFor(s));
  }),

  http.patch("/api/surveys/:id/fields/:key", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const body = UpdateFieldBody.safeParse(await request.json());
    if (!body.success) return bad(body.error.issues);
    const key = params.key as string;
    const field = s.fields.find((f) => f.key === key);
    if (!field) return HttpResponse.json({ error: "Unknown field" }, { status: 404 });
    const updated = { ...field, value: body.data.value, status: body.data.status };
    putSurvey({
      ...s,
      fields: s.fields.map((f) => (f.key === key ? updated : f)),
      flags: s.flags.map((f) =>
        f.fieldKey === key && !f.resolved
          ? { ...f, resolved: true, resolution: body.data.status === "not_available" ? ("not_available" as const) : ("confirmed" as const) }
          : f,
      ),
    });
    return HttpResponse.json(updated);
  }),

  http.post("/api/surveys/:id/flags/:flagId/resolve", async ({ params, request }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const body = ResolveFlagBody.safeParse(await request.json());
    if (!body.success) return bad(body.error.issues);
    const flagId = decodeURIComponent(params.flagId as string);
    const flag = s.flags.find((f) => f.id === flagId);
    if (!flag) return HttpResponse.json({ error: "Unknown flag" }, { status: 404 });
    await delay(body.data.resolution === "added_evidence" ? 1400 : 200); // re-running a section takes a moment

    let next: Survey = s;
    if (body.data.resolution === "added_evidence") {
      if (body.data.photoId) {
        next = { ...s, photos: s.photos.map((p) => (p.id === body.data.photoId ? { ...p, section: flag.section } : p)) };
      }
      if (body.data.note) {
        const notes = [s.memo?.notes, body.data.note].filter(Boolean).join("\n");
        next = {
          ...next,
          memo: {
            id: s.memo?.id ?? `memo-${uid()}`,
            audioUrl: s.memo?.audioUrl ?? null,
            durationSec: s.memo?.durationSec ?? null,
            notes,
            transcript: s.memo?.transcript ?? profileFor(s.id).transcript,
          },
        };
      }
      next = { ...next, ...rerunCopilot(next) };
      next.flags = next.flags.map((f) => (f.id === flagId ? { ...f, resolved: true, resolution: "added_evidence" as const } : f));
    } else {
      next = {
        ...s,
        flags: s.flags.map((f) =>
          f.id === flagId ? { ...f, resolved: true, resolution: body.data.resolution, resolutionNote: body.data.note ?? null } : f,
        ),
        fields: s.fields.map((f) => {
          const hit = flag.fieldKey ? f.key === flag.fieldKey : s.template.fields.find((d) => d.key === f.key)?.section === flag.section && f.value === null;
          if (!hit) return f;
          return { ...f, status: body.data.resolution === "not_available" ? ("not_available" as const) : ("confirmed" as const) };
        }),
      };
    }
    putSurvey(next);
    return HttpResponse.json(next);
  }),

  http.post("/api/surveys/:id/submit", async ({ params }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    await delay(400);
    if (openItems(s).count > 0) {
      return HttpResponse.json(
        { error: { code: "OPEN_ITEMS", message: "Resolve every open item before submitting." } },
        { status: 409 },
      );
    }
    const next: Survey = { ...s, status: "submitted", submittedAt: new Date().toISOString() };
    putSurvey(next);
    return HttpResponse.json(next);
  }),

  http.get("/api/surveys/:id/accuracy", async ({ params }) => {
    const s = findSurvey(params.id as string);
    if (!s) return notFound();
    const actual = profileFor(s.id).actual;
    if (!actual) return HttpResponse.json({ error: "No installer survey on file for this home" }, { status: 404 });
    // Accuracy measures the copilot's raw output, before installer edits.
    const raw = runCopilot(s).fields;
    const rows: AccuracyRow[] = s.template.fields
      .filter((d) => d.key in actual)
      .map((d) => {
        const predicted = raw.find((f) => f.key === d.key)?.value ?? null;
        return { key: d.key, label: d.label, section: d.section, predicted, actual: actual[d.key], result: same(predicted, actual[d.key]) };
      });
    const matched = rows.filter((r) => r.result === "match" || r.result === "close").length;
    const report: AccuracyReport = { surveyId: s.id, score: rows.length ? matched / rows.length : 0, matched, total: rows.length, rows };
    await delay(300);
    return HttpResponse.json(report);
  }),
];
