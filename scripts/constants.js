export const MODULE_ID = "blizzard-sleighride";
export const MODULE_VERSION = "0.1.8";

export const SCENE_WIDTH = 2500;
export const SCENE_HEIGHT = 2500;
export const GRID_SIZE = 100;
export const GRID_COLS = 25;
export const GRID_ROWS = 25;
export const GRID_DISTANCE = 5;

export const NUM_LANES = 5;
export const LANE_WIDTH_COLS = 5;
export const LANE_WIDTH_PX = LANE_WIDTH_COLS * GRID_SIZE; // 500 px

export const BANDS = Object.freeze({
  HORIZON: { id: "horizon", label: "Band 1 — Horizon", minRow: 0, maxRow: 5, spawnRow: 1 },
  APPROACH: { id: "approach", label: "Band 2 — Approach / Artillery", minRow: 6, maxRow: 13, targetRow: 8 },
  CONTACT: { id: "contact", label: "Band 3 — Contact & Vehicle", minRow: 14, maxRow: 24, impactRow: 16 }
});

/**
 * 9-Tile Conveyor Sequence & Seam Topology.
 * Heights are in pixels; width is always 2500px.
 */
export const STAGES = Object.freeze({
  DOCKED: "docked",
  TRANSITION_1: "transition1",
  SECTION_1: "section1",
  TRANSITION_2: "transition2",
  SECTION_2: "section2",
  TRANSITION_3: "transition3",
  SECTION_3: "section3",
  TRANSITION_4: "transition4",
  SECTION_4: "section4",
  FINAL_LANDING: "finalLanding"
});

export const CROSSWIND_LEVELS = Object.freeze([
  { penalty: 0, id: "calm", label: "Calm", optionLabel: "Calm (+0)" },
  { penalty: 2, id: "gust", label: "Gust", optionLabel: "Gust (+2 DC)" },
  { penalty: 4, id: "gale", label: "Gale", optionLabel: "Gale (+4 DC)" },
  { penalty: 6, id: "maelstrom", label: "Maelstrom", optionLabel: "Maelstrom (+6 DC)" }
]);

export function getCrosswindMeta(penalty) {
  const num = Number(penalty ?? 0);
  return (
    CROSSWIND_LEVELS.find((lvl) => lvl.penalty === num) ?? {
      penalty: num,
      id: "custom",
      label: "Crosswind",
      optionLabel: `Crosswind (+${num} DC)`
    }
  );
}

