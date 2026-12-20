import {
  BANDS,
  GRID_SIZE,
  LANE_WIDTH_COLS,
  MODULE_ID,
  MODULE_VERSION,
  NUM_LANES,
  SLEIGH_GEOMETRY,
  STAGE_META,
  STAGES,
  colToLane,
  defaultConveyorState,
  defaultEncounterState,
  getCrosswindMeta,
  getStageEnvironmentSpec,
  laneToCol,
  resolveWeatherEffectId
} from "./constants.js";
import { BLUEPRINT_VERSION, buildActorBlueprints } from "./actor-blueprints.js";
import { evaluateConveyorFrame } from "./conveyor-math.js";
import { getArtPath } from "./settings.js";
import {
  advanceLookoutRiderIfSeated,
  autoSeatPartyTokens,
  getConveyorState,
  getEncounterState,
  getPartyRideableTokens,
  syncPartyAttachmentFlags,
  syncVehicleAndHarnessTiles
} from "./sleigh-controller.js";
import {
  getReindeerStatus,
  getSceneRectOffset,
  getTokenAuthoritativePosition,
  tokenToGridCell
} from "./sleigh-geometry.js";

const ACTOR_FOLDER_NAME = "Blizzard Sleighride";

/**
 * Pure helper to determine which lanes (0..4) a token occupies.
 */
export function getTokenOccupiedLanes(tokenDoc, gridSize = GRID_SIZE, { offsetX = 0 } = {}) {
  const localX = getTokenAuthoritativePosition(tokenDoc).x - offsetX;
  const startCol = Math.floor(localX / gridSize);
  const endCol = Math.floor((localX + (tokenDoc.width ?? 1) * gridSize - 1) / gridSize);
  const lanes = new Set();
  for (let c = startCol; c <= endCol; c++) {
    if (c >= 0 && c < 25) lanes.add(colToLane(c));
  }
  return [...lanes];
}

/**
 * Pure helper to check whether advancing from currentStage to nextSection is permitted
 * by rescued reindeer count (unless GM Force Override is enabled).
 */
export function evaluateStageGate(currentStage, rescued = {}, forceOverride = false) {
  const meta = STAGE_META[currentStage];
  if (!meta) return { allowed: false, reason: "Unknown stage.", nextStage: null };
  if (currentStage === STAGES.DOCKED) {
    return { allowed: true, reason: "Ready to launch from Snowglobe Edge.", nextStage: STAGES.SECTION_1 };
  }
  if (!meta.nextSection) {
    return { allowed: false, reason: "Final Landing Pad reached.", nextStage: null };
  }
  const gate = meta.gateForNext;
  if (!gate) return { allowed: true, reason: "Transition ready.", nextStage: meta.nextSection };

  const status = getReindeerStatus(rescued);
  const hasKeyStag = Boolean(rescued[gate.reindeer]);
  if (forceOverride || (hasKeyStag && status.count >= gate.count)) {
    return {
      allowed: true,
      overridden: forceOverride && !(hasKeyStag && status.count >= gate.count),
      reason: hasKeyStag
        ? `Unlocked (${status.count}/9 Reindeer).`
        : `GM Force Override active (${gate.label}).`,
      nextStage: meta.nextSection
    };
  }
  return {
    allowed: false,
    overridden: false,
    reason: `Locked: ${gate.label}.`,
    nextStage: meta.nextSection
  };
}

/**
 * Pure helper to compute effective Pilot Check DC and modifier breakdown.
 */
export function computePilotCheckSummary(stageId, encounter) {
  const meta = STAGE_META[stageId] ?? STAGE_META[STAGES.SECTION_1];
  const reindeer = getReindeerStatus(encounter.rescued);
  const baseDC = meta.basePilotDC ?? 12;
  const damagedRunner = (encounter.hullHp ?? SLEIGH_GEOMETRY.MAX_HULL_HP) < SLEIGH_GEOMETRY.DAMAGED_RUNNER_THRESHOLD;
  const crosswind = Number(encounter.crosswindPenalty ?? 0);
  const crosswindMeta = getCrosswindMeta(crosswind);
  const runnerPenalty = damagedRunner ? 2 : 0;

  // Net bonus granted to the driver strictly from rescued hitched reindeer (+0/+2/+4/+6)
  const totalBonus = reindeer.pilotingBonus;
  // Adjusted DC reflects crosswind + damaged runner drag
  const effectiveDC = baseDC + crosswind + runnerPenalty;

  return {
    baseDC,
    crosswind,
    crosswindLabel: crosswindMeta.label,
    runnerPenalty,
    damagedRunner,
    reindeerBonus: reindeer.pilotingBonus,
    reindeerCount: reindeer.count,
    totalBonus,
    effectiveDC
  };
}

const BLUEPRINTS_BY_KEY = new Map(buildActorBlueprints().map((b) => [b.key, b]));

/**
 * Ensure all targetable dnd5e v6.1.2 encounter Actors exist in the World (under folder "Blizzard Sleighride"),
 * automatically re-home orphaned root actors into that folder, and upgrade older Actors / already-spawned
 * unlinked creature tokens that lack items/activities.
 */
