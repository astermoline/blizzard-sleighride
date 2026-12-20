import {
  GRID_DISTANCE,
  GRID_SIZE,
  MODULE_ID,
  SCENE_HEIGHT,
  SCENE_WIDTH,
  SEAT_DEFINITIONS,
  SLEIGH_GEOMETRY,
  STAGES,
  defaultConveyorState,
  defaultEncounterState,
  getStageEnvironmentSpec,
  laneToCol,
  resolveWeatherEffectId
} from "./constants.js";
import { getArtPath } from "./settings.js";
import {
  computeLaneShiftBatch,
  computeVehicleTileLayout,
  getSceneRectOffset,
  getSeatGridPosition,
  isPartyRideableToken,
  isTokenAttachedToSleigh,
  tokenToGridCell
} from "./sleigh-geometry.js";

/**
 * Tracks whether we are currently executing a synchronized sleigh shift so our
 * `updateToken` hook does not misclassify attached passengers as dismounted mid-move.
 */
let _isBatchShifting = false;

export function isBatchShifting() {
  return _isBatchShifting;
}

/**
 * Read merged encounter flag state from a scene.
 */
export function getEncounterState(scene) {
  return foundry.utils.mergeObject(
    defaultEncounterState(),
    scene?.getFlag(MODULE_ID, "encounter") ?? {},
    { inplace: false }
  );
}

/**
 * Read merged conveyor flag state from a scene.
 */
export function getConveyorState(scene) {
  return foundry.utils.mergeObject(
    defaultConveyorState(),
    scene?.getFlag(MODULE_ID, "conveyor") ?? {},
    { inplace: false }
  );
}

/**
 * Create a fresh 25x25 (2500x2500 px, 100px grid, 5ft/sq) Blizzard Sleighride scene
 * configured for Foundry VTT v14 with the Sleigh Tile and Base 6 non-blocking Reindeer
 * Harness Tiles already deployed in Lane 3 (Cols 10-14).
 */
export async function createEncounterScene(name = "Blizzard Sleighride — Stationary Treadmill") {
  const outriderPlacement = game.settings.get(MODULE_ID, "outriderDefaultPlacement") ?? "sideRunners";
  const showLaneDividers = game.settings.get(MODULE_ID, "showLaneDividers") ?? true;
  const showWhiteoutMask = game.settings.get(MODULE_ID, "showWhiteoutMask") ?? true;

  const encounter = {
    ...defaultEncounterState(),
    outriderPlacement,
    showLaneDividers,
    showWhiteoutMask
  };
  const conveyor = defaultConveyorState();

  const sceneData = {
    name,
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
    padding: 0,
    backgroundColor: "#0a1024",
    weather: resolveWeatherEffectId(getStageEnvironmentSpec(STAGES.DOCKED).weatherKey),
    grid: {
      type: CONST.GRID_TYPES.SQUARE,
      size: GRID_SIZE,
      distance: GRID_DISTANCE,
      units: "ft",
      alpha: 0.16,
      color: "#a8d8ff"
    },
    tokenVision: false,
    fog: { exploration: false },
    initial: {
      x: SCENE_WIDTH / 2,
      y: 1650,
      scale: 0.48
    },
    flags: {
      [MODULE_ID]: {
        active: true,
        conveyor,
        encounter
      }
    }
  };

  const scene = await Scene.create(sceneData);
  await syncVehicleAndHarnessTiles(scene);
  await scene.activate();
  ui.notifications.info(`Created & activated "${scene.name}" (25×25 grid, 5 lanes, 3 depth bands).`);
  return scene;
}

/**
 * Initialize or convert the currently viewed scene into an active Blizzard Sleighride scene.
 */
