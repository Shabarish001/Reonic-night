/**
 * MOCK ONLY. Canned "what the copilot would read" for each sample home, plus
 * the installer's real survey (ground truth) used by the accuracy page.
 * The real back end replaces all of this with vision + speech models.
 */
import type { Box, FieldPrimitive } from "@/contract/schemas";

export type FieldReading = {
  value: FieldPrimitive;
  score: number;
  photo?: { section: string; box?: Box; caption: string };
  memo?: string;
  /** Text for a "conflict" flag when photo and memo disagree */
  conflict?: string;
  /** What the memo says, when it disagrees with the photo (value = the photo reading) */
  memoValue?: FieldPrimitive;
};

export type HomeProfile = {
  transcript: string;
  readings: Record<string, FieldReading>;
  /** The installer's actual survey for this home (held-out ground truth) */
  actual?: Record<string, FieldPrimitive>;
};

const ROOF_BOX: Box = { x: 0.18, y: 0.17, w: 0.64, h: 0.39 };
const FUSE_BOX: Box = { x: 0.37, y: 0.17, w: 0.26, h: 0.16 };
const PLATE_BOX: Box = { x: 0.39, y: 0.54, w: 0.22, h: 0.12 };

const baseReadings: Record<string, FieldReading> = {
  roof_type: { value: "Gable", score: 0.95, photo: { section: "roof", box: ROOF_BOX, caption: "Gable roof, ridge centred" } },
  roof_covering: { value: "Concrete tile", score: 0.72, photo: { section: "roof", box: ROOF_BOX, caption: "Even tile pattern, likely concrete" } },
  roof_orientation: {
    value: "S",
    score: 0.6,
    photo: { section: "roof", box: ROOF_BOX, caption: "Shadow direction suggests south" },
    memo: "the big roof face is south-west, roughly",
    conflict: "Memo says south-west, photo suggests south",
  },
  roof_tilt_deg: { value: 40, score: 0.62, photo: { section: "roof", box: ROOF_BOX, caption: "Estimated from gable pitch" } },
  usable_roof_area_m2: { value: 48, score: 0.58, photo: { section: "roof", box: ROOF_BOX, caption: "One face, minus chimney" }, memo: "about fifty square metres usable" },
  shading: { value: "Partial", score: 0.81, photo: { section: "roof", box: { x: 0, y: 0.22, w: 0.22, h: 0.62 }, caption: "Tree to the west shades the roof edge" } },

  main_fuse_a: { value: 63, score: 0.97, photo: { section: "electrical", box: FUSE_BOX, caption: "Main fuse label reads 63A" }, memo: "main fuse is sixty-three amps" },
  grid_connection: { value: "Three-phase", score: 0.9, photo: { section: "electrical", box: FUSE_BOX, caption: "3P marked on main fuse" } },
  free_meter_slots: { value: 2, score: 0.86, photo: { section: "electrical", box: { x: 0.18, y: 0.66, w: 0.64, h: 0.16 }, caption: "Empty rail with two free slots" } },
  cabinet_upgrade_needed: { value: false, score: 0.5, memo: "cabinet looks fairly new, maybe 2015" },
  existing_pv: { value: false, score: 0.9, memo: "no solar on the house yet" },

  heating_type: { value: "Gas boiler", score: 0.96, photo: { section: "heating", box: PLATE_BOX, caption: "Type plate: GAS CONDENSING" } },
  heating_age_years: { value: 17, score: 0.9, photo: { section: "heating", box: PLATE_BOX, caption: "Type plate: year 2009" } },
  heat_distribution: { value: "Radiators", score: 0.77, memo: "radiators in every room" },
  hot_water: { value: "Separate tank", score: 0.66, photo: { section: "heating", box: { x: 0.74, y: 0.35, w: 0.2, h: 0.42 }, caption: "Cylinder next to the boiler" } },

  battery_location: { value: "Utility room, wall right of shelves", score: 0.84, photo: { section: "spaces", box: { x: 0.52, y: 0.24, w: 0.31, h: 0.52 }, caption: "About 1.2 m of free wall" } },
  battery_space_ok: { value: true, score: 0.8, photo: { section: "spaces", box: { x: 0.52, y: 0.24, w: 0.31, h: 0.52 }, caption: "Dry, free wall space" } },
  heat_pump_spot: { value: "Paved side path, east of house", score: 0.74, photo: { section: "spaces", box: { x: 0.55, y: 0.5, w: 0.38, h: 0.37 }, caption: "Level paved area beside the house" } },
  cable_route_m: { value: 14, score: 0.42, memo: "cable would run maybe twelve to fifteen metres" },

  occupants: { value: 4, score: 0.93, memo: "family of four" },
  annual_consumption_kwh: { value: 4200, score: 0.7, memo: "they think about four thousand two hundred kilowatt hours a year" },
  ev_present: { value: false, score: 0.64, memo: "no car yet, planning an EV next year" },

  wallbox_wanted: { value: true, score: 0.9, memo: "they want a wallbox for the new car" },
  parking_type: { value: "Carport", score: 0.86, photo: { section: "wallbox", box: { x: 0.1, y: 0.27, w: 0.8, h: 0.5 }, caption: "Carport beside the house" } },
  wallbox_cable_m: { value: 9, score: 0.48, memo: "carport is maybe nine metres from the cabinet" },
};