export async function ensureEncounterActors(scene = null, { notifyIfUnchanged = false } = {}) {
  try {
    let folder = game.folders.find((f) => f.type === "Actor" && f.name === ACTOR_FOLDER_NAME);
    if (!folder) {
      folder = await Folder.create({
        name: ACTOR_FOLDER_NAME,
        type: "Actor",
        color: "#1e5b8c"
      });
    }

    const created = [];
    const upgraded = [];
    const rehomed = [];
    const actorsByKey = new Map();
    const blueprints = buildActorBlueprints();

    for (const bp of blueprints) {
      const img = getArtPath(bp.artKey);
      let actor = game.actors.find(
        (a) => a.getFlag(MODULE_ID, "blueprintKey") === bp.key || a.name === bp.name
      );

      if (!actor) {
        const data = foundry.utils.deepClone(bp.actorData);
        data.img = img;
        data.folder = folder.id;
        data.items = foundry.utils.deepClone(bp.items ?? []);
        data.prototypeToken = {
          name: bp.mirageType === "illusoryWall" ? "Glacial Ice Barrier" : bp.name,
          width: bp.tokenWidth,
          height: bp.tokenHeight,
          texture: { src: img },
          disposition: bp.role === "floe" ? CONST.TOKEN_DISPOSITIONS.NEUTRAL : CONST.TOKEN_DISPOSITIONS.HOSTILE,
          displayBars: bp.role === "floe" ? CONST.TOKEN_DISPLAY_MODES.NONE : CONST.TOKEN_DISPLAY_MODES.ALWAYS,
          bar1: { attribute: "attributes.hp" },
          actorLink: false,
          flags: {
            [MODULE_ID]: {
              blueprintKey: bp.key,
              entityRole: bp.role,
              mirageType: bp.mirageType ?? null,
              bossId: bp.bossId ?? null,
              collisionDamage: bp.collisionDamage ?? null,
              collisionType: bp.collisionType ?? null,
              collisionSaveDC: bp.collisionSaveDC ?? null
            }
          }
        };
        data.flags = {
          [MODULE_ID]: {
            blueprintKey: bp.key,
            entityRole: bp.role,
            blueprintVersion: BLUEPRINT_VERSION
          }
        };
        actor = await Actor.create(data);
        created.push(actor.name);
      } else {
        const needsStatUpgrade =
          actor.getFlag(MODULE_ID, "blueprintVersion") !== BLUEPRINT_VERSION ||
          ((bp.items?.length ?? 0) > 0 && actor.items.size === 0);
        const needsRehome = actor.folder?.id !== folder.id;

        if (needsStatUpgrade) {
          await actor.update({
            system: foundry.utils.deepClone(bp.actorData.system),
            folder: folder.id,
            [`flags.${MODULE_ID}.blueprintKey`]: bp.key,
            [`flags.${MODULE_ID}.entityRole`]: bp.role,
            [`flags.${MODULE_ID}.blueprintVersion`]: BLUEPRINT_VERSION
          });
          const oldSeededIds = actor.items
            .filter((item) => item.getFlag(MODULE_ID, "seededItem") === true)
            .map((item) => item.id);
          if (oldSeededIds.length) {
            await actor.deleteEmbeddedDocuments("Item", oldSeededIds);
          }
          if (bp.items?.length) {
            await actor.createEmbeddedDocuments("Item", foundry.utils.deepClone(bp.items));
          }
          upgraded.push(actor.name);
        } else if (needsRehome) {
          await actor.update({ folder: folder.id });
          rehomed.push(actor.name);
        }
      }
      actorsByKey.set(bp.key, actor);
    }

    // Also backfill already-spawned unlinked tokens on the active scene if their synthetic actor has no items
    const targetScene = scene ?? globalThis.canvas?.scene;
    if (targetScene?.tokens) {
      let tokensUpgraded = 0;
      for (const tok of targetScene.tokens) {
        if (tok.actorLink || !tok.actor) continue;
        const bpKey = tok.getFlag(MODULE_ID, "blueprintKey");
        const bp = bpKey
          ? BLUEPRINTS_BY_KEY.get(bpKey)
          : blueprints.find((candidate) => candidate.name === tok.name);
        if (!bp || !(bp.items?.length > 0) || tok.actor.items.size > 0) continue;

        const sysData = foundry.utils.deepClone(bp.actorData.system);
        const currentHp = tok.actor.system?.attributes?.hp?.value;
        if (typeof currentHp === "number" && sysData.attributes?.hp) {
          sysData.attributes.hp.value = Math.min(sysData.attributes.hp.max, Math.max(0, currentHp));
        }
        await tok.actor.update({
          system: sysData,
          [`flags.${MODULE_ID}.blueprintKey`]: bp.key,
          [`flags.${MODULE_ID}.entityRole`]: bp.role,
          [`flags.${MODULE_ID}.blueprintVersion`]: BLUEPRINT_VERSION
        });
        await tok.actor.createEmbeddedDocuments("Item", foundry.utils.deepClone(bp.items));
        tokensUpgraded++;
      }
      if (tokensUpgraded > 0) {
        upgraded.push(`${tokensUpgraded} active scene token(s)`);
      }
    }

    if (created.length) {
      ui.notifications?.info(`Provisioned ${created.length} dnd5e v6.1.2 Blizzard Sleighride Actor(s) in "${ACTOR_FOLDER_NAME}".`);
    }
    if (upgraded.length) {
      ui.notifications?.info(`Upgraded Blizzard Sleighride statblocks & abilities: ${upgraded.join(", ")}.`);
    }
    if (rehomed.length) {
      ui.notifications?.info(`Moved ${rehomed.length} orphaned Actor(s) back into "${ACTOR_FOLDER_NAME}".`);
    }
    if (notifyIfUnchanged && !created.length && !upgraded.length && !rehomed.length) {
      ui.notifications?.info(`All ${blueprints.length} Blizzard Sleighride Actors (v${MODULE_VERSION}) are ready in folder "${ACTOR_FOLDER_NAME}".`);
    }
    return actorsByKey;
  } catch (err) {
    console.error(`${MODULE_ID} | ensureEncounterActors failed:`, err);
    ui.notifications?.error(`Blizzard Sleighride: Failed to provision/upgrade Actors — ${err.message ?? err}`);
    return new Map();
  }
}

/**
 * Spawn a single hazard, mirage, floe, aerial monster, or Corrupted Reindeer token onto the scene.
 */
