import {
  GRID_SIZE,
  HARNESS_SLOTS,
  LANE_WIDTH_PX,
  MODULE_ID,
  NUM_LANES,
  SEAT_DEFINITIONS,
  SLEIGH_GEOMETRY,
  laneToCol
} from "./constants.js";

/**
 * Read a scene's canvas sceneRect origin offset (0,0 when padding is 0).
 */
export function getSceneRectOffset(scene) {
  const rect = scene?.dimensions?.sceneRect;
  return {
    offsetX: rect?.x ?? 0,
    offsetY: rect?.y ?? 0
  };
}

/**
 * Return a token's authoritative destination pixel coordinates (`changes` -> `_source` -> `x/y`).
 * In Foundry v13/v14, `tokenDoc.x/y` may temporarily reflect the live animated position starting at
 * the origin square during `updateToken`, whereas `_source.x/y` and `changes.x/y` already hold the
 * persisted destination coordinates.
 */
export function getTokenAuthoritativePosition(tokenDoc, changes = null) {
  const x =
    changes?.x !== undefined
      ? changes.x
      : tokenDoc?._source?.x !== undefined
        ? tokenDoc._source.x
        : (tokenDoc?.x ?? 0);
  const y =
    changes?.y !== undefined
      ? changes.y
      : tokenDoc?._source?.y !== undefined
        ? tokenDoc._source.y
        : (tokenDoc?.y ?? 0);
  return { x, y };
}

/**
 * Convert token pixel coordinates into its center grid square (col, row).
 */
export function tokenToGridCell(tokenDoc, gridSize = GRID_SIZE, { offsetX = 0, offsetY = 0 } = {}, changes = null) {
  const { x, y } = getTokenAuthoritativePosition(tokenDoc, changes);
  const wPx = (tokenDoc.width ?? 1) * gridSize;
  const hPx = (tokenDoc.height ?? 1) * gridSize;
  const cx = x - offsetX + wPx / 2;
  const cy = y - offsetY + hPx / 2;
  return {
    col: Math.floor(cx / gridSize),
    row: Math.floor(cy / gridSize)
  };
}

/**
 * Determine whether a token can ride on the sleigh (excludes obstacles, floes, mirages, aerial
 * monsters, and corrupted bosses). Safe in both Foundry and Node test environments.
 */
export function isPartyRideableToken(tok) {
  if (!tok) return false;
  const role = tok.getFlag?.(MODULE_ID, "entityRole") ?? tok.flags?.[MODULE_ID]?.entityRole;
  if (role === "obstacle" || role === "floe" || role === "mirage" || role === "monster" || role === "boss") {
    return false;
  }
  if (tok.actor?.type === "character") return true;
  const friendlyDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1;
  if (tok.disposition === friendlyDisp) return true;
  return Boolean(tok.getFlag?.(MODULE_ID, "seatId") ?? tok.flags?.[MODULE_ID]?.seatId);
}

/**
 * Determine whether a grid cell (col, row) lies inside the Sleigh's Combined
 * Attached Passenger Footprint for the given active laneIndex (0..4):
 *   1. 3x3 Sleigh Body (relCol 1..3, rows 19..21)
 *   2. Outer Side-Runner Handholds (relCol 0 & 4, rows 19..21)
 *   3. Active Reindeer Harness Zone (relCol 1..3, rows 14..18)
 */
export function isCellInAttachedFootprint(col, row, laneIndex) {
  const baseCol = laneToCol(laneIndex);
  const relCol = col - baseCol;

  // Sleigh body (relCol 1..3) + Outer Side-Runner Handholds (relCol 0 & 4) across rows 19..21
  if (
    row >= SLEIGH_GEOMETRY.BODY_MIN_ROW &&
    row <= SLEIGH_GEOMETRY.BODY_MAX_ROW &&
    relCol >= 0 &&
    relCol <= 4
  ) {
    return true;
  }

  // Active Reindeer Harness Zone (relCol 1..3, rows 14..18)
  if (
    row >= SLEIGH_GEOMETRY.HARNESS_MIN_ROW &&
    row <= SLEIGH_GEOMETRY.HARNESS_MAX_ROW &&
    relCol >= SLEIGH_GEOMETRY.HARNESS_MIN_REL_COL &&
    relCol <= SLEIGH_GEOMETRY.HARNESS_MAX_REL_COL
  ) {
    return true;
  }

  return false;
}

/**
 * Determine if a token document is currently inside the Attached Passenger Footprint.
 */
export function isTokenAttachedToSleigh(tokenDoc, laneIndex, gridSize = GRID_SIZE, offset = {}, changes = null) {
  const { col, row } = tokenToGridCell(tokenDoc, gridSize, offset, changes);
  return isCellInAttachedFootprint(col, row, laneIndex);
}

/**
 * Check whether a grid cell lies on an outer side-runner outrigger footplate
 * (relCol 0 or 4, rows 19..21).
 */
export function isCellOnSideRunner(col, row, laneIndex) {
  const baseCol = laneToCol(laneIndex);
  const relCol = col - baseCol;
  return (
    row >= SLEIGH_GEOMETRY.BODY_MIN_ROW &&
    row <= SLEIGH_GEOMETRY.BODY_MAX_ROW &&
    (relCol === 0 || relCol === 4)
  );
}

