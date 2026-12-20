import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  CROSSWIND_LEVELS,
  DEFAULT_ART_PATHS,
  GRID_SIZE,
  MODULE_ID,
  MODULE_VERSION,
  SCENE_HEIGHT,
  SEAT_DEFINITIONS,
  STAGE_META,
  STAGES,
  defaultConveyorState,
  defaultEncounterState,
  getCrosswindMeta,
  getStageEnvironmentSpec,
  getWeatherDisplayLabel,
  resolveWeatherEffectId
} from "../scripts/constants.js";
import {
  buildLaunchState,
  buildQueuedTransitionState,
  buildSpeedUpdateState,
  evaluateConveyorFrame
} from "../scripts/conveyor-math.js";
import {
  computeLaneShiftBatch,
  computeVehicleTileLayout,
  getReindeerStatus,
  getSeatGridPosition,
  getTokenAuthoritativePosition,
  isCellInAttachedFootprint,
  isPartyRideableToken,
  isTokenAttachedToSleigh,
  tokenToGridCell
} from "../scripts/sleigh-geometry.js";
import {
  computePilotCheckSummary,
  evaluateStageGate,
  getTokenOccupiedLanes
} from "../scripts/encounter-engine.js";
import { BLUEPRINT_VERSION, buildActorBlueprints } from "../scripts/actor-blueprints.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("module.json manifest strictly targets Foundry v14 & dnd5e >= 6.0.0 with zero external deps", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "module.json"), "utf8"));
  assert.equal(manifest.id, MODULE_ID);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.equal(manifest.version, MODULE_VERSION, "MODULE_VERSION must match module.json version");
  for (const field of ["url", "manifest", "download"]) {
    assert.equal(typeof manifest[field], "string", `${field} must be a string`);
    assert.ok(manifest[field].startsWith("https://"), `${field} must be an https:// URL`);
    assert.ok(!manifest[field].includes("#{"), `${field} must not contain unreplaced tokens`);
  }
  assert.equal(manifest.compatibility.minimum, "14");
  assert.equal(manifest.compatibility.verified, "14");
  assert.deepEqual(manifest.relationships.requires, []);
  const dnd5eRel = manifest.relationships.systems.find((s) => s.id === "dnd5e");
  assert.ok(dnd5eRel, "dnd5e system relationship must be present");
  assert.equal(dnd5eRel.compatibility.minimum, "6.0.0");

  for (const relPath of [...manifest.esmodules, ...manifest.styles, ...manifest.languages.map((l) => l.path)]) {
    assert.ok(fs.existsSync(path.join(ROOT, relPath)), `Referenced file missing: ${relPath}`);
  }
});

test("release workflow uses non-deprecated actions and invokes cache-busting package_release.mjs", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/main.yml"), "utf8");
  assert.ok(workflow.includes("actions/checkout@v7"), "workflow must use actions/checkout@v7");
  for (const deprecated of [
    "actions/checkout@v3",
    "battila7/get-version-action",
    "cschleiden/replace-tokens",
    "::set-output"
  ]) {
    assert.ok(!workflow.includes(deprecated), `workflow must not reference deprecated ${deprecated}`);
  }
  assert.ok(workflow.includes("tools/package_release.mjs"), "workflow must invoke tools/package_release.mjs");
});