export async function spawnEncounterEntity(scene, blueprintKey, laneIndex, row = BANDS.HORIZON.spawnRow) {
  const bp = BLUEPRINTS_BY_KEY.get(blueprintKey);
  if (!bp || !scene) return null;

  const actors = await ensureEncounterActors();
  const actor = actors.get(blueprintKey);
  if (!actor) return null;

  const clampedLane = Math.max(0, Math.min(NUM_LANES - 1, laneIndex));
  const baseCol = laneToCol(clampedLane);

  // Center 1-lane tokens inside the 5-square lane; 2-lane tokens bridge lane & lane+1
  let spawnCol;
  if (bp.tokenWidth > LANE_WIDTH_COLS) {
    const startLane = Math.min(clampedLane, NUM_LANES - 2);
    spawnCol = laneToCol(startLane) + 1;
  } else {
    spawnCol = baseCol + Math.floor((LANE_WIDTH_COLS - bp.tokenWidth) / 2);
  }

  const offset = getSceneRectOffset(scene);
  const img = getArtPath(bp.artKey);
  const proto = await actor.getTokenDocument({
    name: bp.mirageType === "illusoryWall" ? "Glacial Ice Barrier" : bp.name,
    x: offset.offsetX + spawnCol * GRID_SIZE,
    y: offset.offsetY + row * GRID_SIZE,
    width: bp.tokenWidth,
    height: bp.tokenHeight,
    hidden: bp.mirageType === "cloakedSpire",
    texture: { src: img },
    flags: {
      [MODULE_ID]: {
        blueprintKey: bp.key,
        entityRole: bp.role,
        mirageType: bp.mirageType ?? null,
        bossId: bp.bossId ?? null,
        collisionDamage: bp.collisionDamage ?? null,
        collisionType: bp.collisionType ?? null,
        collisionSaveDC: bp.collisionSaveDC ?? null
      }
    }
  });

  const [created] = await scene.createEmbeddedDocuments("Token", [proto.toObject()]);
  return created;
}

/**
 * Spawn a stage-appropriate wave into Band 1 (Horizon, Rows 0-5).
 */
async function spawnStageWave(scene, sectionNumber, encounter) {
  const pickRandomLanes = (count) => {
    const lanes = [0, 1, 2, 3, 4];
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    }
    return lanes.slice(0, count);
  };

  const spawned = [];
  const lanes = pickRandomLanes(4);
  const activeMonsters = countActiveMonsters(scene);

  if (sectionNumber <= 1) {
    // Section 1 (Outer Void — CR 12): Cracked Iceberg, Drifting Ice Floe, optional Illusory Ice Wall, Corrupted Dasher (CR 12)
    spawned.push(await spawnEncounterEntity(scene, "crackedIceberg", lanes[0], 1));
    spawned.push(await spawnEncounterEntity(scene, "driftingIceFloe", lanes[1], 2));
    if (Math.random() < 0.55) {
      spawned.push(await spawnEncounterEntity(scene, "illusoryIceWall", lanes[2], 1));
    }
    // Spawn Corrupted Dasher if not rescued and not yet present
    if (!encounter.rescued.dasher && !hasActiveBoss(scene, "dasher") && encounter.patchCount >= 1) {
      const boss = await spawnEncounterEntity(scene, "corruptedDasher", lanes[3], 3);
      if (boss) {
        spawned.push(boss);
        await postBossInterceptCard("Corrupted Dasher (CR 12)", "Section 1 — Outer Void", lanes[3] + 1, 17);
      }
    }
  } else if (sectionNumber === 2) {
    // Section 2 (Gale & Debris — CR 14): 2-lane Massive Ice Shard + Cracked Iceberg + Floe/Spire + Mirror-Hawk escort + Corrupted Dancer (CR 13)
    const twoLaneStart = Math.floor(Math.random() * 4);
    spawned.push(await spawnEncounterEntity(scene, "massiveIceShard", twoLaneStart, 1));
    const freeLane = [0, 1, 2, 3, 4].find((l) => l !== twoLaneStart && l !== twoLaneStart + 1) ?? 4;
    spawned.push(await spawnEncounterEntity(scene, "crackedIceberg", freeLane, 2));
    const secondFree = [0, 1, 2, 3, 4].find(
      (l) => l !== twoLaneStart && l !== twoLaneStart + 1 && l !== freeLane
    );
    if (secondFree !== undefined) {
      const pick = Math.random() < 0.5 ? "driftingIceFloe" : "cloakedObsidianSpire";
      spawned.push(await spawnEncounterEntity(scene, pick, secondFree, 1));
    }
    if (activeMonsters < 2) {
      const thirdFree = [0, 1, 2, 3, 4].find(
        (l) => l !== twoLaneStart && l !== twoLaneStart + 1 && l !== freeLane && l !== secondFree
      ) ?? lanes[2];
      spawned.push(await spawnEncounterEntity(scene, "mirrorHawk", thirdFree, 2));
    }
    if (!encounter.rescued.dancer && !hasActiveBoss(scene, "dancer")) {
      const boss = await spawnEncounterEntity(scene, "corruptedDancer", lanes[0], 3);
      if (boss) {
        spawned.push(boss);
        await postBossInterceptCard("Corrupted Dancer (CR 13)", "Section 2 — Gale & Debris", lanes[0] + 1, 18);
      }
    }
  } else if (sectionNumber === 3) {
    // Section 3 (Heavy Storm — CR 15): Massive Shard + Mirror-Mirage + Aerial Storm Monster + Corrupted Rudolph (CR 15)
    const twoLaneStart = Math.floor(Math.random() * 4);
    spawned.push(await spawnEncounterEntity(scene, "massiveIceShard", twoLaneStart, 1));
    const others = [0, 1, 2, 3, 4].filter((l) => l !== twoLaneStart && l !== twoLaneStart + 1);
    if (others[0] !== undefined) {
      spawned.push(
        await spawnEncounterEntity(
          scene,
          Math.random() < 0.5 ? "cloakedObsidianSpire" : "illusoryIceWall",
          others[0],
          1
        )
      );
    }
    if (others[1] !== undefined) {
      spawned.push(
        await spawnEncounterEntity(
          scene,
          Math.random() < 0.5 ? "frostPeryton" : "mirrorHawk",
          others[1],
          2
        )
      );
    }
    if (!encounter.rescued.rudolph && !hasActiveBoss(scene, "rudolph")) {
      const boss = await spawnEncounterEntity(scene, "corruptedRudolph", lanes[0], 3);
      if (boss) {
        spawned.push(boss);
        await postBossInterceptCard("Corrupted Rudolph (CR 15)", "Section 3 — Heavy Storm", lanes[0] + 1, 19);
      }
    }
  } else if (sectionNumber === 4) {
    // Section 4 (Maelstrom Gauntlet — CR 16): Massive Shard + Cracked Iceberg + Cloaked Spire + Dual Aerial Predators (capped at 4 active)
    const twoLaneStart = Math.floor(Math.random() * 4);
    spawned.push(await spawnEncounterEntity(scene, "massiveIceShard", twoLaneStart, 1));
    const others = [0, 1, 2, 3, 4].filter((l) => l !== twoLaneStart && l !== twoLaneStart + 1);
    if (others[0] !== undefined) {
      spawned.push(await spawnEncounterEntity(scene, "crackedIceberg", others[0], 1));
    }
    if (others[1] !== undefined) {
      spawned.push(await spawnEncounterEntity(scene, "cloakedObsidianSpire", others[1], 2));
    }
    let slotsLeft = Math.max(0, 4 - activeMonsters);
    if (slotsLeft > 0) {
      const firstLane = others[2] ?? lanes[0];
      spawned.push(await spawnEncounterEntity(scene, "frostPeryton", firstLane, 2));
      slotsLeft--;
    }
    if (slotsLeft > 0) {
      const secondLane = lanes.find((l) => l !== (others[2] ?? lanes[0])) ?? others[0] ?? lanes[1];
      spawned.push(await spawnEncounterEntity(scene, "mirrorHawk", secondLane, 2));
    }
  }

  return spawned.filter(Boolean);
}

