import { SCENE_HEIGHT, STAGE_META, STAGES } from "./constants.js";

export const FINAL_DECEL_DISTANCE = 1100;

/**
 * Evaluate the exact deterministic scrollY, current effective speed, effective stage,
 * and ordered list of visible background tile strips for a given timestamp.
 *
 * Pure function — drives identical frames on all clients with zero DB writes per frame.
 *
 * @param {object} state  Conveyor flag state from scene.flags["blizzard-sleighride"].conveyor
 * @param {number} nowMs  Current wall-clock timestamp in ms (e.g., Date.now())
 * @returns {{
 *   scrollY: number,
 *   effectiveSpeed: number,
 *   effectiveStage: string,
 *   transitionComplete: boolean,
 *   landed: boolean,
 *   strips: Array<{ key: string, tileKey: string, y: number, height: number }>
 * }}
 */
export function evaluateConveyorFrame(state, nowMs = Date.now()) {
  const H = SCENE_HEIGHT;
  const currentStage = state?.currentStage ?? STAGES.DOCKED;

  if (currentStage === STAGES.DOCKED) {
    return {
      scrollY: 0,
      effectiveSpeed: 0,
      effectiveStage: STAGES.DOCKED,
      transitionComplete: false,
      landed: false,
      strips: [{ key: "docked", tileKey: "transition1", y: 0, height: H }]
    };
  }

  if (state?.landed || (currentStage === STAGES.FINAL_LANDING && (state?.speedPxPerSec ?? 0) <= 0)) {
    return {
      scrollY: state?.anchorScrollY ?? 0,
      effectiveSpeed: 0,
      effectiveStage: STAGES.FINAL_LANDING,
      transitionComplete: true,
      landed: true,
      strips: [{ key: "landed", tileKey: "finalLanding", y: 0, height: H }]
    };
  }

  const speed = Math.max(0, Number(state?.speedPxPerSec ?? 0));
  const elapsedSec = Math.max(0, (nowMs - Number(state?.anchorTimestamp ?? nowMs)) / 1000);
  const anchorY = Number(state?.anchorScrollY ?? 0);
  const anchor = state?.transitionCycleAnchor ?? null;

  // --- Case 1: Active transition / launch / landing splice ---
  if (anchor) {
    const spliceStart = Number(anchor.spliceStartScrollY ?? 0);
    const transH = Number(anchor.transitionHeight ?? 0);
    const toStage = anchor.toStage;
    const fromStage = anchor.fromStage;
    const transStage = anchor.transitionStage ?? null;
    const isFinalLanding = toStage === STAGES.FINAL_LANDING;
    const isLaunchFromT1 = fromStage === STAGES.TRANSITION_1 && !transStage;

    // Determine scrollY with optional smooth kinematic deceleration onto Final Landing Pad
    let scrollY = anchorY + elapsedSec * speed;
    let effectiveSpeed = speed;
    let landed = false;

    if (isFinalLanding) {
      const stopScrollY = spliceStart + H; // Where finalLanding.y === 0
      const decelStartY = stopScrollY - FINAL_DECEL_DISTANCE;

      if (anchorY >= stopScrollY) {
        scrollY = stopScrollY;
        effectiveSpeed = 0;
        landed = true;
      } else if (speed > 0 && scrollY > decelStartY) {
        // Compute time spent before entering deceleration zone (if anchorY < decelStartY)
        const distBeforeDecel = Math.max(0, decelStartY - anchorY);
        const tBeforeDecel = distBeforeDecel / speed;
        const tInDecel = Math.max(0, elapsedSec - tBeforeDecel);
        const startDecelY = Math.max(anchorY, decelStartY);
        const remainingDist = Math.max(1, stopScrollY - startDecelY);
        const tToStop = (2 * remainingDist) / speed;

        if (tInDecel >= tToStop) {
          scrollY = stopScrollY;
          effectiveSpeed = 0;
          landed = true;
        } else {
          // Uniform deceleration s(t) = v0 * t - 0.5 * (v0 / tToStop) * t^2
          const sDecel = speed * tInDecel - 0.5 * (speed / tToStop) * tInDecel * tInDecel;
          scrollY = Math.min(stopScrollY, startDecelY + sDecel);
          effectiveSpeed = Math.max(0, speed * (1 - tInDecel / tToStop));
        }
      }
    }

    const delta = scrollY - spliceStart;

    // Special case: Initial launch off Transition 1 (Snowglobe Edge) into Section 1
    if (isLaunchFromT1) {
      if (delta >= H) {
        // Transition 1 has cleared the bottom edge; continue endless Section 1 leapfrog
        const loopScroll = delta - H;
        return {
          scrollY,
          effectiveSpeed,
          effectiveStage: toStage,
          transitionComplete: true,
          landed: false,
          strips: buildLeapfrogStrips(toStage, loopScroll)
        };
      }
      // Transition 1 scrolling down from y=0 to y=2500, Section 1 trailing directly above
      const t1Y = Math.round(delta);
      const s1A_Y = t1Y - H + 1; // 1px overlap guard
      const strips = [
        { key: "launch_from", tileKey: STAGE_META[fromStage].tileKey, y: t1Y, height: H },
        { key: "launch_toA", tileKey: STAGE_META[toStage].tileKey, y: s1A_Y, height: H }
      ];
      return {
        scrollY,
        effectiveSpeed,
        effectiveStage: delta < H * 0.55 ? STAGES.TRANSITION_1 : toStage,
        transitionComplete: false,
        landed: false,
        strips
      };
    }

    // Final Landing Pad stop: finalLanding sits directly above Section 4 Upper Strip
    if (isFinalLanding) {
      if (landed || delta >= H) {
        return {
          scrollY: spliceStart + H,
          effectiveSpeed: 0,
          effectiveStage: STAGES.FINAL_LANDING,
          transitionComplete: true,
          landed: true,
          strips: [{ key: "landed", tileKey: "finalLanding", y: 0, height: H }]
        };
      }
      // Build exact stack with 1px overlap guard:
      // fromLower at delta + H, fromUpper at delta, finalLanding at delta - H
      const strips = [];
      const fromUpperY = Math.round(delta);
      const fromLowerY = fromUpperY + H - 1;
      const finalY = fromUpperY - H + 1;
      const fromTileKey = STAGE_META[fromStage].tileKey;

      if (fromLowerY < H && fromLowerY + H > 0) {
        strips.push({ key: "splice_fromLower", tileKey: fromTileKey, y: fromLowerY, height: H });
      }
      if (fromUpperY < H && fromUpperY + H > 0) {
        strips.push({ key: "splice_fromUpper", tileKey: fromTileKey, y: fromUpperY, height: H });
      }
      if (finalY < H && finalY + H > 0) {
        strips.push({ key: "splice_final", tileKey: "finalLanding", y: finalY, height: H });
      }

      return {
        scrollY,
        effectiveSpeed,
        effectiveStage: delta > H * 0.35 ? STAGES.FINAL_LANDING : fromStage,
        transitionComplete: false,
        landed: false,
        strips
      };
    }

    // Standard Section N -> Transition N+1 -> Section N+1 splice
    const completeDelta = H + transH;
    if (delta >= completeDelta) {
      // Transition N+1 has cleared y >= 2500 -> seamless Section N+1 endless leapfrog
      const loopScroll = delta - completeDelta;
      return {
        scrollY,
        effectiveSpeed,
        effectiveStage: toStage,
        transitionComplete: true,
        landed: false,
        strips: buildLeapfrogStrips(toStage, loopScroll)
      };
    }

    const fromTileKey = STAGE_META[fromStage].tileKey;
    const transTileKey = transStage ? STAGE_META[transStage].tileKey : null;
    const toTileKey = STAGE_META[toStage].tileKey;

    const fromUpperY = Math.round(delta);
    const fromLowerY = fromUpperY + H - 1;
    const transY = fromUpperY - transH + 1;
    const toAY = transY - H + 1;
    const toBY = toAY - H + 1;

    const strips = [];
    if (fromLowerY < H && fromLowerY + H > 0) {
      strips.push({ key: "splice_fromLower", tileKey: fromTileKey, y: fromLowerY, height: H });
    }
    if (fromUpperY < H && fromUpperY + H > 0) {
      strips.push({ key: "splice_fromUpper", tileKey: fromTileKey, y: fromUpperY, height: H });
    }
    if (transTileKey && transY < H && transY + transH > 0) {
      strips.push({ key: "splice_trans", tileKey: transTileKey, y: transY, height: transH });
    }
    if (toAY < H && toAY + H > 0) {
      strips.push({ key: "splice_toA", tileKey: toTileKey, y: toAY, height: H });
    }
    if (toBY < H && toBY + H > 0) {
      strips.push({ key: "splice_toB", tileKey: toTileKey, y: toBY, height: H });
    }

    let effectiveStage = fromStage;
    if (delta >= transH + H * 0.35) effectiveStage = toStage;
    else if (delta >= 0 && transStage) effectiveStage = transStage;

    return {
      scrollY,
      effectiveSpeed,
      effectiveStage,
      transitionComplete: false,
      landed: false,
      strips
    };
  }

  // --- Case 2: Pure endless dual-strip leapfrog (Section 1..4) ---
  const scrollY = anchorY + elapsedSec * speed;
  return {
    scrollY,
    effectiveSpeed: speed,
    effectiveStage: currentStage,
    transitionComplete: false,
    landed: false,
    strips: buildLeapfrogStrips(currentStage, scrollY)
  };
}