export async function activateCurrentSceneAsSleighride(scene = canvas.scene) {
  if (!scene) return createEncounterScene();
  const rawEncounter = scene.getFlag(MODULE_ID, "encounter");
  const encounter = getEncounterState(scene);
  const conveyor = getConveyorState(scene);
  const envSpec = getStageEnvironmentSpec(conveyor.currentStage);
  if (rawEncounter?.environmentSection === undefined) {
    encounter.environmentSection = envSpec.sectionNumber;
    encounter.crosswindPenalty = envSpec.crosswindPenalty;
  }
  await scene.update({
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
    padding: 0,
    weather: resolveWeatherEffectId(envSpec.weatherKey),
    "grid.size": GRID_SIZE,
    "grid.distance": GRID_DISTANCE,
    "grid.units": "ft",
    [`flags.${MODULE_ID}.active`]: true,
    [`flags.${MODULE_ID}.encounter`]: encounter,
    [`flags.${MODULE_ID}.conveyor`]: conveyor
  });
  await syncVehicleAndHarnessTiles(scene);
  return scene;
}

/**
 * Ensure the 3x3 Sleigh Tile (with side-runner extensions) and all currently active
 * Reindeer Harness Tiles exist as NON-BLOCKING locked TileDocuments below the Token Layer.
 */
export async function syncVehicleAndHarnessTiles(scene) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const layout = computeVehicleTileLayout(encounter.laneIndex, encounter.rescued, offset);

  const existingBySlot = new Map();
  for (const tile of scene.tiles) {
    const slotId = tile.getFlag(MODULE_ID, "vehicleSlot");
    if (slotId) existingBySlot.set(slotId, tile);
  }

  const desiredSpecs = [
    {
      slotId: "sleighBody",
      artKey: "sleighBody",
      x: layout.sleigh.x,
      y: layout.sleigh.y,
      width: layout.sleigh.width,
      height: layout.sleigh.height,
      anchorX: layout.sleigh.anchorX,
      anchorY: layout.sleigh.anchorY,
      sort: 15
    },
    ...layout.reindeer.map((r, idx) => ({
      slotId: r.slotId,
      artKey: r.artKey,
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      anchorX: r.anchorX,
      anchorY: r.anchorY,
      sort: 20 + idx
    }))
  ];

  const desiredIds = new Set(desiredSpecs.map((s) => s.slotId));
  const toCreate = [];
  const toUpdate = [];
  const toDelete = [];

  for (const spec of desiredSpecs) {
    const src = getArtPath(spec.artKey);
    const existing = existingBySlot.get(spec.slotId);
    if (!existing) {
      toCreate.push({
        texture: { src },
        x: spec.x,
        y: spec.y,
        width: spec.width,
        height: spec.height,
        anchorX: spec.anchorX,
        anchorY: spec.anchorY,
        elevation: 0,
        sort: spec.sort,
        locked: true,
        overhead: false,
        alpha: 1,
        flags: {
          [MODULE_ID]: {
            isVehicleTile: true,
            vehicleSlot: spec.slotId
          }
        }
      });
    } else {
      const needsUpdate =
        existing.x !== spec.x ||
        existing.y !== spec.y ||
        existing.width !== spec.width ||
        existing.height !== spec.height ||
        (existing.anchorX ?? 0.5) !== spec.anchorX ||
        (existing.anchorY ?? 0.5) !== spec.anchorY ||
        existing.texture?.src !== src ||
        existing.locked !== true;
      if (needsUpdate) {
        toUpdate.push({
          _id: existing.id,
          "texture.src": src,
          x: spec.x,
          y: spec.y,
          width: spec.width,
          height: spec.height,
          anchorX: spec.anchorX,
          anchorY: spec.anchorY,
          elevation: 0,
          sort: spec.sort,
          locked: true
        });
      }
    }
  }

  for (const [slotId, tile] of existingBySlot.entries()) {
    if (!desiredIds.has(slotId)) {
      toDelete.push(tile.id);
    }
  }

  if (toDelete.length) await scene.deleteEmbeddedDocuments("Tile", toDelete);
  if (toCreate.length) await scene.createEmbeddedDocuments("Tile", toCreate);
  if (toUpdate.length) await scene.updateEmbeddedDocuments("Tile", toUpdate);
}