function countActiveMonsters(scene) {
  return scene.tokens.filter((t) => t.getFlag(MODULE_ID, "entityRole") === "monster").length;
}

function hasActiveBoss(scene, bossId) {
  return scene.tokens.some((t) => t.getFlag(MODULE_ID, "bossId") === bossId);
}

async function postBossInterceptCard(bossName, sectionLabel, laneNumber, cureDC = 17) {
  await ChatMessage.create({
    speaker: { alias: "Blizzard Sleighride — Boss Intercept" },
    content: `
      <div class="blizzard-card blizzard-card--boss">
        <header><i class="fa-solid fa-skull"></i> <strong>${bossName} Intercepts in Lane ${laneNumber}!</strong></header>
        <p>Out of the <em>${sectionLabel}</em> bounds <strong>${bossName}</strong>, eyes blazing around a jagged <strong>Obsidian Mirror-Splinter</strong>!</p>
        <p class="blizzard-hint"><strong>Cure Rules:</strong> Grapple/Restrain/Prone + [[/check skill=slt dc=${cureDC}]] / [[/check skill=med dc=${cureDC}]] / [[/check skill=ani dc=${cureDC}]], cast <em>Remove Curse</em> / <em>Greater Restoration</em>, or drop to 0 HP non-lethally.</p>
      </div>
    `
  });
}

/**
 * Core `[▲ Advance Next Patch]` Discrete Treadmill Stepper:
 *   1. Band 3 hazards scroll off the bottom edge (deleted).
 *   2. Band 2 -> Band 3: Checks lane collision against the sleigh & posts interactive dnd5e
 *      save/damage chat cards for colliding hazards (or harmless mirage reveal).
 *   3. Band 1 -> Band 2 (Approach / Artillery Zone) for standard ranged/spell targeting.
 *   4. Corrupted Reindeer Bosses weave laterally across lanes instead of scrolling off.
 *   5. Spawns next stage-appropriate wave into Band 1 (Horizon).
 */