export const STAGE_META = Object.freeze({
  [STAGES.DOCKED]: {
    id: STAGES.DOCKED,
    shortLabel: "Docked",
    label: "Docked — Snowglobe Edge",
    tileKey: "transition1",
    height: 2500,
    isLoop: false,
    sectionNumber: 0,
    basePilotDC: 15,
    defaultCrosswind: 0,
    weather: "snow",
    weatherLabel: "Snow",
    defaultSpeed: 0,
    nextTransition: null,
    nextSection: STAGES.SECTION_1,
    requiredReindeer: 6,
    description: "Boarding at the sheared rim of the North Pole Snowglobe."
  },
  [STAGES.TRANSITION_1]: {
    id: STAGES.TRANSITION_1,
    shortLabel: "T1 Launch",
    label: "Transition 1 — Snowglobe Edge",
    tileKey: "transition1",
    height: 2500,
    isLoop: false,
    sectionNumber: 1,
    basePilotDC: 15,
    defaultCrosswind: 0,
    weather: "snow",
    weatherLabel: "Snow",
    defaultSpeed: 190,
    nextSection: STAGES.SECTION_1,
    requiredReindeer: 6,
    description: "Launching off the glass-rimmed cliff into the Endless Void (CR 12)."
  },
  [STAGES.SECTION_1]: {
    id: STAGES.SECTION_1,
    shortLabel: "S1 Void",
    label: "Section 1 — Outer Void",
    tileKey: "section1",
    height: 2500,
    isLoop: true,
    sectionNumber: 1,
    basePilotDC: 15,
    defaultCrosswind: 0,
    weather: "snow",
    weatherLabel: "Snow",
    defaultSpeed: 210,
    nextTransition: STAGES.TRANSITION_2,
    nextSection: STAGES.SECTION_2,
    requiredReindeer: 6,
    gateForNext: { reindeer: "dasher", count: 7, label: "Rescue & hitch Dasher to push into the Gale" },
    description: "CR 12 — Swirling Far Realm auroras and light wisps. Find & rescue Dasher (CR 12)."
  },
  [STAGES.TRANSITION_2]: {
    id: STAGES.TRANSITION_2,
    shortLabel: "T2 Gale",
    label: "Transition 2 — Into Gale",
    tileKey: "transition2",
    height: 1250,
    isLoop: false,
    sectionNumber: 2,
    basePilotDC: 17,
    defaultCrosswind: 2,
    weather: "blizzard",
    weatherLabel: "Blizzard",
    defaultSpeed: 270,
    nextSection: STAGES.SECTION_2,
    requiredReindeer: 7,
    description: "Void haze whips into screaming wind and streaking snow (CR 14)."
  },
  [STAGES.SECTION_2]: {
    id: STAGES.SECTION_2,
    shortLabel: "S2 Gale",
    label: "Section 2 — Gale & Debris",
    tileKey: "section2",
    height: 2500,
    isLoop: true,
    sectionNumber: 2,
    basePilotDC: 17,
    defaultCrosswind: 2,
    weather: "blizzard",
    weatherLabel: "Blizzard",
    defaultSpeed: 280,
    nextTransition: STAGES.TRANSITION_3,
    nextSection: STAGES.SECTION_3,
    requiredReindeer: 7,
    gateForNext: { reindeer: "dancer", count: 8, label: "Rescue & hitch Dancer for heavy-storm dodging" },
    description: "CR 14 — Heavy gale, tumbling ice debris, and Mirror-Hawks. Find & rescue Dancer (CR 13)."
  },
  [STAGES.TRANSITION_3]: {
    id: STAGES.TRANSITION_3,
    shortLabel: "T3 Storm",
    label: "Transition 3 — Into Storm",
    tileKey: "transition3",
    height: 1250,
    isLoop: false,
    sectionNumber: 3,
    basePilotDC: 19,
    defaultCrosswind: 4,
    weather: "blizzard",
    weatherLabel: "Blizzard",
    defaultSpeed: 330,
    nextSection: STAGES.SECTION_3,
    requiredReindeer: 8,
    description: "Dark storm banks swallow the sky in whiteout fog (CR 15)."
  },
  [STAGES.SECTION_3]: {
    id: STAGES.SECTION_3,
    shortLabel: "S3 Storm",
    label: "Section 3 — Heavy Storm",
    tileKey: "section3",
    height: 2500,
    isLoop: true,
    sectionNumber: 3,
    basePilotDC: 19,
    defaultCrosswind: 4,
    weather: "blizzard",
    weatherLabel: "Blizzard",
    defaultSpeed: 350,
    nextTransition: STAGES.TRANSITION_4,
    nextSection: STAGES.SECTION_4,
    requiredReindeer: 8,
    gateForNext: { reindeer: "rudolph", count: 9, label: "Rescue & hitch Rudolph for the Maelstrom Beacon" },
    description: "CR 15 — Dense storm debris, aerial monsters, and deteriorating visibility. Find & rescue Rudolph (CR 15)."
  },
  [STAGES.TRANSITION_4]: {
    id: STAGES.TRANSITION_4,
    shortLabel: "T4 Maelstrom",
    label: "Transition 4 — Into Maelstrom",
    tileKey: "transition4",
    height: 1250,
    isLoop: false,
    sectionNumber: 4,
    basePilotDC: 21,
    defaultCrosswind: 6,
    weather: "rainStorm",
    weatherLabel: "Rain Storm",
    defaultSpeed: 400,
    nextSection: STAGES.SECTION_4,
    requiredReindeer: 9,
    description: "Plunging headlong into the peak blinding whiteout maelstrom (CR 16)."
  },
  [STAGES.SECTION_4]: {
    id: STAGES.SECTION_4,
    shortLabel: "S4 Maelstrom",
    label: "Section 4 — Maelstrom Gauntlet",
    tileKey: "section4",
    height: 2500,
    isLoop: true,
    sectionNumber: 4,
    basePilotDC: 21,
    defaultCrosswind: 6,
    weather: "rainStorm",
    weatherLabel: "Rain Storm",
    defaultSpeed: 420,
    nextTransition: null,
    nextSection: STAGES.FINAL_LANDING,
    requiredReindeer: 9,
    gateForNext: { reindeer: "rudolph", count: 9, label: "Rudolph's Crimson Beacon guides the final approach" },
    description: "CR 16 — Peak storm intensity with massive shards and dual aerial predators; Rudolph's beacon cuts the whiteout."
  },
  [STAGES.FINAL_LANDING]: {
    id: STAGES.FINAL_LANDING,
    shortLabel: "Landing Pad",
    label: "Final Section — Ice Castle Landing Pad",
    tileKey: "finalLanding",
    height: 2500,
    isLoop: false,
    sectionNumber: 5,
    basePilotDC: 15,
    defaultCrosswind: 0,
    weather: "blizzard",
    weatherLabel: "Blizzard",
    defaultSpeed: 220,
    nextTransition: null,
    nextSection: null,
    requiredReindeer: 9,
    description: "Emerging onto the crystal Landing Pad outside the Snow Queen's Ice Castle."
  }
});