/**
 * Identify tokens eligible to ride on the sleigh (excludes obstacles, mirages, aerial monsters, and corrupted bosses).
 */
export function getPartyRideableTokens(scene) {
  return scene?.tokens?.filter((tok) => isPartyRideableToken(tok)) ?? [];
}

/**
 * Return all party tokens currently located outside the sleigh's Combined Attached Passenger Footprint.
 */
export function getDismountedPartyTokens(scene) {
  if (!scene) return [];
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;
  return getPartyRideableTokens(scene).filter(
    (tok) => !isTokenAttachedToSleigh(tok, encounter.laneIndex, gridSize, offset)
  );
}

/**
 * Reconcile persisted `flags.blizzard-sleighride.dismounted` flags against actual authoritative
 * grid coordinates so tokens left inverted by older versions self-heal cleanly.
 */
export async function syncPartyAttachmentFlags(scene) {
  if (!scene) return 0;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;
  const updates = [];

  for (const tok of getPartyRideableTokens(scene)) {
    const shouldBeDismounted = !isTokenAttachedToSleigh(tok, encounter.laneIndex, gridSize, offset);
    const currentlyDismounted = tok.getFlag(MODULE_ID, "dismounted") === true;
    if (shouldBeDismounted !== currentlyDismounted) {
      updates.push({
        _id: tok.id,
        [`flags.${MODULE_ID}.dismounted`]: shouldBeDismounted
      });
    }
  }

  if (updates.length) {
    _isBatchShifting = true;
    try {
      await scene.updateEmbeddedDocuments("Token", updates, { animate: false });
    } finally {
      _isBatchShifting = false;
    }
  }
  return updates.length;
}

/**
 * Shift the Sleigh, all active Reindeer Harness Tiles, and EVERY PC token currently
 * anywhere inside the Combined Attached Passenger Footprint by `deltaLanes` (-2, -1, +1, +2)
 * in synchronized batch updates via `scene.updateEmbeddedDocuments`.
 */
export async function shiftSleighLane(scene, deltaLanes) {
  if (!scene) return null;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const vehicleTiles = scene.tiles.filter((t) => t.getFlag(MODULE_ID, "isVehicleTile") === true);
  const rideableTokens = getPartyRideableTokens(scene);

  const batch = computeLaneShiftBatch({
    currentLane: encounter.laneIndex,
    deltaLanes,
    vehicleTiles,
    passengerTokens: rideableTokens,
    gridSize: scene.grid?.size ?? GRID_SIZE,
    offset
  });

  if (!batch) {
    ui.notifications.warn("Sleigh is already at the outer edge of the 5-lane flight corridor.");
    return null;
  }

  _isBatchShifting = true;
  try {
    // Synchronized batch update of vehicle tiles + attached passengers
    const promises = [];
    if (batch.tileUpdates.length) {
      promises.push(scene.updateEmbeddedDocuments("Tile", batch.tileUpdates));
    }
    if (batch.tokenUpdates.length) {
      promises.push(scene.updateEmbeddedDocuments("Token", batch.tokenUpdates, { animate: true }));
    }
    await Promise.all(promises);

    // Persist new lane index
    await scene.setFlag(MODULE_ID, "encounter", {
      ...encounter,
      laneIndex: batch.targetLane
    });
  } finally {
    _isBatchShifting = false;
  }

  await syncPartyAttachmentFlags(scene);
  return batch;
}

/**
 * Handle a player/GM dragging a token on an active Blizzard Sleighride scene.
 * Automatically toggles `flags.blizzard-sleighride.dismounted` when dragged outside
 * or back inside the Combined Attached Passenger Footprint.
 */