export async function advanceNextPatch(scene) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const conveyor = getConveyorState(scene);
  const effectiveStage = evaluateConveyorFrame(conveyor, Date.now()).effectiveStage ?? conveyor.currentStage;
  const stageMeta = STAGE_META[effectiveStage] ?? STAGE_META[STAGES.SECTION_1];
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;

  const toDelete = [];
  const toUpdate = [];
  const collisions = [];
  const illusionsPassed = [];

  for (const tok of scene.tokens) {
    const role = tok.getFlag(MODULE_ID, "entityRole");
    if (!role) continue;

    const { row } = tokenToGridCell(tok, gridSize, offset);

    // Corrupted Reindeer Bosses weave laterally across lanes in Band 2 instead of scrolling off
    if (role === "boss") {
      const currentLanes = getTokenOccupiedLanes(tok, gridSize, offset);
      const curLane = currentLanes[0] ?? 2;
      const step = curLane === 0 ? 1 : curLane === NUM_LANES - 1 ? -1 : Math.random() < 0.5 ? -1 : 1;
      const nextLane = Math.max(0, Math.min(NUM_LANES - 1, curLane + step));
      const targetCol = laneToCol(nextLane) + Math.floor((LANE_WIDTH_COLS - tok.width) / 2);
      const targetRow = row < BANDS.APPROACH.minRow ? 8 : Math.min(11, Math.max(7, row));
      toUpdate.push({
        _id: tok.id,
        x: offset.offsetX + targetCol * gridSize,
        y: offset.offsetY + targetRow * gridSize
      });
      continue;
    }

    // Aerial Monsters advance from Band 1 -> Band 2 -> Band 3 (flanking sleigh) and stay until defeated
    if (role === "monster") {
      if (row <= BANDS.HORIZON.maxRow) {
        toUpdate.push({ _id: tok.id, y: offset.offsetY + 8 * gridSize });
      } else if (row <= BANDS.APPROACH.maxRow) {
        toUpdate.push({ _id: tok.id, y: offset.offsetY + 15 * gridSize });
      }
      continue;
    }

    // Band 3 (Contact) obstacles/floes/mirages from previous patch scroll off the bottom edge
    if (row >= BANDS.CONTACT.minRow) {
      toDelete.push(tok.id);
      continue;
    }

    // Band 2 (Approach) -> Band 3 (Contact & Vehicle Zone)
    if (row >= BANDS.APPROACH.minRow) {
      const occupiedLanes = getTokenOccupiedLanes(tok, gridSize, offset);
      const hitsSleighLane = occupiedLanes.includes(encounter.laneIndex);
      const mirageType = tok.getFlag(MODULE_ID, "mirageType");

      if (hitsSleighLane) {
        if (mirageType === "illusoryWall") {
          illusionsPassed.push(tok.name);
          toDelete.push(tok.id);
          continue;
        }
        if (role === "obstacle" || mirageType === "cloakedSpire") {
          collisions.push({
            name: mirageType === "cloakedSpire" ? "Cloaked Obsidian Spire" : tok.name,
            damage: tok.getFlag(MODULE_ID, "collisionDamage") ?? "4d10",
            damageType: tok.getFlag(MODULE_ID, "collisionType") ?? "bludgeoning",
            saveDC: tok.getFlag(MODULE_ID, "collisionSaveDC") ?? 15,
            wasCloaked: mirageType === "cloakedSpire" && tok.hidden
          });
          // Unbroken hazard crashes into the sleigh & shatters on impact
          toDelete.push(tok.id);
          continue;
        }
      }

      // Non-colliding obstacles & drifting floes glide down into Band 3
      const nextRow = role === "floe" ? 18 : 17;
      toUpdate.push({ _id: tok.id, y: offset.offsetY + nextRow * gridSize });
      continue;
    }

    // Band 1 (Horizon) -> Band 2 (Approach / Artillery Zone)
    if (row <= BANDS.HORIZON.maxRow) {
      const nextRow = 7 + (row % 3);
      toUpdate.push({ _id: tok.id, y: offset.offsetY + nextRow * gridSize });
    }
  }

  if (toDelete.length) await scene.deleteEmbeddedDocuments("Token", toDelete);
  if (toUpdate.length) await scene.updateEmbeddedDocuments("Token", toUpdate, { animate: true });

  // Reset Truesight reveal for the fresh Horizon wave & increment patch counter
  const nextEncounter = {
    ...encounter,
    patchCount: (encounter.patchCount ?? 0) + 1,
    truesightRevealed: false,
    maneuversUsedThisRound: {
      afterburner: false,
      barrelRoll: false,
      crimsonBeacon: false
    }
  };
  await scene.setFlag(MODULE_ID, "encounter", nextEncounter);

  // Spawn next wave into Band 1 (unless Docked or already on Final Landing Pad)
  const sectionNumber = stageMeta.sectionNumber;
  if (sectionNumber >= 1 && sectionNumber <= 4) {
    await spawnStageWave(scene, sectionNumber, nextEncounter);
  }

  // Post interactive collision chat cards using native dnd5e v6.1.2 enrichers
  for (const col of collisions) {
    const surpriseNote = col.wasCloaked
      ? `<p class="blizzard-warn"><strong>Ambush!</strong> A cloaked mirror-mirage spire materialized directly ahead!</p>`
      : "";
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Impact!" },
      content: `
        <div class="blizzard-card blizzard-card--collision">
          <header><i class="fa-solid fa-burst"></i> <strong>COLLISION: ${col.name}!</strong></header>
          ${surpriseNote}
          <p>The unbroken hazard slams into <strong>Lane ${encounter.laneIndex + 1}</strong>!</p>
          <p><strong>Sleigh / Rider Evasion:</strong> [[/save ability=dex dc=${col.saveDC}]]</p>
          <p><strong>Impact Damage:</strong> [[/damage ${col.damage} type=${col.damageType}]]</p>
          <p class="blizzard-hint">Sleigh Hull AC ${SLEIGH_GEOMETRY.HULL_AC} | Damage Threshold ${SLEIGH_GEOMETRY.DAMAGE_THRESHOLD} (ignore hull hits &lt; 10).</p>
        </div>
      `
    });
  }

  if (illusionsPassed.length) {
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Mirror-Mirage" },
      content: `
        <div class="blizzard-card blizzard-card--mirage">
          <header><i class="fa-solid fa-wand-magic-sparkles"></i> <strong>Illusion Pierced!</strong></header>
          <p>The sleigh hurtles straight through <strong>${illusionsPassed.join(", ")}</strong> — it dissolves into harmless shimmering snowflakes and mirror-dust!</p>
        </div>
      `
    });
  }

  ui.notifications.info(`Patch #${nextEncounter.patchCount} advanced (${stageMeta.shortLabel}).`);
}

/**
 * `[👁️ Viggo Truesight: Reveal Horizon & Mirages]`
 * Reveals all Cloaked Obsidian Spires, marks Illusory Ice Walls as harmless mirages,
 * lifts the Horizon whiteout veil, and posts a tactical scout report to chat.
 */
export async function triggerViggoTruesight(scene) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const offset = getSceneRectOffset(scene);
  const gridSize = scene.grid?.size ?? GRID_SIZE;

  const updates = [];
  const findings = [];

  for (const tok of scene.tokens) {
    const mirageType = tok.getFlag(MODULE_ID, "mirageType");
    const lanes = getTokenOccupiedLanes(tok, gridSize, offset).map((l) => `Lane ${l + 1}`).join("–");

    if (mirageType === "cloakedSpire") {
      updates.push({
        _id: tok.id,
        hidden: false,
        name: "Cloaked Obsidian Spire [REVEALED]"
      });
      findings.push(`<li><strong>${lanes}:</strong> Exposed a hidden <em>Cloaked Obsidian Spire</em>!</li>`);
    } else if (mirageType === "illusoryWall") {
      updates.push({
        _id: tok.id,
        alpha: 0.42,
        name: "Illusory Ice Wall [HARMLESS MIRAGE]"
      });
      findings.push(`<li><strong>${lanes}:</strong> Exposed an <em>Illusory Ice Wall</em> (harmless open air)!</li>`);
    }
  }

  if (updates.length) {
    await scene.updateEmbeddedDocuments("Token", updates);
  }

  await scene.setFlag(MODULE_ID, "encounter", {
    ...encounter,
    truesightRevealed: true
  });

  const summaryHtml = findings.length
    ? `<ul>${findings.join("")}</ul>`
    : `<p>No hidden mirror-mirages detected in the current wave — all visible obstacles are real.</p>`;

  await ChatMessage.create({
    speaker: { alias: "Viggo — 60-ft Truesight Lookout" },
    content: `
      <div class="blizzard-card blizzard-card--truesight">
        <header><i class="fa-solid fa-eye"></i> <strong>Viggo's Truesight: Horizon & Mirages Revealed</strong></header>
        <p>From the lead reindeer mount, Viggo pierces the blizzard whiteout across the Horizon Zone:</p>
        ${summaryHtml}
      </div>
    `
  });
}

