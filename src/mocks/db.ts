/**
 * MOCK ONLY. In-browser "database" for the MSW handlers, persisted to
 * localStorage so a demo survives a page reload. Reset with ?reset=1.
 */
import type { Photo, Survey } from "@/contract/schemas";
import { coreTemplate, wallboxTemplate } from "@/contract/templates";
import { runCopilot } from "./copilot";
import { profileFor } from "./profiles";

const KEY = "svc-mock-db-v1";

type Job = { startedAt: number };
type DB = { surveys: Survey[]; jobs: Record<string, Job> };

const iso = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString();

function samplePhoto(surveyId: string, section: string, file: string): Photo {
  return { id: `${surveyId}-${section}`, url: `/samples/${file}`, section, createdAt: iso(90) };
}

function seed(): DB {
  const make = (
    id: string,
    address: string,
    customerName: string,
    template: Survey["template"],
    sections: [string, string][],
    status: Survey["status"],
    minsAgo: number,
  ): Survey => {
    const s: Survey = {
      id,
      address,
      customerName,
      status,
      createdAt: iso(minsAgo),
      submittedAt: status === "submitted" ? iso(minsAgo - 30) : null,
      template,
      photos: sections.map(([sec, file]) => samplePhoto(id, sec, file)),
      memo: { id: `${id}-memo`, audioUrl: null, durationSec: 31, notes: null, transcript: profileFor(id).transcript },
      fields: [],
      flags: [],
    };
    return { ...s, ...runCopilot(s) };
  };

  const weber = make(
    "home-weber",
    "Lindenstraße 12, 10969 Berlin",
    "Weber family",
    coreTemplate,
    [["roof", "roof.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"], ["spaces", "garden.svg"]],
    "review",
    45,
  );
  // Weber's garden photo has its own id so both space photos show up
  weber.photos[3] = { ...weber.photos[3], id: "home-weber-spaces-2" };
  Object.assign(weber, runCopilot(weber));
  weber.fields = weber.fields.map((f) =>
    f.key === "heat_pump_spot"
      ? { ...f, evidence: f.evidence.map((e) => (e.kind === "photo" ? { ...e, photoId: "home-weber-spaces-2" } : e)) }
      : f,
  );

  const okafor = make(
    "home-okafor",
    "Am Hang 4, 14109 Berlin",
    "Mr Okafor",
    coreTemplate,
    [["roof", "roof.svg"], ["electrical", "meter-b.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"]],
    "submitted",
    300,
  );
  okafor.flags = okafor.flags.map((f) => ({ ...f, resolved: true, resolution: "confirmed" as const }));
  okafor.fields = okafor.fields.map((f) => (f.confidence === "high" ? f : { ...f, status: "confirmed" as const }));

  const lindqvist = make(
    "home-lindqvist",
    "Kastanienallee 88, 10435 Berlin",
    "Ms Lindqvist",
    wallboxTemplate,
    [["roof", "roof.svg"], ["electrical", "meter.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"], ["wallbox", "driveway.svg"]],
    "review",
    20,
  );

  return { surveys: [lindqvist, weber, okafor], jobs: {} };
}

let db: DB | null = null;

export function getDb(): DB {
  if (db) return db;
  if (typeof window !== "undefined") {
    const reset = new URLSearchParams(window.location.search).has("reset");
    const raw = reset ? null : window.localStorage.getItem(KEY);
    if (raw) {
      try {
        db = JSON.parse(raw) as DB;
        return db;
      } catch {}
    }
  }
  db = seed();
  save();
  return db;
}

export function save() {
  if (typeof window === "undefined" || !db) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(db));
  } catch (e) {
    console.warn("[mock db] could not persist (storage full?)", e);
  }
}

export function findSurvey(id: string): Survey | undefined {
  return getDb().surveys.find((s) => s.id === id);
}

export function putSurvey(next: Survey) {
  const d = getDb();
  const i = d.surveys.findIndex((s) => s.id === next.id);
  if (i >= 0) d.surveys[i] = next;
  else d.surveys.unshift(next);
  save();
}