export async function handleTokenPositionChange(tokenDoc, changes = null) {
  if (_isBatchShifting) return;
  if (changes !== null && changes.x === undefined && changes.y === undefined && changes.movement === undefined) return;
  const scene = tokenDoc?.parent;
  if (!scene?.getFlag(MODULE_ID, "active") || !isPartyRideableToken(tokenDoc)) return;

  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;
  const attached = isTokenAttachedToSleigh(tokenDoc, encounter.laneIndex, gridSize, offset, changes);
  const currentlyDismounted = tokenDoc.getFlag(MODULE_ID, "dismounted") === true;

  if (!attached && !currentlyDismounted) {
    await tokenDoc.setFlag(MODULE_ID, "dismounted", true);
    ui.notifications.info(`${tokenDoc.name} dismounted from the sleigh! Safety-tether attached to Milgi's winch.`);
  } else if (attached && currentlyDismounted) {
    await tokenDoc.setFlag(MODULE_ID, "dismounted", false);
    ui.notifications.info(`${tokenDoc.name} is back aboard the sleigh footprint.`);
  }
}

/**
 * Pull all Dismounted PC tokens back aboard their side-runner handhold or assigned seat
 * via Milgi's winch post (`[Winch Outriders Aboard]`).
 */
export async function winchOutridersAboard(scene) {
  if (!scene) return 0;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;
  const baseCol = laneToCol(encounter.laneIndex);

  const dismountedMap = new Map();
  for (const tok of getDismountedPartyTokens(scene)) {
    dismountedMap.set(tok.id, tok);
  }
  for (const tok of getPartyRideableTokens(scene)) {
    if (tok.getFlag(MODULE_ID, "dismounted") === true && !dismountedMap.has(tok.id)) {
      dismountedMap.set(tok.id, tok);
    }
  }
  const dismounted = [...dismountedMap.values()];

  if (!dismounted.length) {
    ui.notifications.info("No dismounted riders are currently on the safety tether.");
    return 0;
  }

  // Track cells occupied by riders already aboard so winched tokens never stack
  const occupiedCells = new Set();
  for (const tok of getPartyRideableTokens(scene)) {
    if (dismountedMap.has(tok.id)) continue;
    if (!isTokenAttachedToSleigh(tok, encounter.laneIndex, gridSize, offset)) continue;
    const { col, row } = tokenToGridCell(tok, gridSize, offset);
    occupiedCells.add(`${col},${row}`);
  }

  const candidateCells = [
    ...["portOutrider", "starboardOutrider"].map((seatId) => ({
      seatId,
      pos: getSeatGridPosition(seatId, encounter.laneIndex, encounter.rescued, encounter.outriderPlacement, offset)
    })),
    { seatId: "portOutrider", pos: { col: baseCol + 0, row: 19, x: offset.offsetX + (baseCol + 0) * gridSize, y: offset.offsetY + 19 * gridSize } },
    { seatId: "starboardOutrider", pos: { col: baseCol + 4, row: 19, x: offset.offsetX + (baseCol + 4) * gridSize, y: offset.offsetY + 19 * gridSize } },
    { seatId: "portOutrider", pos: { col: baseCol + 0, row: 21, x: offset.offsetX + (baseCol + 0) * gridSize, y: offset.offsetY + 21 * gridSize } },
    { seatId: "starboardOutrider", pos: { col: baseCol + 4, row: 21, x: offset.offsetX + (baseCol + 4) * gridSize, y: offset.offsetY + 21 * gridSize } },
    ...["shotgun", "rearHearth", "portMid", "starboardMid", "driver"].map((seatId) => ({
      seatId,
      pos: getSeatGridPosition(seatId, encounter.laneIndex, encounter.rescued, encounter.outriderPlacement, offset)
    })),
    { seatId: "portOutrider", pos: { col: baseCol + 1, row: 17, x: offset.offsetX + (baseCol + 1) * gridSize, y: offset.offsetY + 17 * gridSize } },
    { seatId: "starboardOutrider", pos: { col: baseCol + 3, row: 17, x: offset.offsetX + (baseCol + 3) * gridSize, y: offset.offsetY + 17 * gridSize } }
  ].filter((c) => Boolean(c.pos));

  const updates = [];
  const names = [];

  for (const tok of dismounted) {
    let preferredSeatId = tok.getFlag(MODULE_ID, "seatId");
    if (!preferredSeatId) {
      const lower = (tok.name ?? "").toLowerCase();
      const matched = SEAT_DEFINITIONS.find((s) => s.matchTerms.some((term) => lower.includes(term)));
      preferredSeatId = matched?.id ?? null;
    }

    let chosenSeatId = preferredSeatId;
    let pos = preferredSeatId
      ? getSeatGridPosition(preferredSeatId, encounter.laneIndex, encounter.rescued, encounter.outriderPlacement, offset)
      : null;

    if (!pos || occupiedCells.has(`${pos.col},${pos.row}`)) {
      const open = candidateCells.find((c) => !occupiedCells.has(`${c.pos.col},${c.pos.row}`));
      if (open) {
        chosenSeatId = open.seatId;
        pos = open.pos;
      } else if (!pos) {
        chosenSeatId = "portOutrider";
        pos = getSeatGridPosition(chosenSeatId, encounter.laneIndex, encounter.rescued, encounter.outriderPlacement, offset);
      }
    }

    if (!pos) continue;
    occupiedCells.add(`${pos.col},${pos.row}`);
    updates.push({
      _id: tok.id,
      x: pos.x,
      y: pos.y,
      [`flags.${MODULE_ID}.dismounted`]: false,
      [`flags.${MODULE_ID}.seatId`]: chosenSeatId
    });
    names.push(tok.name);
  }

  _isBatchShifting = true;
  try {
    await scene.updateEmbeddedDocuments("Token", updates, { animate: true });
  } finally {
    _isBatchShifting = false;
  }

  await ChatMessage.create({
    speaker: { alias: "Milgi Bronzehell — Sleigh Winch" },
    content: `
      <div class="blizzard-card blizzard-card--winch">
        <header><i class="fa-solid fa-anchor"></i> <strong>Winch Outriders Aboard!</strong></header>
        <p>Milgi cranks the starboard brass winch drum, reeling <strong>${names.join(", ")}</strong> cleanly back onto the sleigh!</p>
        <p class="blizzard-hint">Optional brace check if under heavy gale: [[/check skill=ath dc=12]] or [[/check skill=acr dc=12]]</p>
      </div>
    `
  });

  return updates.length;
}