/**
 * Purify & hitch a rescued Corrupted Reindeer (`dasher` | `dancer` | `rudolph`):
 *   - Removes its corrupted boss token from the scene
 *   - Updates `encounter.rescued[stagId] = true`
 *   - Adds its non-blocking purified TileDocument to the front harness
 *   - Advances Viggo forward from row 16 -> row 15 when Dasher hitches
 *   - Posts a celebratory chat card announcing unlocked bonuses & maneuver
 */
export async function hitchRescuedReindeer(scene, stagId) {
  if (!scene || !["dasher", "dancer", "rudolph"].includes(stagId)) return;
  const encounter = getEncounterState(scene);
  if (encounter.rescued[stagId]) {
    ui.notifications.info(`${stagId.charAt(0).toUpperCase() + stagId.slice(1)} is already hitched to the sleigh!`);
    return;
  }

  // Remove any active corrupted boss token for this stag
  const bossTokens = scene.tokens.filter((t) => t.getFlag(MODULE_ID, "bossId") === stagId);
  if (bossTokens.length) {
    await scene.deleteEmbeddedDocuments("Token", bossTokens.map((t) => t.id));
  }

  const updatedEncounter = {
    ...encounter,
    rescued: {
      ...encounter.rescued,
      [stagId]: true
    }
  };
  await scene.setFlag(MODULE_ID, "encounter", updatedEncounter);
  await syncVehicleAndHarnessTiles(scene);

  if (stagId === "dasher") {
    await advanceLookoutRiderIfSeated(scene);
  }

  const status = getReindeerStatus(updatedEncounter.rescued);
  const flavor = {
    dasher: {
      title: "Dasher Purified & Hitched!",
      body: "The obsidian splinter shatters in a spray of cyan frost! <strong>Dasher</strong> locks into the front-left harness (Row 15), and Viggo vaults seamlessly forward onto his back.",
      unlock: `<strong>Unlocked:</strong> +${status.pilotingBonus} Piloting (${status.count}/9 Reindeer), <em>Section 2 (Gale & Debris)</em>, and 1/round <strong>Afterburner Surge</strong> (Free 2-Lane Shift).`
    },
    dancer: {
      title: "Dancer Purified & Hitched!",
      body: "The cursed mirror shard dissolves into starlight! <strong>Dancer</strong> locks into the front-right harness (Row 15), giving the sleigh razor-sharp lateral agility.",
      unlock: `<strong>Unlocked:</strong> +${status.pilotingBonus} Piloting (${status.count}/9 Reindeer), <em>Section 3 (Heavy Storm)</em>, and 1/round <strong>Barrel Roll</strong> evasion maneuver.`
    },
    rudolph: {
      title: "Rudolph Purified & Hitched at Lead Point!",
      body: "The fractured curse breaks—and <strong>Rudolph</strong> takes single lead point at Row 14, unleashing his radiant <strong>Crimson Guiding Beacon</strong> straight through the blizzard!",
      unlock: `<strong>Unlocked:</strong> +${status.pilotingBonus} Piloting (${status.count}/9 Reindeer), <em>Section 4 (Maelstrom Gauntlet)</em>, <em>Final Landing Pad</em>, and the dynamic <strong>Crimson Beacon Cone</strong>!`
    }
  }[stagId];

  await ChatMessage.create({
    speaker: { alias: "Blizzard Sleighride — Harness Team" },
    content: `
      <div class="blizzard-card blizzard-card--rescue">
        <header><i class="fa-solid fa-sparkles"></i> <strong>${flavor.title}</strong></header>
        <p>${flavor.body}</p>
        <p>${flavor.unlock}</p>
      </div>
    `
  });
}

/**
 * Post an enriched dnd5e v6.1.2 Pilot Check prompt card to chat with current DC & bonuses.
 */
export async function postPilotCheckCard(scene) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const conveyor = getConveyorState(scene);
  const effectiveStage = evaluateConveyorFrame(conveyor, Date.now()).effectiveStage ?? conveyor.currentStage;
  const summary = computePilotCheckSummary(effectiveStage, encounter);
  const stageMeta = STAGE_META[effectiveStage] ?? STAGE_META[STAGES.SECTION_1];

  const runnerWarning = summary.damagedRunner
    ? `<p class="blizzard-warn"><i class="fa-solid fa-triangle-exclamation"></i> <strong>Damaged Runner (&lt;75 HP):</strong> +2 DC drag penalty applied (or roll with Disadvantage).</p>`
    : "";

  await ChatMessage.create({
    speaker: { alias: "Emmet Galloway — Sleigh Piloting" },
    content: `
      <div class="blizzard-card blizzard-card--pilot">
        <header><i class="fa-solid fa-compass"></i> <strong>Piloting Check — ${stageMeta.label}</strong></header>
        <p><strong>Target DC ${summary.effectiveDC}</strong> (Base ${summary.baseDC}${summary.crosswind ? ` + ${summary.crosswind} ${summary.crosswindLabel} Crosswind` : ""}${summary.runnerPenalty ? ` + ${summary.runnerPenalty} Damaged Runner` : ""})</p>
        <p><strong>Reindeer Harness Bonus:</strong> <strong>+${summary.totalBonus}</strong> (${summary.reindeerCount}/9 Reindeer Hitched)</p>
        ${runnerWarning}
        <p class="blizzard-rolls">
          [[/check skill=ani dc=${summary.effectiveDC}]] &nbsp;|&nbsp;
          [[/check skill=ath dc=${summary.effectiveDC}]] &nbsp;|&nbsp;
          [[/check skill=acr dc=${summary.effectiveDC}]]
        </p>
      </div>
    `
  });
}

