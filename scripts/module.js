import { MODULE_ID, MODULE_VERSION, STAGES } from "./constants.js";
import { BlizzardConveyorLayer } from "./conveyor-layer.js";
import { evaluateConveyorFrame } from "./conveyor-math.js";
import { BlizzardDirectorHUD } from "./director-hud.js";
import {
  advanceNextPatch,
  applyStageEnvironment,
  ensureEncounterActors,
  handleActorHpChange,
  hitchRescuedReindeer,
  postPilotCheckCard,
  resetEncounterToBeginning,
  spawnEncounterEntity,
  triggerReindeerManeuver,
  triggerViggoTruesight
} from "./encounter-engine.js";
import { registerSettings } from "./settings.js";
import {
  activateCurrentSceneAsSleighride,
  autoSeatPartyTokens,
  createEncounterScene,
  getConveyorState,
  getEncounterState,
  handleTokenPositionChange,
  shiftSleighLane,
  syncPartyAttachmentFlags,
  syncVehicleAndHarnessTiles,
  winchOutridersAboard
} from "./sleigh-controller.js";

/** @type {BlizzardConveyorLayer | null} */
let activeConveyorLayer = null;

/** @type {BlizzardDirectorHUD | null} */
let directorHud = null;

function getDirectorHud() {
  if (!directorHud) {
    directorHud = new BlizzardDirectorHUD();
  }
  return directorHud;
}

function rerenderHudIfOpen() {
  if (directorHud?.rendered) {
    directorHud.render();
  }
}

async function mountConveyorForScene(scene) {
  unmountConveyor();
  if (!scene?.getFlag(MODULE_ID, "active")) return;

  activeConveyorLayer = new BlizzardConveyorLayer(scene);
  await activeConveyorLayer.mount();
}

function unmountConveyor() {
  if (activeConveyorLayer) {
    activeConveyorLayer.destroy();
    activeConveyorLayer = null;
  }
}

/* -------------------------------------------------------------------------- */
/* Foundry VTT v14 Lifecycle Hooks                                            */
/* -------------------------------------------------------------------------- */

Hooks.once("init", () => {
  registerSettings(async (kind) => {
    if (!activeConveyorLayer) return;
    if (kind === "art") {
      await activeConveyorLayer.reloadTextures();
      if (game.user?.isGM && canvas.scene?.getFlag(MODULE_ID, "active")) {
        await syncVehicleAndHarnessTiles(canvas.scene);
      }
    } else {
      activeConveyorLayer.redrawStaticOverlays();
    }
  });

  // Expose a clean public API for macros & GM debugging
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      openHUD: () => {
        if (!game.user?.isGM) return ui.notifications.warn("Only the GM can open the Blizzard Sleighride Director HUD.");
        getDirectorHud().render({ force: true });
      },
      createEncounterScene,
      activateCurrentSceneAsSleighride,
      ensureEncounterActors,
      syncVehicleAndHarnessTiles,
      shiftSleighLane,
      autoSeatPartyTokens,
      winchOutridersAboard,
      advanceNextPatch,
      triggerViggoTruesight,
      hitchRescuedReindeer,
      triggerReindeerManeuver,
      postPilotCheckCard,
      resetEncounterToBeginning,
      spawnEncounterEntity
    };
  }
});

Hooks.once("ready", () => {
  const installedVersion = game.modules.get(MODULE_ID)?.version;
  console.log(
    `${MODULE_ID} | Loaded JS v${MODULE_VERSION} (manifest v${installedVersion}) on Foundry v${game.version} / dnd5e v${game.system.version}`
  );
  if (installedVersion && installedVersion !== MODULE_VERSION) {
    ui.notifications?.warn(
      `Blizzard Sleighride: Browser cache loaded older scripts (v${MODULE_VERSION}) while v${installedVersion} is installed. Press Ctrl+Shift+R (Cmd+Shift+R) to hard-refresh!`,
      { permanent: true }
    );
  }
  if (game.user?.isGM && canvas.scene?.getFlag(MODULE_ID, "active")) {
    getDirectorHud().render({ force: true });
  }
});

/**
 * Mount BlizzardConveyorLayer ONLY on scenes flagged with `active === true`.
 */