/**
 * Auto-seat party tokens into the 5 interior sleigh seats, Viggo's Lookout Mount,
 * and Milo/Noatak's Side-Runner Handholds (or Flank Reindeer based on toggle).
 */
export async function autoSeatPartyTokens(
  scene,
  outriderPlacementOverride = null,
  { includeUnplacedActors = true, silent = false } = {}
) {
  if (!scene) return 0;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const placement = outriderPlacementOverride ?? encounter.outriderPlacement ?? "sideRunners";

  if (placement !== encounter.outriderPlacement) {
    await scene.setFlag(MODULE_ID, "encounter", { ...encounter, outriderPlacement: placement });
  }

  const partyTokens = getPartyRideableTokens(scene);
  const claimedSeatIds = new Set();
  const matchedTokenIds = new Set();
  const updates = [];
  const toCreate = [];

  // Pass 1: Match existing scene tokens to canonical seats by name or existing seatId flag
  for (const seat of SEAT_DEFINITIONS) {
    const match = partyTokens.find((tok) => {
      if (matchedTokenIds.has(tok.id)) return false;
      if (tok.getFlag(MODULE_ID, "seatId") === seat.id) return true;
      const lower = (tok.name ?? "").toLowerCase();
      return seat.matchTerms.some((term) => lower.includes(term));
    });
    if (match) {
      const pos = getSeatGridPosition(seat.id, encounter.laneIndex, encounter.rescued, placement, offset);
      claimedSeatIds.add(seat.id);
      matchedTokenIds.add(match.id);
      updates.push({
        _id: match.id,
        x: pos.x,
        y: pos.y,
        [`flags.${MODULE_ID}.seatId`]: seat.id,
        [`flags.${MODULE_ID}.dismounted`]: false
      });
    }
  }

  // Pass 2: Assign any remaining unmatched scene party tokens to open seats
  for (const tok of partyTokens) {
    if (matchedTokenIds.has(tok.id)) continue;
    const openSeat = SEAT_DEFINITIONS.find((s) => !claimedSeatIds.has(s.id));
    if (!openSeat) break;
    const pos = getSeatGridPosition(openSeat.id, encounter.laneIndex, encounter.rescued, placement, offset);
    claimedSeatIds.add(openSeat.id);
    matchedTokenIds.add(tok.id);
    updates.push({
      _id: tok.id,
      x: pos.x,
      y: pos.y,
      [`flags.${MODULE_ID}.seatId`]: openSeat.id,
      [`flags.${MODULE_ID}.dismounted`]: false
    });
  }

  // Pass 3: If world has player character actors not yet on the scene, place them into remaining matching/open seats
  if (includeUnplacedActors) {
    const placedActorIds = new Set(scene.tokens.map((t) => t.actorId).filter(Boolean));
    const unplacedPCs = game.actors.filter(
      (a) => a.type === "character" && !placedActorIds.has(a.id)
    );
    for (const actor of unplacedPCs) {
      const lower = (actor.name ?? "").toLowerCase();
      let seat = SEAT_DEFINITIONS.find(
        (s) => !claimedSeatIds.has(s.id) && s.matchTerms.some((term) => lower.includes(term))
      );
      if (!seat) {
        seat = SEAT_DEFINITIONS.find((s) => !claimedSeatIds.has(s.id));
      }
      if (!seat) break;
      const pos = getSeatGridPosition(seat.id, encounter.laneIndex, encounter.rescued, placement, offset);
      claimedSeatIds.add(seat.id);
      const proto = await actor.getTokenDocument({
        x: pos.x,
        y: pos.y,
        flags: {
          [MODULE_ID]: {
            seatId: seat.id,
            dismounted: false
          }
        }
      });
      toCreate.push(proto.toObject());
    }
  }

  _isBatchShifting = true;
  try {
    if (updates.length) await scene.updateEmbeddedDocuments("Token", updates, { animate: true });
    if (toCreate.length) await scene.createEmbeddedDocuments("Token", toCreate);
  } finally {
    _isBatchShifting = false;
  }

  const totalSeated = updates.length + toCreate.length;
  if (!silent) {
    const modeLabel = placement === "flankReindeer" ? "Flank Reindeer (Row 17)" : "Side-Runner Handholds (Cols 0 & 4)";
    ui.notifications.info(`Seated ${totalSeated} party token(s) — Outriders: ${modeLabel}.`);
  }
  return totalSeated;
}

/**
 * When Dasher hitches forward at Row 15, automatically advance Viggo (or any token
 * sitting on the Lookout Mount at relCol 1, row 16) forward to Row 15.
 */
export async function advanceLookoutRiderIfSeated(scene) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const baseCol = laneToCol(encounter.laneIndex);
  const oldCol = baseCol + 1;
  const oldRow = 16;
  const gridSize = scene.grid?.size ?? GRID_SIZE;

  const updates = [];
  for (const tok of getPartyRideableTokens(scene)) {
    const { col, row } = tokenToGridCell(tok, gridSize, offset);
    if (col === oldCol && row === oldRow) {
      updates.push({
        _id: tok.id,
        y: offset.offsetY + 15 * gridSize,
        [`flags.${MODULE_ID}.seatId`]: "lookout",
        [`flags.${MODULE_ID}.dismounted`]: false
      });
    }
  }

  if (updates.length) {
    _isBatchShifting = true;
    try {
      await scene.updateEmbeddedDocuments("Token", updates, { animate: true });
    } finally {
      _isBatchShifting = false;
    }
  }
}
