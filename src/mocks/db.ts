/**
 * MOCK ONLY. In-browser "database" for the MSW handlers, persisted to
 * localStorage so a demo survives a page reload. Reset with ?reset=1.
 */
import type { Photo, Survey } from "@/contract/schemas";
import { coreTemplate } from "@/contract/templates";
import { runCopilot } from "./copilot";
import { profileFor } from "./profiles";

const KEY = "svc-mock-db-v4"; // bump when the seed changes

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
      scheduledAt: null,
      submittedAt: status === "submitted" ? iso(minsAgo - 30) : null,
      template,
      photos: sections.map(([sec, file]) => samplePhoto(id, sec, file)),
      memo: { id: `${id}-memo`, audioUrl: null, durationSec: 31, notes: null, transcript: profileFor(id).transcript },
      fields: [],
      flags: [],
    };
    return { ...s, ...runCopilot(s) };
  };

  const settle = (x: Survey): Survey => ({
    ...x,
    flags: x.flags.map((f) => ({ ...f, resolved: true, resolution: "confirmed" as const })),
    fields: x.fields.map((f) => (f.confidence === "high" ? f : { ...f, status: "confirmed" as const })),
  });
  const DAY = 24 * 60;

  // Today: not started yet, scheduled for 14:00
  const today = new Date();
  today.setHours(14, 0, 0, 0);
  const weber: Survey = {
    id: "home-01-mueller",
    address: "Musterstraße 12, 14467 Potsdam, Germany",
    customerName: "Thomas Müller",
    status: "capturing",
    createdAt: iso(60),
    scheduledAt: today.toISOString(),
    submittedAt: null,
    template: coreTemplate,
    photos: [],
    memo: null,
    fields: [],
    flags: [],
  };

  // Earlier this week: plan-ready
  const kaya = settle(
    make(
      "home-03-schneider",
      "Musterallee 8, 10405 Berlin, Germany",
      "Anna Schneider",
      coreTemplate,
      [["roof", "roof.svg"], ["electrical", "meter.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"]],
      "submitted",
      1 * DAY,
    ),
  );
  const okafor = settle(
    make(
      "home-02-weber",
      "Beispielweg 24, 14532 Kleinmachnow, Germany",
      "Klaus Weber",
      coreTemplate,
      [["roof", "roof.svg"], ["electrical", "meter-b.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"]],
      "submitted",
      2 * DAY,
    ),
  );

  // Wildcard: memo and photos disagree. Already processed, waiting for review.
  const schmidtTime = new Date();
  schmidtTime.setHours(11, 0, 0, 0);
  const schmidt: Survey = {
    ...make(
      "home-04-fischer",
      "Teststraße 17, 14612 Falkensee, Germany",
      "Michael Fischer",
      coreTemplate,
      [["roof", "roof.svg"], ["electrical", "meter.svg"], ["heating", "heating.svg"], ["spaces", "basement.svg"]],
      "review",
      120,
    ),
    scheduledAt: schmidtTime.toISOString(),
  };
  // Leave only the two conflicts open, so the demo is about them
  schmidt.flags = schmidt.flags.map((f) => (f.kind === "conflict" ? f : { ...f, resolved: true, resolution: "confirmed" as const }));
  schmidt.fields = schmidt.fields.map((f) =>
    schmidt.flags.some((x) => x.kind === "conflict" && x.fieldKey === f.key) || f.confidence === "high"
      ? f
      : { ...f, status: "confirmed" as const },
  );

  return { surveys: [schmidt, weber, kaya, okafor], jobs: {} };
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