/**
 * Dual-tile leapfrog positioning for a self-looping 2500x2500 section.
 * Uses Math.round and a 1px overlap guard so no subpixel seam line ever appears.
 */
export function buildLeapfrogStrips(stageId, loopScrollY) {
  const H = SCENE_HEIGHT;
  const tileKey = STAGE_META[stageId]?.tileKey ?? "section1";
  const cycleIndex = Math.floor(loopScrollY / H);
  const offset = ((loopScrollY % H) + H) % H;

  const lowerY = Math.round(offset);
  const upperY = lowerY - H + 1; // 1px overlap guard

  // Alternate stripA / stripB roles every cycle to preserve sprite identity during leapfrog
  if (cycleIndex % 2 === 0) {
    return [
      { key: "stripA", tileKey, y: lowerY, height: H },
      { key: "stripB", tileKey, y: upperY, height: H }
    ];
  }
  return [
    { key: "stripB", tileKey, y: lowerY, height: H },
    { key: "stripA", tileKey, y: upperY, height: H }
  ];
}

/**
 * Compute updated conveyor flag state when changing scroll speed without position jump.
 */
export function buildSpeedUpdateState(currentState, newSpeed, nowMs = Date.now()) {
  const frame = evaluateConveyorFrame(currentState, nowMs);
  return {
    ...currentState,
    anchorScrollY: frame.scrollY,
    anchorTimestamp: nowMs,
    speedPxPerSec: Math.max(0, Number(newSpeed))
  };
}

