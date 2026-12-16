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

/** Base readings with every memo quote removed: for homes whose memo is one of the test scripts */
function scriptReadings(over: Record<string, Partial<FieldReading>>): Record<string, FieldReading> {
  const out: Record<string, FieldReading> = {};
  for (const [k, r] of Object.entries(baseReadings)) out[k] = { ...r, memo: undefined, conflict: undefined, memoValue: undefined };
  for (const [k, v] of Object.entries(over)) out[k] = { ...out[k], ...v };
  return out;
}

/* The four test homes and their voice memo scripts */
const SCRIPT_01 =
  "Four residents, 150 square metres of heated living space, annual consumption of 4,500 kWh of electricity and 14,000 kWh of gas. " +
  "Electric vehicle planned next year. Underfloor heating downstairs, radiators upstairs, cold bedrooms in winter. " +
  "Customer wants hidden solar panels, heat pump behind the house, battery backup power and to retain existing radiators.";
const SCRIPT_02 =
  "Two residents, house built in 1975, 180 square metres of heated living space. Annual electricity consumption 5,200 kWh, gas consumption 26,000 kWh. " +
  "Traditional radiators, reported flow temperature around 65 degrees. Basement occasionally damp. " +
  "Customer wants to retain radiators, avoid major electrical renovation and prioritize the heat pump due to budget constraints. Solar and battery installation will follow later.";
const SCRIPT_03 =
  "Three residents, house built around 1905, approximately 210 square metres heated. Annual electricity consumption 6,200 kWh, gas consumption 32,000 kWh. " +
  "Potential heritage protection, shared roof, no visible panels from the street. Neighbours concerned about heat pump noise. " +
  "Damp basement, 65-centimetre doorway. Accurate floor plan unavailable. Customer wants phased installation and future expansion.";
const SCRIPT_04 =
  "Three people live in the house, consuming approximately 5,800 kilowatt-hours of electricity annually. " +
  "The customer says there are no existing solar panels and the roof receives direct sunlight throughout the day without shading. " +
  "The electricity meter is digital and was recently upgraded. The house already has a heat pump. " +
  "The basement is completely dry, spacious and suitable for battery installation.";

export const profiles: Record<string, HomeProfile> = {
  /** 01 Standard household */
  "home-01-mueller": {
    transcript: SCRIPT_01,
    readings: scriptReadings({
      roof_orientation: { value: "S", score: 0.78 },
      occupants: { value: 4, score: 0.95, memo: "Four residents" },
      annual_consumption_kwh: { value: 4500, score: 0.92, memo: "annual consumption of 4,500 kWh of electricity" },
      ev_present: { value: false, score: 0.8, memo: "Electric vehicle planned next year" },
      heat_distribution: { value: "Mixed", score: 0.9, memo: "Underfloor heating downstairs, radiators upstairs" },
      heat_pump_spot: { value: "Behind the house", score: 0.82, memo: "heat pump behind the house", photo: undefined },
      heating_type: { value: "Gas boiler", score: 0.96, memo: "14,000 kWh of gas" },
      existing_pv: { value: false, score: 0.75, memo: "Customer wants hidden solar panels" },
    }),
  },

  /** 02 Legacy household */
  "home-02-weber": {
    transcript: SCRIPT_02,
    readings: scriptReadings({
      main_fuse_a: { value: 50, score: 0.95, photo: { section: "electrical", box: FUSE_BOX, caption: "Main fuse label reads 50A" } },
      free_meter_slots: { value: 0, score: 0.81, photo: { section: "electrical", box: { x: 0.18, y: 0.66, w: 0.64, h: 0.16 }, caption: "Rail is full, no free slots" } },
      cabinet_upgrade_needed: { value: true, score: 0.7, memo: "avoid major electrical renovation" },
      heating_type: { value: "Gas boiler", score: 0.96, memo: "gas consumption 26,000 kWh" },
      heat_distribution: { value: "Radiators", score: 0.94, memo: "Traditional radiators, reported flow temperature around 65 degrees" },
      battery_space_ok: { value: false, score: 0.7, memo: "Basement occasionally damp" },
      occupants: { value: 2, score: 0.95, memo: "Two residents" },
      annual_consumption_kwh: { value: 5200, score: 0.93, memo: "Annual electricity consumption 5,200 kWh" },
      existing_pv: { value: false, score: 0.8, memo: "Solar and battery installation will follow later" },
    }),
  },

  /** 03 Complex old building */
  "home-03-schneider": {
    transcript: SCRIPT_03,
    readings: scriptReadings({
      usable_roof_area_m2: { value: 30, score: 0.5, memo: "shared roof, no visible panels from the street" },
      heating_type: { value: "Gas boiler", score: 0.96, memo: "gas consumption 32,000 kWh" },
      heat_pump_spot: { value: "To agree with neighbours (noise)", score: 0.55, memo: "Neighbours concerned about heat pump noise" },
      battery_space_ok: { value: false, score: 0.75, memo: "Damp basement, 65-centimetre doorway" },
      occupants: { value: 3, score: 0.95, memo: "Three residents" },
      annual_consumption_kwh: { value: 6200, score: 0.93, memo: "Annual electricity consumption 6,200 kWh" },
      existing_pv: { value: false, score: 0.7, memo: "no visible panels from the street" },
    }),
  },

  /** 04 Wildcard: what the customer said and what was photographed disagree */
  "home-04-fischer": {
    transcript: SCRIPT_04,
    readings: scriptReadings({
      shading: {
        value: "Partial",
        score: 0.5,
        photo: { section: "roof", box: { x: 0, y: 0.22, w: 0.22, h: 0.62 }, caption: "Tree to the west shades the roof edge" },
        memo: "the roof receives direct sunlight throughout the day without shading",
        memoValue: "None",
        conflict: "Memo says no shading, photo shows a tree shading the roof",
      },
      heating_type: {
        value: "Gas boiler",
        score: 0.5,
        photo: { section: "heating", box: PLATE_BOX, caption: "Type plate: GAS CONDENSING" },
        memo: "The house already has a heat pump",
        memoValue: "Heat pump",
        conflict: "Memo says heat pump, photo shows a gas boiler",
      },
      cabinet_upgrade_needed: { value: false, score: 0.85, memo: "The electricity meter is digital and was recently upgraded" },
      existing_pv: { value: false, score: 0.9, memo: "there are no existing solar panels" },
      battery_space_ok: { value: true, score: 0.9, memo: "The basement is completely dry, spacious and suitable for battery installation" },
      occupants: { value: 3, score: 0.95, memo: "Three people live in the house" },
      annual_consumption_kwh: { value: 5800, score: 0.92, memo: "approximately 5,800 kilowatt-hours of electricity annually" },
    }),
  },

  /** Default profile for any home created in the demo */
  default: { transcript: baseTranscript, readings: baseReadings },

  "home-lindqvist": {
    transcript: baseTranscript + " They want a wallbox for the new car, carport is maybe nine metres from the cabinet.",
    readings: withOverrides({ ev_present: { value: true, score: 0.88, memo: "they want a wallbox for the new car" } }),
  },
};

export function profileFor(surveyId: string): HomeProfile {
  return profiles[surveyId] ?? profiles.default;
}