Hooks.on("canvasReady", async (canvasInstance) => {
  const scene = canvasInstance?.scene ?? canvas.scene;
  if (game.user?.isGM && scene?.getFlag(MODULE_ID, "active")) {
    const conveyor = getConveyorState(scene);
    const encounter = getEncounterState(scene);
    if ((conveyor.landed || conveyor.currentStage === STAGES.FINAL_LANDING) && encounter.laneIndex !== 2) {
      await shiftSleighLane(scene, 2 - encounter.laneIndex);
    }
    const effectiveStage = evaluateConveyorFrame(conveyor, Date.now()).effectiveStage ?? conveyor.currentStage;
    await applyStageEnvironment(scene, effectiveStage, { silent: true });
    await syncVehicleAndHarnessTiles(scene);
    await syncPartyAttachmentFlags(scene);
    await ensureEncounterActors(scene);
  }
  await mountConveyorForScene(scene);
  if (game.user?.isGM && scene?.getFlag(MODULE_ID, "active")) {
    getDirectorHud().render({ force: true });
  } else {
    rerenderHudIfOpen();
  }
});

/**
 * Cleanly dispose PIXI containers, sprites, masks, and tickers on canvasTearDown.
 */
Hooks.on("canvasTearDown", () => {
  unmountConveyor();
});

/**
 * React to scene flag changes across all connected clients (conveyor state, lane shifts,
 * fog toggles, rescued reindeer, hull HP).
 */
Hooks.on("updateScene", async (scene, changes) => {
  if (scene.id !== canvas.scene?.id) return;
  const modFlags = foundry.utils.getProperty(changes, `flags.${MODULE_ID}`);
  if (!modFlags && changes.weather === undefined) return;

  const isActive = scene.getFlag(MODULE_ID, "active") === true;
  if (isActive && !activeConveyorLayer) {
    await mountConveyorForScene(scene);
  } else if (!isActive && activeConveyorLayer) {
    unmountConveyor();
  } else if (activeConveyorLayer) {
    activeConveyorLayer.redrawStaticOverlays();
  }
  rerenderHudIfOpen();
});

/**
 * Automatic Dismount Detection + live safety tether refresh when tokens move.
 */
Hooks.on("updateToken", async (tokenDoc, changes, options, userId) => {
  if (tokenDoc.parent?.id !== canvas.scene?.id) return;
  if (!tokenDoc.parent?.getFlag(MODULE_ID, "active")) return;

  if (game.user?.isGM) {
    await handleTokenPositionChange(tokenDoc, changes);
  }
  activeConveyorLayer?.redrawStaticOverlays();
  rerenderHudIfOpen();
});

Hooks.on("moveToken", async (tokenDoc) => {
  if (tokenDoc.parent?.id !== canvas.scene?.id) return;
  if (!tokenDoc.parent?.getFlag(MODULE_ID, "active")) return;

  if (game.user?.isGM) {
    await handleTokenPositionChange(tokenDoc, null);
  }
  activeConveyorLayer?.redrawStaticOverlays();
  rerenderHudIfOpen();
});

Hooks.on("createToken", async (tokenDoc) => {
  if (tokenDoc.parent?.id !== canvas.scene?.id) return;
  if (game.user?.isGM && tokenDoc.parent?.getFlag(MODULE_ID, "active")) {
    await handleTokenPositionChange(tokenDoc, null);
  }
  activeConveyorLayer?.redrawStaticOverlays();
  rerenderHudIfOpen();
});

Hooks.on("deleteToken", (tokenDoc) => {
  if (tokenDoc.parent?.id !== canvas.scene?.id) return;
  activeConveyorLayer?.redrawStaticOverlays();
  rerenderHudIfOpen();
});

/**
 * Automatic 0 HP shatter for Cracked Iceberg / Massive Ice Shard / Cloaked Obsidian Spire,
 * and non-lethal purification prompt for Corrupted Reindeer bosses.
 */
Hooks.on("updateActor", async (actor, changes) => {
  if (!game.user?.isGM) return;
  await handleActorHpChange(actor, changes);
});

Hooks.on("blizzardSleighrideStageChanged", async (scene, effectiveStage) => {
  if (game.user?.isGM && scene?.id === canvas.scene?.id && scene?.getFlag(MODULE_ID, "active")) {
    await applyStageEnvironment(scene, effectiveStage);
  }
  rerenderHudIfOpen();
});

/**
 * Foundry VTT v14 Scene Controls button (Record-based controls & tools with onChange).
 */
Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user?.isGM) return;
  const tokenControls = controls?.tokens;
  if (!tokenControls?.tools) return;

  tokenControls.tools.blizzardSleighrideHud = {
    name: "blizzardSleighrideHud",
    title: "BLIZZARD.ControlTitle",
    icon: "fa-solid fa-sleigh",
    order: Object.keys(tokenControls.tools).length,
    button: true,
    visible: game.user.isGM,
    onChange: () => {
      const hud = getDirectorHud();
      if (hud.rendered) {
        hud.close();
      } else {
        hud.render({ force: true });
      }
    }
  };
});