/**
 * Compute updated conveyor flag state when launching from Docked (Transition 1 -> Section 1).
 */
export function buildLaunchState(launchSpeed, nowMs = Date.now()) {
  return {
    currentStage: STAGES.TRANSITION_1,
    queuedNextStage: STAGES.SECTION_1,
    anchorScrollY: 0,
    anchorTimestamp: nowMs,
    speedPxPerSec: Math.max(60, Number(launchSpeed || STAGE_META[STAGES.SECTION_1].defaultSpeed)),
    transitionCycleAnchor: {
      fromStage: STAGES.TRANSITION_1,
      transitionStage: null,
      toStage: STAGES.SECTION_1,
      spliceStartScrollY: 0,
      transitionHeight: 0,
      toStageHeight: SCENE_HEIGHT
    },
    landed: false
  };
}

/**
 * Compute updated conveyor flag state to seamlessly queue the next Transition + Section
 * at the top edge of the current loop cycle (zero visual pop).
 */
export function buildQueuedTransitionState(currentState, nowMs = Date.now()) {
  const frame = evaluateConveyorFrame(currentState, nowMs);

  // If a prior transition just completed, normalize into its loop section first
  let activeStage = frame.transitionComplete ? frame.effectiveStage : currentState.currentStage;
  let scrollY = frame.scrollY;
  if (frame.transitionComplete && currentState.transitionCycleAnchor) {
    const a = currentState.transitionCycleAnchor;
    const isLaunch = a.fromStage === STAGES.TRANSITION_1 && !a.transitionStage;
    const baseOffset = isLaunch ? SCENE_HEIGHT : SCENE_HEIGHT + (a.transitionHeight ?? 0);
    scrollY = Math.max(0, frame.scrollY - a.spliceStartScrollY - baseOffset);
  }

  const meta = STAGE_META[activeStage];
  if (!meta || !meta.nextSection) return null;

  const transStage = meta.nextTransition ?? null;
  const transHeight = transStage ? STAGE_META[transStage].height : 0;
  const toStage = meta.nextSection;
  const currentCycle = Math.floor(scrollY / SCENE_HEIGHT);
  const spliceStartScrollY = (currentCycle + 1) * SCENE_HEIGHT;
  const targetSpeed = Math.max(
    currentState.speedPxPerSec || 0,
    STAGE_META[toStage]?.defaultSpeed ?? 240
  );

  return {
    currentStage: activeStage,
    queuedNextStage: toStage,
    anchorScrollY: scrollY,
    anchorTimestamp: nowMs,
    speedPxPerSec: toStage === STAGES.FINAL_LANDING ? Math.max(220, currentState.speedPxPerSec || 260) : targetSpeed,
    transitionCycleAnchor: {
      fromStage: activeStage,
      transitionStage: transStage,
      toStage,
      spliceStartScrollY,
      transitionHeight: transHeight,
      toStageHeight: SCENE_HEIGHT
    },
    landed: false
  };
}