/**
 * Trigger one of the 1/round unlocked Reindeer Maneuvers and post an interactive chat card.
 */
export async function triggerReindeerManeuver(scene, maneuverKey) {
  if (!scene) return;
  const encounter = getEncounterState(scene);

  const defs = {
    afterburner: {
      req: "dasher",
      title: "Dasher — Afterburner Surge (1/Round)",
      body: "Dasher unleashes a supersonic burst of arctic gale-force! The sleigh executes an immediate <strong>Free 2-Lane Shift</strong> (no piloting penalty) and surges ahead through heavy wind.",
      enricher: "Optional boost control check: [[/check skill=ani dc=12]]"
    },
    barrelRoll: {
      req: "dancer",
      title: "Dancer — Barrel Roll (1/Round)",
      body: "Dancer banks the entire harness vertically on a dime! The sleigh rolls past a colliding hazard or aerial dive-bomb — grant <strong>Advantage</strong> on the evasion save (or negate one hull hit).",
      enricher: "Evasion Save: [[/save ability=dex dc=15]] &nbsp;|&nbsp; Hang-On Check for Outriders: [[/check skill=acr dc=13]]"
    },
    crimsonBeacon: {
      req: "rudolph",
      title: "Rudolph — Crimson Guiding Beacon (1/Round)",
      body: "Rudolph's ruby nose blazes like a lighthouse through the Maelstrom! Blinding whiteout is carved clear across the sleigh's lane and adjacent lanes, granting Advantage on Horizon ranged attacks and revealing illusions in the beam.",
      enricher: "Maelstrom Navigation Check: [[/check skill=ani dc=14]]"
    }
  };

  const def = defs[maneuverKey];
  if (!def) return;
  if (!encounter.rescued[def.req]) {
    ui.notifications.warn(`Rescue and hitch ${def.req} first to unlock this maneuver!`);
    return;
  }

  await scene.setFlag(MODULE_ID, "encounter", {
    ...encounter,
    maneuversUsedThisRound: {
      ...encounter.maneuversUsedThisRound,
      [maneuverKey]: true
    }
  });

  if (maneuverKey === "crimsonBeacon") {
    await triggerViggoTruesight(scene);
  }

  await ChatMessage.create({
    speaker: { alias: "Blizzard Sleighride — Reindeer Maneuver" },
    content: `
      <div class="blizzard-card blizzard-card--maneuver">
        <header><i class="fa-solid fa-bolt"></i> <strong>${def.title}</strong></header>
        <p>${def.body}</p>
        <p class="blizzard-hint">${def.enricher}</p>
      </div>
    `
  });
}

/**
 * Adjust Sleigh Hull HP (applying Damage Threshold 10 optional notice and <75 HP Damaged Runner status).
 */
export async function adjustSleighHullHp(scene, deltaHp) {
  if (!scene) return;
  const encounter = getEncounterState(scene);
  const prevHp = encounter.hullHp ?? SLEIGH_GEOMETRY.MAX_HULL_HP;
  const maxHp = encounter.maxHullHp ?? SLEIGH_GEOMETRY.MAX_HULL_HP;
  const nextHp = Math.max(0, Math.min(maxHp, prevHp + deltaHp));

  await scene.setFlag(MODULE_ID, "encounter", {
    ...encounter,
    hullHp: nextHp
  });

  if (prevHp >= SLEIGH_GEOMETRY.DAMAGED_RUNNER_THRESHOLD && nextHp < SLEIGH_GEOMETRY.DAMAGED_RUNNER_THRESHOLD) {
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Hull Status" },
      content: `
        <div class="blizzard-card blizzard-card--collision">
          <header><i class="fa-solid fa-wrench"></i> <strong>Damaged Runner! (${nextHp}/${maxHp} HP)</strong></header>
          <p>Ice fractures along the starboard steel runner! Piloting checks now suffer <strong>+2 DC drag</strong> until Brynnar or Hilti repairs the hull above 75 HP.</p>
        </div>
      `
    });
  } else if (nextHp === 0) {
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Hull Critical!" },
      content: `
        <div class="blizzard-card blizzard-card--collision">
          <header><i class="fa-solid fa-skull-crossbones"></i> <strong>Sleigh Hull Shattered (0 HP)!</strong></header>
          <p>The sleigh frame buckles in the gale! Everyone aboard must grab the harness or brace: [[/save ability=dex dc=16]]!</p>
        </div>
      `
    });
  }
}

/**
 * Hook handler for when an unlinked Actor's HP hits 0 on an active Blizzard Sleighride scene:
 *   - Obstacles (Cracked Iceberg, Massive Ice Shard, Cloaked Obsidian Spire) shatter & clear the lane!
 *   - Corrupted Reindeer bosses notify GM that non-lethal knockout purification is ready!
 */