export function getStageEnvironmentSpec(stageId) {
  const meta = STAGE_META[stageId] ?? STAGE_META[STAGES.DOCKED];
  const cw = getCrosswindMeta(meta.defaultCrosswind ?? 0);
  return {
    stageId: meta.id,
    sectionNumber: meta.sectionNumber ?? 0,
    crosswindPenalty: cw.penalty,
    crosswindLabel: cw.label,
    weatherKey: meta.weather ?? "snow",
    weatherLabel: meta.weatherLabel ?? "Snow"
  };
}

export function resolveWeatherEffectId(preferredKey, registry = globalThis.CONFIG?.weatherEffects) {
  if (!preferredKey) return "";
  if (!registry || typeof registry !== "object") return preferredKey;
  if (preferredKey in registry) return preferredKey;

  const norm = (s) => String(s ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  const target = norm(preferredKey);
  for (const [key, cfg] of Object.entries(registry)) {
    if (norm(key) === target) return key;
    const rawLabel = typeof cfg?.label === "string" ? cfg.label : "";
    const stripped = rawLabel.replace(/^WEATHER\./i, "");
    const localized = globalThis.game?.i18n?.localize?.(rawLabel) ?? rawLabel;
    if (norm(stripped) === target || norm(localized) === target) return key;
  }
  return "";
}

export function getWeatherDisplayLabel(weatherId, registry = globalThis.CONFIG?.weatherEffects) {
  if (!weatherId) return "Clear";
  const cfg = registry?.[weatherId];
  if (cfg?.label) {
    const loc = globalThis.game?.i18n?.localize?.(cfg.label);
    if (loc && loc !== cfg.label) return loc;
    return cfg.label.replace(/^WEATHER\./i, "");
  }
  const norm = String(weatherId).toLowerCase().replace(/[\s_-]+/g, "");
  if (norm === "snow") return "Snow";
  if (norm === "rainstorm") return "Rain Storm";
  if (norm === "blizzard") return "Blizzard";
  return weatherId;
}

/**
 * Compact 3x3 Sleigh & Harness geometry relative to active lane (laneIndex 0..4, baseCol = laneIndex * 5).
 */
export const SLEIGH_GEOMETRY = Object.freeze({
  // Sleigh visual tile spans 5x3 (relCol 0..4, rows 19..21) so the brass side-runner
  // footplates & handholds at relCol 0 and 4 render crisply flanking the 3x3 body (relCol 1..3).
  TILE_REL_COL: 0,
  TILE_ROW: 19,
  TILE_WIDTH_COLS: 5,
  TILE_HEIGHT_ROWS: 3,

  BODY_MIN_REL_COL: 1,
  BODY_MAX_REL_COL: 3,
  BODY_MIN_ROW: 19,
  BODY_MAX_ROW: 21,

  HARNESS_MIN_REL_COL: 1,
  HARNESS_MAX_REL_COL: 3,
  HARNESS_MIN_ROW: 14,
  HARNESS_MAX_ROW: 18,

  WINCH_REL_COL: 3,
  WINCH_ROW: 19,

  MAX_HULL_HP: 150,
  HULL_AC: 16,
  DAMAGE_THRESHOLD: 10,
  DAMAGED_RUNNER_THRESHOLD: 75
});

/**
 * Canonical party roster & seating assignments inside the 5-square active lane.
 */
export const SEAT_DEFINITIONS = Object.freeze([
  {
    id: "driver",
    name: "Port Front Bench (Driver)",
    defaultCharacter: "Emmet Galloway",
    matchTerms: ["emmet", "galloway"],
    relCol: 1,
    row: 19,
    role: "Driver — Animal Handling, Athletics, or Acrobatics piloting checks"
  },
  {
    id: "shotgun",
    name: "Starboard Front Bench (Shotgun / Winch)",
    defaultCharacter: "Milgi Bronzehell",
    matchTerms: ["milgi", "bronzehell"],
    relCol: 3,
    row: 19,
    role: "Vanguard defense, winch anchor, Strength assist"
  },
  {
    id: "portMid",
    name: "Port Mid Bench (Artillery)",
    defaultCharacter: "Kenia",
    matchTerms: ["kenia"],
    relCol: 1,
    row: 20,
    role: "Eldritch Blast / Shatter obstacle clearing"
  },
  {
    id: "starboardMid",
    name: "Starboard Mid Bench (Storm Control)",
    defaultCharacter: "Brynnar",
    matchTerms: ["brynnar"],
    relCol: 3,
    row: 20,
    role: "Evocation / wind & runner-frost control"
  },
  {
    id: "rearHearth",
    name: "Rear Hearth-Bench (Purifier & Medic)",
    defaultCharacter: "Hilti",
    matchTerms: ["hilti"],
    relCol: 2,
    row: 21,
    role: "Hearth wards, Calm Emotions / Restoration / splinter removal"
  },
  {
    id: "lookout",
    name: "Lookout Mount (Reindeer Rider)",
    defaultCharacter: "Viggo",
    matchTerms: ["viggo"],
    relCol: 1,
    row: 16,
    extendedRow: 15,
    role: "60-ft Truesight directly into the Horizon Zone"
  },
  {
    id: "portOutrider",
    name: "Port Side-Runner Outrider",
    defaultCharacter: "Milo",
    matchTerms: ["milo"],
    relCol: 0,
    row: 20,
    flankRelCol: 1,
    flankRow: 17,
    isOutrider: true,
    role: "Port outrigger boarding platform — lassos, skirmishes, leaps onto floes"
  },
  {
    id: "starboardOutrider",
    name: "Starboard Side-Runner Outrider",
    defaultCharacter: "Noatak",
    matchTerms: ["noatak"],
    relCol: 4,
    row: 20,
    flankRelCol: 3,
    flankRow: 17,
    isOutrider: true,
    role: "Vaults onto ice floes, grapples/stuns corrupted stags"
  }
]);

/**
 * Reindeer Harness Slot layout relative to active lane (rows 14..18, relCol 1..3).
 */
export const HARNESS_SLOTS = Object.freeze([
  // Base 6 Reindeer (3 pairs across rows 16, 17, 18)
  { id: "base_r18_l", name: "Prancer", relCol: 1, row: 18, type: "base", artKey: "reindeerBase" },
  { id: "base_r18_r", name: "Vixen", relCol: 3, row: 18, type: "base", artKey: "reindeerBase" },
  { id: "base_r17_l", name: "Comet (Flank Saddle)", relCol: 1, row: 17, type: "base", artKey: "reindeerFlank" },
  { id: "base_r17_r", name: "Cupid (Flank Saddle)", relCol: 3, row: 17, type: "base", artKey: "reindeerFlank" },
  { id: "base_r16_l", name: "Donner (Lookout Mount)", relCol: 1, row: 16, type: "base", artKey: "reindeerFlank" },
  { id: "base_r16_r", name: "Blitzen", relCol: 3, row: 16, type: "base", artKey: "reindeerBase" },
  // Rescued Reindeer (hitched progressively)
  { id: "dasher", name: "Dasher", relCol: 1, row: 15, type: "rescued", artKey: "reindeerDasher" },
  { id: "dancer", name: "Dancer", relCol: 3, row: 15, type: "rescued", artKey: "reindeerDancer" },
  { id: "rudolph", name: "Rudolph", relCol: 2, row: 14, type: "rescued", artKey: "reindeerRudolph" }
]);

export const DEFAULT_ART_PATHS = Object.freeze({
  transition1: `modules/${MODULE_ID}/assets/bg/transition-1-snowglobe-edge.png`,
  section1: `modules/${MODULE_ID}/assets/bg/section-1-outer-void.png`,
  transition2: `modules/${MODULE_ID}/assets/bg/transition-2-into-gale.png`,
  section2: `modules/${MODULE_ID}/assets/bg/section-2-gale-debris.png`,
  transition3: `modules/${MODULE_ID}/assets/bg/transition-3-into-storm.png`,
  section3: `modules/${MODULE_ID}/assets/bg/section-3-heavy-storm.png`,
  transition4: `modules/${MODULE_ID}/assets/bg/transition-4-into-maelstrom.png`,
  section4: `modules/${MODULE_ID}/assets/bg/section-4-maelstrom-gauntlet.png`,
  finalLanding: `modules/${MODULE_ID}/assets/bg/final-section-landing-pad-v2.png`,

  sleighBody: `modules/${MODULE_ID}/assets/vehicle/sleigh-compact-5seat-v2.png`,
  reindeerBase: `modules/${MODULE_ID}/assets/vehicle/reindeer-base-v2.png`,
  reindeerFlank: `modules/${MODULE_ID}/assets/vehicle/reindeer-flank-saddle-v2.png`,
  reindeerDasher: `modules/${MODULE_ID}/assets/vehicle/reindeer-dasher-v2.png`,
  reindeerDancer: `modules/${MODULE_ID}/assets/vehicle/reindeer-dancer-v2.png`,
  reindeerRudolph: `modules/${MODULE_ID}/assets/vehicle/reindeer-rudolph-v2.png`,

  corruptedDasher: `modules/${MODULE_ID}/assets/tokens/corrupted-dasher.png`,
  corruptedDancer: `modules/${MODULE_ID}/assets/tokens/corrupted-dancer.png`,
  corruptedRudolph: `modules/${MODULE_ID}/assets/tokens/corrupted-rudolph.png`,

  crackedIceberg: `modules/${MODULE_ID}/assets/obstacles/cracked-iceberg.png`,
  massiveIceShard: `modules/${MODULE_ID}/assets/obstacles/massive-ice-shard.png`,
  driftingIceFloe: `modules/${MODULE_ID}/assets/obstacles/drifting-ice-floe.png`,
  illusoryIceWall: `modules/${MODULE_ID}/assets/obstacles/illusory-ice-wall.png`,
  cloakedObsidianSpire: `modules/${MODULE_ID}/assets/obstacles/cloaked-obsidian-spire.png`,

  frostPeryton: `modules/${MODULE_ID}/assets/tokens/frost-winged-peryton.png`,
  mirrorHawk: `modules/${MODULE_ID}/assets/tokens/mirror-hawk.png`
});

export function defaultConveyorState() {
  return {
    currentStage: STAGES.DOCKED,
    queuedNextStage: null,
    anchorScrollY: 0,
    anchorTimestamp: Date.now(),
    speedPxPerSec: 0,
    transitionCycleAnchor: null,
    landed: false
  };
}

export function defaultEncounterState() {
  return {
    laneIndex: 2, // Lane 3 (Cols 10-14)
    hullHp: SLEIGH_GEOMETRY.MAX_HULL_HP,
    maxHullHp: SLEIGH_GEOMETRY.MAX_HULL_HP,
    crosswindPenalty: 0,
    environmentSection: 0,
    rescued: {
      dasher: false,
      dancer: false,
      rudolph: false
    },
    maneuversUsedThisRound: {
      afterburner: false,
      barrelRoll: false,
      crimsonBeacon: false
    },
    truesightRevealed: false,
    forceGateOverride: false,
    showLaneDividers: true,
    showWhiteoutMask: true,
    patchCount: 0,
    outriderPlacement: "sideRunners"
  };
}

export function laneToCol(laneIndex) {
  return Math.max(0, Math.min(NUM_LANES - 1, laneIndex)) * LANE_WIDTH_COLS;
}

export function colToLane(col) {
  return Math.max(0, Math.min(NUM_LANES - 1, Math.floor(col / LANE_WIDTH_COLS)));
}