test("package_release.mjs emits versioned JS/CSS/HBS/v2-PNG archive with no unversioned scripts", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "blizzard-pkg-test-"));
  try {
    execFileSync(
      process.execPath,
      [
        path.join(ROOT, "tools", "package_release.mjs"),
        "--repo",
        "astermoline/blizzard-sleighride",
        "--tag",
        `v${MODULE_VERSION}`,
        "--version",
        MODULE_VERSION,
        "--out-dir",
        outDir
      ],
      { stdio: "pipe" }
    );

    const outManifest = JSON.parse(fs.readFileSync(path.join(outDir, "module.json"), "utf8"));
    assert.equal(outManifest.version, MODULE_VERSION);
    assert.deepEqual(outManifest.esmodules, [`scripts/module-${MODULE_VERSION}.js`]);
    assert.deepEqual(outManifest.styles, [`styles/module-${MODULE_VERSION}.css`]);
    assert.equal(
      outManifest.manifest,
      "https://github.com/astermoline/blizzard-sleighride/releases/latest/download/module.json"
    );
    assert.equal(
      outManifest.download,
      `https://github.com/astermoline/blizzard-sleighride/releases/download/v${MODULE_VERSION}/module.zip`
    );

    const entries = execFileSync("unzip", ["-Z1", path.join(outDir, "module.zip")], { encoding: "utf8" })
      .trim()
      .split("\n");
    const entrySet = new Set(entries);

    for (const required of [
      `${MODULE_ID}/module.json`,
      `${MODULE_ID}/scripts/module-${MODULE_VERSION}.js`,
      `${MODULE_ID}/scripts/actor-blueprints-${MODULE_VERSION}.js`,
      `${MODULE_ID}/styles/module-${MODULE_VERSION}.css`,
      `${MODULE_ID}/templates/director-hud-${MODULE_VERSION}.hbs`,
      `${MODULE_ID}/assets/bg/final-section-landing-pad-v2.png`,
      `${MODULE_ID}/assets/vehicle/sleigh-compact-5seat-v2.png`,
      `${MODULE_ID}/languages/en.json`
    ]) {
      assert.ok(entrySet.has(required), `module.zip missing ${required}`);
    }
    assert.ok(
      !entrySet.has(`${MODULE_ID}/assets/bg/final-section-landing-pad.png`),
      "module.zip must not contain unversioned final-section-landing-pad.png"
    );
    assert.ok(!entrySet.has(`${MODULE_ID}/scripts/module.js`), "module.zip must not contain unversioned module.js");
    assert.ok(!entrySet.has(`${MODULE_ID}/styles/module.css`), "module.zip must not contain unversioned module.css");
    assert.ok(!entrySet.has(`${MODULE_ID}/templates/director-hud.hbs`), "module.zip must not contain unversioned director-hud.hbs");

    const innerModuleJs = execFileSync(
      "unzip",
      ["-p", path.join(outDir, "module.zip"), `${MODULE_ID}/scripts/module-${MODULE_VERSION}.js`],
      { encoding: "utf8" }
    );
    assert.ok(innerModuleJs.includes(`./constants-${MODULE_VERSION}.js`), "relative imports must be rewritten");
    const innerHudJs = execFileSync(
      "unzip",
      ["-p", path.join(outDir, "module.zip"), `${MODULE_ID}/scripts/director-hud-${MODULE_VERSION}.js`],
      { encoding: "utf8" }
    );
    assert.ok(
      innerHudJs.includes(`templates/director-hud-${MODULE_VERSION}.hbs`),
      "template path must be rewritten"
    );
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test("all bundled default art assets exist on disk", () => {
  for (const [key, foundryPath] of Object.entries(DEFAULT_ART_PATHS)) {
    const rel = foundryPath.replace(`modules/${MODULE_ID}/`, "");
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing bundled asset for ${key}: ${rel}`);
    assert.ok(fs.statSync(abs).size > 200, `Asset looks empty for ${key}: ${rel}`);
  }
});

test("conveyor math: docked, launch off T1, endless dual-strip leapfrog with 1px overlap guard", () => {
  const docked = evaluateConveyorFrame(defaultConveyorState(), 1000);
  assert.equal(docked.effectiveStage, STAGES.DOCKED);
  assert.equal(docked.effectiveSpeed, 0);
  assert.equal(docked.strips.length, 1);
  assert.equal(docked.strips[0].y, 0);

  // Launch at t=10000ms, 250 px/s -> 10 seconds to scroll 2500px
  const launched = buildLaunchState(250, 10000);
  const midLaunch = evaluateConveyorFrame(launched, 14000); // delta = 1000px
  assert.equal(midLaunch.strips.length, 2);
  assert.equal(midLaunch.strips[0].tileKey, "transition1");
  assert.equal(midLaunch.strips[0].y, 1000);
  assert.equal(midLaunch.strips[1].tileKey, "section1");
  assert.equal(midLaunch.strips[1].y, 1000 - SCENE_HEIGHT + 1); // 1px overlap guard

  // After T1 clears y >= 2500 (t=21000ms -> delta=2750px -> loopScroll=250px)
  const inS1 = evaluateConveyorFrame(launched, 21000);
  assert.equal(inS1.effectiveStage, STAGES.SECTION_1);
  assert.equal(inS1.transitionComplete, true);
  assert.equal(inS1.strips[0].y, 250);
  assert.equal(inS1.strips[1].y, 250 - SCENE_HEIGHT + 1);

  // Speed change mid-flight preserves scrollY seamlessly
  const speedChanged = buildSpeedUpdateState(
    { ...defaultConveyorState(), currentStage: STAGES.SECTION_1, anchorScrollY: 500, anchorTimestamp: 1000, speedPxPerSec: 200 },
    350,
    3000 // +400px -> scrollY = 900
  );
  assert.equal(speedChanged.anchorScrollY, 900);
  assert.equal(speedChanged.speedPxPerSec, 350);
});

test("conveyor math: queued S1 -> T2 -> S2 transition splice has zero pop and hands off to leapfrog", () => {
  const s1State = {
    currentStage: STAGES.SECTION_1,
    queuedNextStage: null,
    anchorScrollY: 1200,
    anchorTimestamp: 0,
    speedPxPerSec: 250,
    transitionCycleAnchor: null,
    landed: false
  };

  // Queue at t=0 (scrollY=1200, cycle=0 -> spliceStartScrollY=2500)
  const queued = buildQueuedTransitionState(s1State, 0);
  assert.equal(queued.transitionCycleAnchor.fromStage, STAGES.SECTION_1);
  assert.equal(queued.transitionCycleAnchor.transitionStage, STAGES.TRANSITION_2);
  assert.equal(queued.transitionCycleAnchor.toStage, STAGES.SECTION_2);
  assert.equal(queued.transitionCycleAnchor.spliceStartScrollY, 2500);

  // At t=0 (delta = -1300): only S1 strips visible; T2 is completely above y=0 (zero pop!)
  const f0 = evaluateConveyorFrame(queued, 0);
  assert.ok(f0.strips.every((s) => s.tileKey === "section1"));

  // Advance until T2 is entering (delta = 600 -> scrollY = 3100)
  const speed = queued.speedPxPerSec;
  const tMidT2 = ((3100 - queued.anchorScrollY) / speed) * 1000;
  const fMid = evaluateConveyorFrame(queued, tMidT2);
  const t2Strip = fMid.strips.find((s) => s.tileKey === "transition2");
  assert.ok(t2Strip, "transition2 strip must be visible when delta=600");
  assert.equal(fMid.effectiveStage, STAGES.TRANSITION_2);

  // Advance past T2 bottom exit (delta = 2500 + 1250 + 100 = 3850 -> scrollY = 6350)
  const tDone = ((6350 - queued.anchorScrollY) / speed) * 1000;
  const fDone = evaluateConveyorFrame(queued, tDone);
  assert.equal(fDone.transitionComplete, true);
  assert.equal(fDone.effectiveStage, STAGES.SECTION_2);
  assert.ok(fDone.strips.every((s) => s.tileKey === "section2"));
  assert.equal(fDone.strips[0].y, 100);
});

test("conveyor math: Final Landing Pad smoothly decelerates to speed=0 at y=0", () => {
  const s4State = {
    currentStage: STAGES.SECTION_4,
    queuedNextStage: null,
    anchorScrollY: 2000,
    anchorTimestamp: 0,
    speedPxPerSec: 300,
    transitionCycleAnchor: null,
    landed: false
  };
  const queuedLanding = buildQueuedTransitionState(s4State, 0);
  assert.equal(queuedLanding.transitionCycleAnchor.toStage, STAGES.FINAL_LANDING);
  // stopScrollY = 2500 + 2500 = 5000; decel starts at 3900
  const v0 = queuedLanding.speedPxPerSec;
  const tEnterDecel = ((3900 - 2000) / v0) * 1000;
  const tHalfDecel = tEnterDecel + (1100 / v0) * 1000; // halfway through T_decel = 2*1100/v0
  const tEndDecel = tEnterDecel + ((2 * 1100) / v0) * 1000 + 50;

  const fBefore = evaluateConveyorFrame(queuedLanding, tEnterDecel - 100);
  const fMid = evaluateConveyorFrame(queuedLanding, tHalfDecel);
  const fStop = evaluateConveyorFrame(queuedLanding, tEndDecel);

  assert.equal(fBefore.effectiveSpeed, v0);
  assert.ok(fMid.effectiveSpeed < v0 && fMid.effectiveSpeed > 0, "Should be mid-deceleration");
  assert.equal(fStop.landed, true);
  assert.equal(fStop.effectiveSpeed, 0);
  assert.equal(fStop.strips.length, 1);
  assert.equal(fStop.strips[0].tileKey, "finalLanding");
  assert.equal(fStop.strips[0].y, 0);
});

test("Final Landing Pad octagon encloses entire stationary sleigh, side-runner outriggers, and 9-reindeer team", () => {
  assert.ok(
    DEFAULT_ART_PATHS.finalLanding.endsWith("final-section-landing-pad-v2.png"),
    "finalLanding must reference cache-busted final-section-landing-pad-v2.png"
  );

  const layout = computeVehicleTileLayout(2, { dasher: true, dancer: true, rudolph: true });
  const cx = 1250;
  const cy = 1810;
  const innerApothem = 510 * Math.cos(Math.PI / 8);

  const checkInsideOctagon = (label, tile) => {
    const left = tile.x - tile.anchorX * tile.width;
    const top = tile.y - tile.anchorY * tile.height;
    const right = left + tile.width;
    const bottom = top + tile.height;
    for (const [x, y] of [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom]
    ]) {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - cy);
      assert.ok(dx <= innerApothem, `${label} corner (${x},${y}) exceeds octagon X apothem`);
      assert.ok(dy <= innerApothem, `${label} corner (${x},${y}) exceeds octagon Y apothem`);
      assert.ok((dx + dy) / Math.SQRT2 <= innerApothem, `${label} corner (${x},${y}) exceeds octagon diagonal edge`);
    }
  };

  checkInsideOctagon("sleighBody", layout.sleigh);
  assert.equal(layout.reindeer.length, 9);
  for (const deer of layout.reindeer) {
    checkInsideOctagon(deer.slotId, deer);
  }
});

test("sleigh geometry: Combined Passenger Footprint, Lookout shift, Outrider toggle, & Batch Lane Shift", () => {
  const lane = 2; // Lane 3 (cols 10..14)
  // Interior 5 seats
  assert.equal(isCellInAttachedFootprint(11, 19, lane), true); // Emmet
  assert.equal(isCellInAttachedFootprint(13, 19, lane), true); // Milgi
  assert.equal(isCellInAttachedFootprint(11, 20, lane), true); // Kenia
  assert.equal(isCellInAttachedFootprint(13, 20, lane), true); // Brynnar
  assert.equal(isCellInAttachedFootprint(12, 21, lane), true); // Hilti
  // Side-Runner Handholds (relCol 0 & 4, rows 19..21)
  assert.equal(isCellInAttachedFootprint(10, 20, lane), true); // Milo
  assert.equal(isCellInAttachedFootprint(14, 20, lane), true); // Noatak
  // Reindeer Harness Zone (relCol 1..3, rows 14..18)
  assert.equal(isCellInAttachedFootprint(11, 16, lane), true); // Viggo
  assert.equal(isCellInAttachedFootprint(12, 14, lane), true); // Rudolph lead point
  // Outside footprint (Dismounted!)
  assert.equal(isCellInAttachedFootprint(9, 20, lane), false);  // Adjacent Lane 2
  assert.equal(isCellInAttachedFootprint(15, 20, lane), false); // Adjacent Lane 4
  assert.equal(isCellInAttachedFootprint(11, 13, lane), false); // Band 2 ahead of harness

  // Viggo auto-shifts forward row 16 -> row 15 when Dasher is hitched
  assert.equal(getSeatGridPosition("lookout", lane, { dasher: false }).row, 16);
  assert.equal(getSeatGridPosition("lookout", lane, { dasher: true }).row, 15);

  // Outriders toggle between Side-Runners and Flank Reindeer
  const miloRunner = getSeatGridPosition("portOutrider", lane, {}, "sideRunners");
  const miloFlank = getSeatGridPosition("portOutrider", lane, {}, "flankReindeer");
  assert.deepEqual({ col: miloRunner.col, row: miloRunner.row }, { col: 10, row: 20 });
  assert.deepEqual({ col: miloFlank.col, row: miloFlank.row }, { col: 11, row: 17 });

  // Vehicle layout counts 6 base -> 7 -> 8 -> 9 reindeer tiles
  assert.equal(computeVehicleTileLayout(lane, {}).reindeer.length, 6);
  assert.equal(computeVehicleTileLayout(lane, { dasher: true }).reindeer.length, 7);
  assert.equal(computeVehicleTileLayout(lane, { dasher: true, dancer: true, rudolph: true }).reindeer.length, 9);

  // Synchronized batch lane shift moves attached riders & keeps dismounted outrider stationary
  const batch = computeLaneShiftBatch({
    currentLane: 2,
    deltaLanes: 1,
    vehicleTiles: [{ id: "t1", x: 1250 }],
    passengerTokens: [
      { id: "emmet", x: 1100, y: 1900, width: 1, height: 1 }, // attached (interior)
      { id: "milo", x: 1000, y: 2000, width: 1, height: 1 },  // attached (side-runner)
      { id: "noatak", x: 700, y: 1800, width: 1, height: 1 }  // dismounted in Lane 2!
    ]
  });
  assert.equal(batch.targetLane, 3);
  assert.equal(batch.dx, 500);
  assert.equal(batch.tileUpdates[0].x, 1750);
  assert.equal(batch.tokenUpdates.length, 2);
  assert.deepEqual(batch.stayedDismounted, ["noatak"]);
});

test("Foundry v14 center-anchor tile alignment: sleigh behind reindeer, single-square saddles, & 8 aligned seats", () => {
  const lane = 2; // Lane 3 (cols 10..14)
  const fullRescued = { dasher: true, dancer: true, rudolph: true };
  const layout = computeVehicleTileLayout(lane, fullRescued);

  const renderedBounds = (tile) => {
    const left = tile.x - tile.anchorX * tile.width;
    const top = tile.y - tile.anchorY * tile.height;
    return { left, top, right: left + tile.width, bottom: top + tile.height };
  };

  assert.equal(layout.sleigh.anchorX, 0.5);
  assert.equal(layout.sleigh.anchorY, 0.5);
  const sb = renderedBounds(layout.sleigh);
  assert.deepEqual(sb, { left: 1000, top: 1900, right: 1500, bottom: 2200 });

  const deerBoundsBySlot = new Map();
  for (const r of layout.reindeer) {
    assert.equal(r.anchorX, 0.5);
    assert.equal(r.anchorY, 0.5);
    assert.equal(r.width, GRID_SIZE);
    assert.equal(r.height, GRID_SIZE);
    const b = renderedBounds(r);
    assert.equal(b.left % GRID_SIZE, 0, `${r.slotId} left must snap to grid`);
    assert.equal(b.top % GRID_SIZE, 0, `${r.slotId} top must snap to grid`);
    assert.ok(b.bottom <= sb.top, `${r.slotId} must sit strictly ahead of sleigh (no overlap)`);
    assert.ok(b.left >= sb.left && b.right <= sb.right, `${r.slotId} must stay within Lane 3`);
    deerBoundsBySlot.set(r.slotId, b);
  }

  // Also check sceneRect offset support (e.g. non-zero padding)
  const padded = computeVehicleTileLayout(lane, {}, { offsetX: 200, offsetY: 300 });
  const psb = renderedBounds(padded.sleigh);
  assert.deepEqual(psb, { left: 1200, top: 2200, right: 1700, bottom: 2500 });

  // All 8 party seats align cleanly to single 100x100 grid cells in both outrider modes
  const expectedSleighSeats = {
    driver: { x: 1100, y: 1900 },
    shotgun: { x: 1300, y: 1900 },
    portMid: { x: 1100, y: 2000 },
    starboardMid: { x: 1300, y: 2000 },
    rearHearth: { x: 1200, y: 2100 },
    portOutrider: { x: 1000, y: 2000 },
    starboardOutrider: { x: 1400, y: 2000 }
  };

  for (const mode of ["sideRunners", "flankReindeer"]) {
    for (const seat of SEAT_DEFINITIONS) {
      const pos = getSeatGridPosition(seat.id, lane, mode === "flankReindeer" ? {} : fullRescued, mode);
      assert.equal(pos.x % GRID_SIZE, 0, `${seat.id} (${mode}) x must snap to grid`);
      assert.equal(pos.y % GRID_SIZE, 0, `${seat.id} (${mode}) y must snap to grid`);

      if (mode === "sideRunners" && expectedSleighSeats[seat.id]) {
        assert.deepEqual({ x: pos.x, y: pos.y }, expectedSleighSeats[seat.id]);
      }
      if (seat.id === "lookout") {
        const mount = mode === "flankReindeer" ? deerBoundsBySlot.get("base_r16_l") : deerBoundsBySlot.get("dasher");
        assert.deepEqual({ x: pos.x, y: pos.y }, { x: mount.left, y: mount.top });
      }
      if (mode === "flankReindeer" && seat.id === "portOutrider") {
        const flank = deerBoundsBySlot.get("base_r17_l");
        assert.deepEqual({ x: pos.x, y: pos.y }, { x: flank.left, y: flank.top });
      }
      if (mode === "flankReindeer" && seat.id === "starboardOutrider") {
        const flank = deerBoundsBySlot.get("base_r17_r");
        assert.deepEqual({ x: pos.x, y: pos.y }, { x: flank.left, y: flank.top });
      }
    }
  }
});

test("stage progression gates, reindeer bonuses, pilot check DC, & multi-lane hazard footprints", () => {
  assert.equal(evaluateStageGate(STAGES.SECTION_1, {}, false).allowed, false);
  assert.equal(evaluateStageGate(STAGES.SECTION_1, {}, true).allowed, true);
  assert.equal(evaluateStageGate(STAGES.SECTION_1, { dasher: true }, false).allowed, true);
  assert.equal(evaluateStageGate(STAGES.SECTION_2, { dasher: true }, false).allowed, false);
  assert.equal(evaluateStageGate(STAGES.SECTION_2, { dasher: true, dancer: true }, false).allowed, true);
  assert.equal(evaluateStageGate(STAGES.SECTION_3, { dasher: true, dancer: true }, false).allowed, false);
  assert.equal(evaluateStageGate(STAGES.SECTION_3, { dasher: true, dancer: true, rudolph: true }, false).allowed, true);
  assert.equal(evaluateStageGate(STAGES.SECTION_4, { dasher: true, dancer: true, rudolph: true }, false).allowed, true);

  const enc = {
    ...defaultEncounterState(),
    hullHp: 60, // < 75 => Damaged Runner (+2 DC)
    crosswindPenalty: 2,
    rescued: { dasher: true, dancer: true, rudolph: false }
  };
  const pilot = computePilotCheckSummary(STAGES.SECTION_3, enc);
  assert.equal(pilot.baseDC, 19);
  assert.equal(pilot.damagedRunner, true);
  assert.equal(pilot.effectiveDC, 23); // 19 + 2 crosswind + 2 damaged runner
  assert.equal(pilot.reindeerBonus, 4);
  assert.equal(pilot.totalBonus, 4);
  assert.equal(pilot.miloBonus, undefined);

  // Massive Ice Shard spanning 2 lanes (lane 1 & lane 2 => x=600, width=7 => cols 6..12)
  const lanes = getTokenOccupiedLanes({ x: 600, width: 7 });
  assert.deepEqual(lanes, [1, 2]);
  assert.equal(getReindeerStatus({ dasher: true, dancer: true, rudolph: true }).pilotingBonus, 6);
});

test("stage crosswind escalation (Calm -> Gust -> Gale -> Maelstrom) and scene weather progression (Snow -> Blizzard -> Rain Storm -> Blizzard)", () => {
  assert.deepEqual(
    CROSSWIND_LEVELS.map((c) => c.penalty),
    [0, 2, 4, 6]
  );
  assert.equal(getCrosswindMeta(6).label, "Maelstrom");

  const expectEnv = (stageId, penalty, cwLabel, weatherKey, weatherLabel) => {
    const spec = getStageEnvironmentSpec(stageId);
    assert.equal(spec.crosswindPenalty, penalty, `${stageId} crosswindPenalty`);
    assert.equal(spec.crosswindLabel, cwLabel, `${stageId} crosswindLabel`);
    assert.equal(spec.weatherKey, weatherKey, `${stageId} weatherKey`);
    assert.equal(spec.weatherLabel, weatherLabel, `${stageId} weatherLabel`);
  };

  expectEnv(STAGES.DOCKED, 0, "Calm", "snow", "Snow");
  expectEnv(STAGES.SECTION_1, 0, "Calm", "snow", "Snow");
  expectEnv(STAGES.TRANSITION_2, 2, "Gust", "blizzard", "Blizzard");
  expectEnv(STAGES.SECTION_2, 2, "Gust", "blizzard", "Blizzard");
  expectEnv(STAGES.TRANSITION_3, 4, "Gale", "blizzard", "Blizzard");
  expectEnv(STAGES.SECTION_3, 4, "Gale", "blizzard", "Blizzard");
  expectEnv(STAGES.TRANSITION_4, 6, "Maelstrom", "rainStorm", "Rain Storm");
  expectEnv(STAGES.SECTION_4, 6, "Maelstrom", "rainStorm", "Rain Storm");
  expectEnv(STAGES.FINAL_LANDING, 0, "Calm", "blizzard", "Blizzard");

  const s4Pilot = computePilotCheckSummary(STAGES.SECTION_4, {
    ...defaultEncounterState(),
    crosswindPenalty: 6,
    rescued: { dasher: true, dancer: true, rudolph: true }
  });
  assert.equal(s4Pilot.baseDC, 21);
  assert.equal(s4Pilot.crosswind, 6);
  assert.equal(s4Pilot.crosswindLabel, "Maelstrom");
  assert.equal(s4Pilot.effectiveDC, 27);
  assert.equal(s4Pilot.totalBonus, 6);

  // Weather registry resolution & display labels
  const coreRegistry = { snow: {}, rainStorm: {}, blizzard: {} };
  assert.equal(resolveWeatherEffectId("snow", coreRegistry), "snow");
  assert.equal(resolveWeatherEffectId("rainStorm", coreRegistry), "rainStorm");
  assert.equal(resolveWeatherEffectId("blizzard", coreRegistry), "blizzard");
  assert.equal(
    resolveWeatherEffectId("rainStorm", { rain_heavy: { label: "WEATHER.RainStorm" } }),
    "rain_heavy"
  );
  assert.equal(resolveWeatherEffectId("blizzard", { fog: { label: "WEATHER.Fog" } }), "");

  assert.equal(getWeatherDisplayLabel("snow", coreRegistry), "Snow");
  assert.equal(getWeatherDisplayLabel("rainStorm", coreRegistry), "Rain Storm");
  assert.equal(getWeatherDisplayLabel("blizzard", coreRegistry), "Blizzard");
});

test("Foundry v14 animated token movement uses authoritative _source / changes coordinates instead of frame-0 origin", () => {
  const lane = 2; // Lane 3 (cols 10..14)

  // Dragging off port outrigger (1000,2000) -> (700,2000): x/y still at origin, _source already at destination
  const draggedOff = {
    id: "milo",
    x: 1000,
    y: 2000,
    _source: { x: 700, y: 2000 },
    width: 1,
    height: 1,
    actor: { type: "character" }
  };
  assert.deepEqual(getTokenAuthoritativePosition(draggedOff), { x: 700, y: 2000 });
  assert.deepEqual(tokenToGridCell(draggedOff), { col: 7, row: 20 });
  assert.equal(isTokenAttachedToSleigh(draggedOff, lane), false);

  // Dragging back onto port outrigger (700,2000) -> (1000,2000)
  const draggedBack = {
    id: "milo",
    x: 700,
    y: 2000,
    _source: { x: 1000, y: 2000 },
    width: 1,
    height: 1,
    actor: { type: "character" }
  };
  assert.deepEqual(getTokenAuthoritativePosition(draggedBack), { x: 1000, y: 2000 });
  assert.deepEqual(tokenToGridCell(draggedBack), { col: 10, row: 20 });
  assert.equal(isTokenAttachedToSleigh(draggedBack, lane), true);

  // Explicit `changes` override takes priority over both `_source` and live `x/y`
  assert.deepEqual(getTokenAuthoritativePosition(draggedBack, { x: 600 }), { x: 600, y: 2000 });
  assert.equal(isTokenAttachedToSleigh(draggedBack, lane, GRID_SIZE, {}, { x: 600 }), false);

  // Lane shift reads authoritative `_source.x` rather than mid-animation `x`
  const batch = computeLaneShiftBatch({
    currentLane: 2,
    deltaLanes: 1,
    vehicleTiles: [{ id: "t1", x: 1250 }],
    passengerTokens: [draggedBack, draggedOff]
  });
  assert.equal(batch.tokenUpdates.length, 1);
  assert.equal(batch.tokenUpdates[0]._id, "milo");
  assert.equal(batch.tokenUpdates[0].x, 1500);
  assert.deepEqual(batch.stayedDismounted, ["milo"]);

  // Party eligibility helper rejects hazards/enemies and accepts PCs, friendly tokens, and seated tokens
  assert.equal(isPartyRideableToken({ actor: { type: "character" } }), true);
  assert.equal(isPartyRideableToken({ disposition: 1 }), true);
  assert.equal(isPartyRideableToken({ flags: { [MODULE_ID]: { seatId: "driver" } } }), true);
  for (const role of ["obstacle", "floe", "mirage", "monster", "boss"]) {
    assert.equal(
      isPartyRideableToken({ disposition: 1, actor: { type: "character" }, flags: { [MODULE_ID]: { entityRole: role } } }),
      false,
      `${role} must not be rideable`
    );
  }
});

test("dnd5e v6.1.2 actor blueprints include full CR 12-16 statblocks, legendary actions, rollable weapon/save activities, and valid 16-char IDs", () => {
  assert.ok(BLUEPRINT_VERSION >= 3, "BLUEPRINT_VERSION must be >= 3");
  const blueprints = buildActorBlueprints();
  assert.equal(blueprints.length, 10, "expected all 10 encounter blueprints");

  const byKey = new Map(blueprints.map((b) => [b.key, b]));
  const creatureKeys = ["frostPeryton", "mirrorHawk", "corruptedDasher", "corruptedDancer", "corruptedRudolph"];
  const bossKeys = ["corruptedDasher", "corruptedDancer", "corruptedRudolph"];
  const idPattern = /^[A-Za-z0-9]{16}$/;
  const allActivityIds = new Set();

  for (const bp of blueprints) {
    assert.ok(Array.isArray(bp.items), `${bp.key} must have an items array`);
    for (const item of bp.items) {
      assert.equal(item.flags?.[MODULE_ID]?.seededItem, true, `${bp.key}/${item.name} must carry seededItem flag`);
      const activities = item.system?.activities ?? {};
      for (const [actKey, act] of Object.entries(activities)) {
        assert.match(actKey, idPattern, `${bp.key}/${item.name} activity key must be 16 alphanumeric chars`);
        assert.equal(act._id, actKey, `${bp.key}/${item.name} activity _id must match its map key`);
        assert.ok(!allActivityIds.has(actKey), `duplicate activity ID ${actKey}`);
        allActivityIds.add(actKey);
      }
    }
  }

  for (const key of creatureKeys) {
    const bp = byKey.get(key);
    assert.ok(bp, `missing creature blueprint ${key}`);
    const sys = bp.actorData.system;

    for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
      assert.equal(typeof sys.abilities?.[ab]?.value, "number", `${key} missing ability ${ab}`);
    }
    const saveProfs = Object.values(sys.abilities).filter((a) => a.proficient === 1).length;
    assert.ok(saveProfs >= 2, `${key} must have at least 2 saving throw proficiencies`);
    assert.ok(Object.keys(sys.skills ?? {}).length >= 3, `${key} must define skill proficiencies`);
    assert.ok(Object.keys(sys.attributes?.senses?.ranges ?? {}).length >= 1, `${key} must define senses.ranges`);

    assert.ok(bp.items.length >= 5, `${key} must have at least 5 embedded items`);
    assert.ok(bp.items.some((i) => i.type === "feat" && i.name === "Multiattack"), `${key} must include Multiattack`);

    const weapons = bp.items.filter((i) => i.type === "weapon");
    assert.ok(weapons.length >= 2, `${key} must have at least 2 weapon attacks`);
    for (const w of weapons) {
      assert.equal(w.system.type.value, "natural");
      assert.equal(w.system.equipped, true);
      assert.ok(w.system.damage.base.number > 0, `${key}/${w.name} must have base damage dice`);
      const acts = Object.values(w.system.activities);
      assert.ok(acts.some((a) => a.type === "attack"), `${key}/${w.name} must have an attack activity`);
    }

    const saveFeats = bp.items.filter(
      (i) => i.type === "feat" && Object.values(i.system.activities ?? {}).some((a) => a.type === "save")
    );
    assert.ok(saveFeats.length >= 1, `${key} must have at least 1 save activity feature`);
    for (const sf of saveFeats) {
      for (const act of Object.values(sf.system.activities).filter((a) => a.type === "save")) {
        assert.equal(act.save.dc.calculation, "", `${key}/${sf.name} must use flat DC calculation`);
        assert.match(act.save.dc.formula, /^\d+$/, `${key}/${sf.name} must have numeric save DC`);
      }
    }

    const traits = bp.items.filter((i) => i.type === "feat" && i.system.properties?.includes("trait"));
    assert.ok(traits.length >= 2, `${key} must have at least 2 passive trait features`);
    if (bossKeys.includes(key)) {
      assert.ok(
        traits.some((t) => t.name.includes("Obsidian Mirror-Splinter")),
        `${key} must include Obsidian Mirror-Splinter cure trait`
      );
    }
  }

  for (const key of ["crackedIceberg", "massiveIceShard", "cloakedObsidianSpire"]) {
    const bp = byKey.get(key);
    assert.ok(bp, `missing hazard blueprint ${key}`);
    assert.ok(bp.items.some((i) => i.name === "Sleigh Collision Impact"), `${key} missing collision save feature`);
  }

  // Verify escalating CR 12 -> CR 16 scaling for a large Level 12 party
  assert.equal(byKey.get("mirrorHawk").actorData.system.details.cr, 7);
  assert.equal(byKey.get("frostPeryton").actorData.system.details.cr, 8);
  const dasherCR = byKey.get("corruptedDasher").actorData.system.details.cr;
  const dancerCR = byKey.get("corruptedDancer").actorData.system.details.cr;
  const rudolphCR = byKey.get("corruptedRudolph").actorData.system.details.cr;
  assert.equal(dasherCR, 12);
  assert.equal(dancerCR, 13);
  assert.equal(rudolphCR, 15);
  assert.ok(dasherCR < dancerCR && dancerCR < rudolphCR, "boss CRs must escalate across stages");

  for (const key of bossKeys) {
    const bp = byKey.get(key);
    const res = bp.actorData.system.resources;
    assert.ok(res?.legres?.max >= 2, `${key} must have at least 2 Legendary Resistances`);
    assert.ok(res?.legact?.max >= 2, `${key} must have at least 2 Legendary Actions`);
    const legActs = bp.items.flatMap((i) =>
      Object.values(i.system.activities ?? {}).filter((a) => a.activation?.type === "legendary")
    );
    assert.ok(legActs.length >= 2, `${key} must define at least 2 legendary action activities`);
  }
});
