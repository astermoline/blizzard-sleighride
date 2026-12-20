import { DEFAULT_ART_PATHS, MODULE_ID } from "./constants.js";

const ART_SETTING_KEYS = Object.keys(DEFAULT_ART_PATHS);

/**
 * Register all Blizzard Sleighride v14 module settings, including filePicker: "image"
 * overrides for all 9 conveyor tiles and vehicle/token/obstacle assets.
 */
export function registerSettings(onArtOrDisplayChanged) {
  game.settings.register(MODULE_ID, "outriderDefaultPlacement", {
    name: "BLIZZARD.Settings.OutriderDefaultPlacement.Name",
    hint: "BLIZZARD.Settings.OutriderDefaultPlacement.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      sideRunners: "BLIZZARD.Settings.OutriderPlacement.SideRunners",
      flankReindeer: "BLIZZARD.Settings.OutriderPlacement.FlankReindeer"
    },
    default: "sideRunners"
  });

  game.settings.register(MODULE_ID, "showLaneDividers", {
    name: "BLIZZARD.Settings.ShowLaneDividers.Name",
    hint: "BLIZZARD.Settings.ShowLaneDividers.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => onArtOrDisplayChanged?.("display")
  });

  game.settings.register(MODULE_ID, "showWhiteoutMask", {
    name: "BLIZZARD.Settings.ShowWhiteoutMask.Name",
    hint: "BLIZZARD.Settings.ShowWhiteoutMask.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => onArtOrDisplayChanged?.("display")
  });

  game.settings.register(MODULE_ID, "defaultScrollSpeed", {
    name: "BLIZZARD.Settings.DefaultScrollSpeed.Name",
    hint: "BLIZZARD.Settings.DefaultScrollSpeed.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 60, max: 600, step: 10 },
    default: 210
  });

  for (const key of ART_SETTING_KEYS) {
    game.settings.register(MODULE_ID, `art_${key}`, {
      name: `BLIZZARD.Settings.Art.${key}.Name`,
      hint: `BLIZZARD.Settings.Art.${key}.Hint`,
      scope: "world",
      config: true,
      type: String,
      filePicker: "image",
      default: DEFAULT_ART_PATHS[key],
      onChange: () => onArtOrDisplayChanged?.("art", key)
    });
  }
}

/**
 * Resolve an art asset path from module settings with fallback to bundled default.
 */
export function getArtPath(key) {
  try {
    const val = game.settings.get(MODULE_ID, `art_${key}`);
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  } catch {
    // Setting not registered yet (e.g. unit test environment)
  }
  return DEFAULT_ART_PATHS[key] ?? "";
}