/**
 * Compute target grid coordinates for a named seat given current lane, rescued reindeer,
 * and outrider placement mode ("sideRunners" | "flankReindeer").
 * Returned (x, y) is the top-left corner of the 1x1 grid square (Foundry v14 TokenData stays top-left anchored).
 */
export function getSeatGridPosition(
  seatId,
  laneIndex,
  rescued = {},
  outriderPlacement = "sideRunners",
  { offsetX = 0, offsetY = 0 } = {}
) {
  const seat = SEAT_DEFINITIONS.find((s) => s.id === seatId);
  if (!seat) return null;
  const baseCol = laneToCol(laneIndex);

  if (seat.isOutrider && outriderPlacement === "flankReindeer") {
    const col = baseCol + seat.flankRelCol;
    const row = seat.flankRow;
    return {
      col,
      row,
      x: offsetX + col * GRID_SIZE,
      y: offsetY + row * GRID_SIZE
    };
  }

  // Lookout Mount (Viggo) shifts forward from row 16 -> row 15 when Dasher hitches
  const col = baseCol + seat.relCol;
  const row = seat.id === "lookout" && rescued.dasher ? seat.extendedRow : seat.row;
  return {
    col,
    row,
    x: offsetX + col * GRID_SIZE,
    y: offsetY + row * GRID_SIZE
  };
}

/**
 * Compute pixel coordinates for the Sleigh Tile and all currently active Reindeer Harness Tiles.
 * Foundry VTT v14 uses center-anchored TileDocuments (`anchorX: 0.5, anchorY: 0.5`), so `(x, y)`
 * stores each tile's center point alongside its grid-aligned `topLeftX` / `topLeftY`.
 */
export function computeVehicleTileLayout(laneIndex, rescued = {}, { offsetX = 0, offsetY = 0 } = {}) {
  const baseCol = laneToCol(laneIndex);
  const sleighWidth = SLEIGH_GEOMETRY.TILE_WIDTH_COLS * GRID_SIZE;
  const sleighHeight = SLEIGH_GEOMETRY.TILE_HEIGHT_ROWS * GRID_SIZE;
  const sleighTopLeftX = offsetX + (baseCol + SLEIGH_GEOMETRY.TILE_REL_COL) * GRID_SIZE;
  const sleighTopLeftY = offsetY + SLEIGH_GEOMETRY.TILE_ROW * GRID_SIZE;
  const sleigh = {
    slotId: "sleighBody",
    topLeftX: sleighTopLeftX,
    topLeftY: sleighTopLeftY,
    x: sleighTopLeftX + sleighWidth / 2,
    y: sleighTopLeftY + sleighHeight / 2,
    width: sleighWidth,
    height: sleighHeight,
    anchorX: 0.5,
    anchorY: 0.5
  };

  const reindeer = [];
  for (const slot of HARNESS_SLOTS) {
    if (slot.type === "rescued" && !rescued[slot.id]) continue;
    const topLeftX = offsetX + (baseCol + slot.relCol) * GRID_SIZE;
    const topLeftY = offsetY + slot.row * GRID_SIZE;
    reindeer.push({
      slotId: slot.id,
      name: slot.name,
      artKey: slot.artKey,
      topLeftX,
      topLeftY,
      x: topLeftX + GRID_SIZE / 2,
      y: topLeftY + GRID_SIZE / 2,
      width: GRID_SIZE,
      height: GRID_SIZE,
      anchorX: 0.5,
      anchorY: 0.5
    });
  }

  return { sleigh, reindeer };
}

/**
 * Compute synchronized lane-shift updates for tiles and attached tokens.
 * Returns null if the shift would go out of bounds (lanes 0..4) or is a no-op.
 */
export function computeLaneShiftBatch({
  currentLane,
  deltaLanes,
  vehicleTiles,
  passengerTokens,
  gridSize = GRID_SIZE,
  offset = {}
}) {
  const targetLane = Math.max(0, Math.min(NUM_LANES - 1, currentLane + deltaLanes));
  if (targetLane === currentLane) return null;

  const dx = (targetLane - currentLane) * LANE_WIDTH_PX;
  const tileUpdates = vehicleTiles.map((t) => ({
    _id: t.id ?? t._id,
    x: t.x + dx
  }));

  const tokenUpdates = [];
  const stayedDismounted = [];

  for (const tok of passengerTokens) {
    if (isTokenAttachedToSleigh(tok, currentLane, gridSize, offset)) {
      tokenUpdates.push({
        _id: tok.id ?? tok._id,
        x: getTokenAuthoritativePosition(tok).x + dx,
        [`flags.blizzard-sleighride.dismounted`]: false
      });
    } else {
      stayedDismounted.push(tok.id ?? tok._id);
    }
  }

  return {
    fromLane: currentLane,
    targetLane,
    dx,
    tileUpdates,
    tokenUpdates,
    stayedDismounted
  };
}

/**
 * Count active hitched reindeer (6 base + Dasher + Dancer + Rudolph) and piloting bonus.
 */
export function getReindeerStatus(rescued = {}) {
  const extra =
    (rescued.dasher ? 1 : 0) +
    (rescued.dancer ? 1 : 0) +
    (rescued.rudolph ? 1 : 0);
  const count = 6 + extra;
  const pilotingBonus = extra * 2; // +0, +2, +4, +6
  return {
    count,
    maxCount: 9,
    pilotingBonus,
    hasDasher: Boolean(rescued.dasher),
    hasDancer: Boolean(rescued.dancer),
    hasRudolph: Boolean(rescued.rudolph)
  };
}