export async function handleActorHpChange(actor, changes) {
  const newHp = foundry.utils.getProperty(changes, "system.attributes.hp.value");
  if (newHp === undefined || newHp > 0) return;

  const tokenDoc = actor.token;
  const scene = tokenDoc?.parent ?? canvas.scene;
  if (!tokenDoc || !scene?.getFlag(MODULE_ID, "active")) return;

  const role = tokenDoc.getFlag(MODULE_ID, "entityRole");
  if (role === "obstacle" || tokenDoc.getFlag(MODULE_ID, "mirageType") === "cloakedSpire") {
    const lanes = getTokenOccupiedLanes(tokenDoc, scene.grid?.size ?? GRID_SIZE, getSceneRectOffset(scene))
      .map((l) => `Lane ${l + 1}`)
      .join("–");
    const name = tokenDoc.name;
    await scene.deleteEmbeddedDocuments("Token", [tokenDoc.id]);
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Lane Cleared!" },
      content: `
        <div class="blizzard-card blizzard-card--shatter">
          <header><i class="fa-solid fa-icicles"></i> <strong>${name} Shattered!</strong></header>
          <p>Reduced to 0 HP, <strong>${name}</strong> explodes into harmless glacial powder, clearing <strong>${lanes}</strong>!</p>
        </div>
      `
    });
  } else if (role === "boss") {
    const bossId = tokenDoc.getFlag(MODULE_ID, "bossId");
    ui.notifications.info(
      `${tokenDoc.name} reached 0 HP! Click [Hitch ${bossId?.toUpperCase()}] in the Director HUD to purify and hitch them.`
    );
  }
}

const _envSyncInFlight = new Set();

/**
 * Automatically synchronize scene Crosswind penalty and Foundry Scene Weather
 * when entering a new encounter section (without overriding manual mid-stage GM tweaks).
 */
export async function applyStageEnvironment(scene, stageId, { force = false, silent = false } = {}) {
  if (!scene || !scene.getFlag(MODULE_ID, "active")) return false;
  const lockKey = scene.id ?? "active";
  if (_envSyncInFlight.has(lockKey)) return false;

  const spec = getStageEnvironmentSpec(stageId);
  const rawEncounter = scene.getFlag(MODULE_ID, "encounter") ?? {};
  const sectionChanged = force || rawEncounter.environmentSection !== spec.sectionNumber;
  const resolvedWeather = resolveWeatherEffectId(spec.weatherKey);
  const weatherSpecChanged = Boolean(resolvedWeather) && rawEncounter.environmentWeather !== resolvedWeather;
  const weatherMissing = Boolean(resolvedWeather) && !scene.weather;

  if (!sectionChanged && !weatherSpecChanged && !weatherMissing) return false;

  const updateData = {};
  if (sectionChanged) {
    updateData[`flags.${MODULE_ID}.encounter.environmentSection`] = spec.sectionNumber;
    updateData[`flags.${MODULE_ID}.encounter.crosswindPenalty`] = spec.crosswindPenalty;
    updateData[`flags.${MODULE_ID}.encounter.environmentWeather`] = resolvedWeather;
    if (resolvedWeather !== (scene.weather ?? "")) {
      updateData.weather = resolvedWeather;
    }
  } else if (weatherSpecChanged || weatherMissing) {
    updateData[`flags.${MODULE_ID}.encounter.environmentWeather`] = resolvedWeather;
    if (resolvedWeather !== (scene.weather ?? "")) {
      updateData.weather = resolvedWeather;
    }
  }

  if (!Object.keys(updateData).length) return false;

  _envSyncInFlight.add(lockKey);
  try {
    await scene.update(updateData);
  } finally {
    _envSyncInFlight.delete(lockKey);
  }

  if (sectionChanged && !silent && spec.sectionNumber >= 2 && spec.sectionNumber <= 5) {
    const stageShort = STAGE_META[stageId]?.shortLabel ?? `Stage ${spec.sectionNumber}`;
    ui.notifications?.info(
      `${stageShort}: Crosswind set to ${spec.crosswindLabel} (+${spec.crosswindPenalty} DC) • Weather: ${spec.weatherLabel}.`
    );
  }
  return true;
}

/**
 * Reset the entire Blizzard Sleighride encounter back to the beginning (Snowglobe Edge):
 * deletes spawned hazards/monsters/bosses, resets hull/reindeer/conveyor/wind/weather,
 * restores the Base 6 reindeer + sleigh in Lane 3, and re-seats current scene party tokens.
 */
export async function resetEncounterToBeginning(scene) {
  if (!scene) return;
  const prevEncounter = getEncounterState(scene);
  const maxHullHp = prevEncounter.maxHullHp || SLEIGH_GEOMETRY.MAX_HULL_HP;

  // 1. Delete all spawned obstacles, floes, mirages, monsters, and corrupted boss tokens
  const spawnedRoles = new Set(["obstacle", "floe", "mirage", "monster", "boss"]);
  const spawnedIds = scene.tokens
    .filter(
      (t) =>
        spawnedRoles.has(t.getFlag(MODULE_ID, "entityRole")) ||
        Boolean(t.getFlag(MODULE_ID, "blueprintKey"))
    )
    .map((t) => t.id);
  if (spawnedIds.length) {
    await scene.deleteEmbeddedDocuments("Token", spawnedIds);
  }

  // 2. Reset conveyor, encounter state, crosswind (Calm +0), and scene weather (Snow)
  const snowWeather = resolveWeatherEffectId(getStageEnvironmentSpec(STAGES.DOCKED).weatherKey);
  const freshEncounter = {
    ...defaultEncounterState(),
    maxHullHp,
    hullHp: maxHullHp,
    showLaneDividers: prevEncounter.showLaneDividers,
    showWhiteoutMask: prevEncounter.showWhiteoutMask,
    outriderPlacement: prevEncounter.outriderPlacement,
    environmentSection: 0,
    environmentWeather: snowWeather
  };

  await scene.update({
    weather: snowWeather,
    [`flags.${MODULE_ID}.conveyor`]: defaultConveyorState(),
    [`flags.${MODULE_ID}.encounter`]: freshEncounter
  });

  // 3. Restore Sleigh + Base 6 Reindeer tiles in Lane 3 and re-seat active scene party tokens
  await syncVehicleAndHarnessTiles(scene);
  if (getPartyRideableTokens(scene).length > 0) {
    await autoSeatPartyTokens(scene, freshEncounter.outriderPlacement, {
      includeUnplacedActors: false,
      silent: true
    });
  }
  await syncPartyAttachmentFlags(scene);

  ui.notifications?.info(
    "Blizzard Sleighride reset to Snowglobe Edge (6/9 Reindeer, 150/150 HP, Calm wind, Snow weather)."
  );
}
