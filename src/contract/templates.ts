/**
 * Survey templates. The UI renders sections and fields ONLY from these
 * objects, so a home with different fields (the 19:45 wildcard) needs a new
 * template, not new screens. In production the back end owns these and
 * returns them embedded in each Survey.
 */
import type { SurveyTemplate } from "./schemas";

export const coreTemplate: SurveyTemplate = {
  id: "core-v1",
  name: "Core site survey",
  sections: [
    { key: "roof", label: "Roof", photoHint: "Whole roof face, from the street or garden" },
    { key: "electrical", label: "Electrical", photoLabel: "Meter cabinet", photoHint: "Open meter cabinet with the main fuse visible" },
    { key: "heating", label: "Heating", photoHint: "Boiler or heat source with its type plate" },
    { key: "spaces", label: "Spaces", photoLabel: "Space", photoHint: "Where a battery or heat pump could go" },
    { key: "household", label: "Household", photoLabel: "Other", photoHint: "Anything else: bills, EV, garage" },
  ],
  fields: [
    { key: "roof_type", section: "roof", label: "Roof type", type: "enum", options: ["Gable", "Hip", "Flat", "Shed", "Mansard"], required: true },
    { key: "roof_covering", section: "roof", label: "Covering", type: "enum", options: ["Concrete tile", "Clay tile", "Slate", "Metal", "Bitumen"], required: true },
    { key: "roof_orientation", section: "roof", label: "Main orientation", type: "enum", options: ["S", "SE", "SW", "E", "W", "E-W", "N"], required: true },
    { key: "roof_tilt_deg", section: "roof", label: "Tilt", type: "number", unit: "°", required: true },
    { key: "usable_roof_area_m2", section: "roof", label: "Usable area", type: "number", unit: "m²", required: true },
    { key: "shading", section: "roof", label: "Shading", type: "enum", options: ["None", "Partial", "Heavy"], required: true },

    { key: "main_fuse_a", section: "electrical", label: "Main fuse", type: "number", unit: "A", required: true, hint: "Photograph the main fuse rating" },
    { key: "grid_connection", section: "electrical", label: "Grid connection", type: "enum", options: ["Single-phase", "Three-phase"], required: true },
    { key: "free_meter_slots", section: "electrical", label: "Free slots in cabinet", type: "number", required: true },
    { key: "cabinet_upgrade_needed", section: "electrical", label: "Cabinet upgrade needed", type: "boolean", required: true },
    { key: "existing_pv", section: "electrical", label: "Existing PV", type: "boolean", required: false },

    { key: "heating_type", section: "heating", label: "Heating type", type: "enum", options: ["Gas boiler", "Oil boiler", "Heat pump", "District heating", "Electric"], required: true },
    { key: "heating_age_years", section: "heating", label: "Heating age", type: "number", unit: "yrs", required: true },
    { key: "heat_distribution", section: "heating", label: "Heat distribution", type: "enum", options: ["Radiators", "Underfloor", "Mixed"], required: true },
    { key: "hot_water", section: "heating", label: "Hot water", type: "enum", options: ["Combined with heating", "Separate tank", "Instantaneous"], required: false },

    { key: "battery_location", section: "spaces", label: "Battery location", type: "text", required: true },
    { key: "battery_space_ok", section: "spaces", label: "Battery space OK", type: "boolean", required: true },
    { key: "heat_pump_spot", section: "spaces", label: "Heat pump outdoor spot", type: "text", required: true },
    { key: "cable_route_m", section: "spaces", label: "Cable route length", type: "number", unit: "m", required: false },

    { key: "occupants", section: "household", label: "Occupants", type: "number", required: true },
    { key: "annual_consumption_kwh", section: "household", label: "Annual consumption", type: "number", unit: "kWh", required: true },
    { key: "ev_present", section: "household", label: "Electric car", type: "boolean", required: false },
  ],
};

/**
 * Example of the wildcard: a home that also needs a wallbox section.
 * Same screens, extra config.
 */
export const wallboxTemplate: SurveyTemplate = {
  ...coreTemplate,
  id: "core-v2-wallbox",
  name: "Core survey + wallbox",
  sections: [
    ...coreTemplate.sections,
    { key: "wallbox", label: "Wallbox", photoHint: "Parking spot and the wall where the charger would mount" },
  ],
  fields: [
    ...coreTemplate.fields,
    { key: "wallbox_wanted", section: "wallbox", label: "Wallbox wanted", type: "boolean", required: true },
    { key: "parking_type", section: "wallbox", label: "Parking", type: "enum", options: ["Garage", "Carport", "Driveway", "Street"], required: true },
    { key: "wallbox_cable_m", section: "wallbox", label: "Cable run to parking", type: "number", unit: "m", required: true },
  ],
};

export const templates: Record<string, SurveyTemplate> = {
  [coreTemplate.id]: coreTemplate,
  [wallboxTemplate.id]: wallboxTemplate,
};