const baseTranscript =
  "Okay, family of four, no solar on the house yet. The big roof face is south-west, roughly, about fifty square metres usable. " +
  "Main fuse is sixty-three amps, cabinet looks fairly new, maybe 2015. Gas boiler in the basement, radiators in every room. " +
  "Battery could go in the utility room. Heat pump on the side path. Cable would run maybe twelve to fifteen metres. " +
  "They think about four thousand two hundred kilowatt hours a year. No car yet, planning an EV next year.";

function withOverrides(over: Record<string, Partial<FieldReading>>): Record<string, FieldReading> {
  const out: Record<string, FieldReading> = { ...baseReadings };
  for (const [k, v] of Object.entries(over)) out[k] = { ...out[k], ...v };
  return out;
}

export const profiles: Record<string, HomeProfile> = {
  /** Default profile for any home created in the demo */
  default: { transcript: baseTranscript, readings: baseReadings },

  "home-weber": {
    transcript: baseTranscript,
    readings: baseReadings,
    actual: {
      roof_type: "Gable", roof_covering: "Concrete tile", roof_orientation: "SW", roof_tilt_deg: 38, usable_roof_area_m2: 52,
      shading: "Partial", main_fuse_a: 63, grid_connection: "Three-phase", free_meter_slots: 2, cabinet_upgrade_needed: false,
      existing_pv: false, heating_type: "Gas boiler", heating_age_years: 17, heat_distribution: "Radiators", hot_water: "Separate tank",
      battery_location: "Utility room", battery_space_ok: true, heat_pump_spot: "Side path east", cable_route_m: 16,
      occupants: 4, annual_consumption_kwh: 4300, ev_present: false,
    },
  },

  "home-okafor": {
    transcript:
      "Two people, retired. Hip roof, clay tiles, faces east and west. Oil boiler, about twenty-two years old, underfloor downstairs and radiators upstairs. " +
      "Main fuse is fifty amps. Battery in the garage. Heat pump behind the garage. Around three thousand one hundred kilowatt hours.",
    readings: withOverrides({
      roof_type: { value: "Hip", score: 0.91 },
      roof_covering: { value: "Clay tile", score: 0.83 },
      roof_orientation: { value: "E-W", score: 0.88, memo: "faces east and west", conflict: undefined },
      roof_tilt_deg: { value: 30, score: 0.7 },
      usable_roof_area_m2: { value: 62, score: 0.66, memo: undefined },
      main_fuse_a: { value: 50, score: 0.95, memo: "main fuse is fifty amps", photo: { section: "electrical", box: FUSE_BOX, caption: "Main fuse label reads 50A" } },
      cabinet_upgrade_needed: { value: true, score: 0.68, memo: "old cabinet, no space" },
      free_meter_slots: { value: 0, score: 0.81, photo: { section: "electrical", box: { x: 0.18, y: 0.66, w: 0.64, h: 0.16 }, caption: "Rail is full, no free slots" } },
      heating_type: { value: "Oil boiler", score: 0.94 },
      heating_age_years: { value: 22, score: 0.85 },
      heat_distribution: { value: "Mixed", score: 0.82, memo: "underfloor downstairs and radiators upstairs" },
      battery_location: { value: "Garage, back wall", score: 0.86 },
      heat_pump_spot: { value: "Behind the garage", score: 0.8 },
      cable_route_m: { value: 8, score: 0.6 },
      occupants: { value: 2, score: 0.95, memo: "two people, retired" },
      annual_consumption_kwh: { value: 3100, score: 0.84, memo: "around three thousand one hundred kilowatt hours" },
      ev_present: { value: false, score: 0.7, memo: undefined },
    }),
    actual: {
      roof_type: "Hip", roof_covering: "Clay tile", roof_orientation: "E-W", roof_tilt_deg: 35, usable_roof_area_m2: 58,
      shading: "None", main_fuse_a: 50, grid_connection: "Three-phase", free_meter_slots: 0, cabinet_upgrade_needed: true,
      existing_pv: false, heating_type: "Oil boiler", heating_age_years: 21, heat_distribution: "Mixed", hot_water: "Combined with heating",
      battery_location: "Garage", battery_space_ok: true, heat_pump_spot: "Behind garage", cable_route_m: 9,
      occupants: 2, annual_consumption_kwh: 3100, ev_present: false,
    },
  },

  /** Wildcard: what the homeowner said and what was photographed disagree */
  "home-schmidt": {
    transcript:
      "Family of three. Roof faces south-west. The owner says the main fuse is eighty amps, they had it upgraded. " +
      "And they told me they replaced the old boiler with a heat pump last year. Battery could go in the utility room. About five thousand kilowatt hours a year.",
    readings: withOverrides({
      roof_orientation: { value: "SW", score: 0.84, memo: "roof faces south-west", conflict: undefined },
      main_fuse_a: {
        value: 63,
        score: 0.52,
        photo: { section: "electrical", box: FUSE_BOX, caption: "Main fuse label reads 63A" },
        memo: "the main fuse is eighty amps, they had it upgraded",
        memoValue: 80,
        conflict: "Memo says 80 A, photo shows 63 A",
      },
      heating_type: {
        value: "Gas boiler",
        score: 0.5,
        photo: { section: "heating", box: PLATE_BOX, caption: "Type plate: GAS CONDENSING" },
        memo: "they replaced the old boiler with a heat pump last year",
        memoValue: "Heat pump",
        conflict: "Memo says heat pump, photo shows a gas boiler",
      },
      occupants: { value: 3, score: 0.93, memo: "family of three" },
      annual_consumption_kwh: { value: 5000, score: 0.8, memo: "about five thousand kilowatt hours a year" },
      cable_route_m: { value: 14, score: 0.82, memo: "cable would run about fourteen metres" },
      cabinet_upgrade_needed: { value: false, score: 0.8, memo: "cabinet looks fairly new" },
      ev_present: { value: false, score: 0.85, memo: "no car" },
    }),
  },

  "home-lindqvist": {
    transcript: baseTranscript + " They want a wallbox for the new car, carport is maybe nine metres from the cabinet.",
    readings: withOverrides({ ev_present: { value: true, score: 0.88, memo: "they want a wallbox for the new car" } }),
  },
};

export function profileFor(surveyId: string): HomeProfile {
  return profiles[surveyId] ?? profiles.default;
}
