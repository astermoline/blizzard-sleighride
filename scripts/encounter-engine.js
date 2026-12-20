import {
  BANDS,
  GRID_SIZE,
  LANE_WIDTH_COLS,
  MODULE_ID,
  NUM_LANES,
  SLEIGH_GEOMETRY,
  STAGE_META,
  STAGES,
  colToLane,
  laneToCol
} from "./constants.js";
import { getArtPath } from "./settings.js";
import {
  advanceLookoutRiderIfSeated,
  getConveyorState,
  getEncounterState,
  syncVehicleAndHarnessTiles
} from "./sleigh-controller.js";
import { getReindeerStatus, getSceneRectOffset, tokenToGridCell } from "./sleigh-geometry.js";

const ACTOR_FOLDER_NAME = "Blizzard Sleighride";

/**
 * Pure helper to determine which lanes (0..4) a token occupies.
 */
export function getTokenOccupiedLanes(tokenDoc, gridSize = GRID_SIZE, { offsetX = 0 } = {}) {
  const localX = (tokenDoc.x ?? 0) - offsetX;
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
  const miloBonus = encounter.miloCounterweight ? 2 : 0;
  const runnerPenalty = damagedRunner ? 2 : 0;

  // Net bonus granted to the driver from reindeer + Milo counterweight
  const totalBonus = reindeer.pilotingBonus + miloBonus;
  // Adjusted DC reflects crosswind + damaged runner drag
  const effectiveDC = baseDC + crosswind + runnerPenalty;

  return {
    baseDC,
    crosswind,
    runnerPenalty,
    damagedRunner,
    reindeerBonus: reindeer.pilotingBonus,
    reindeerCount: reindeer.count,
    miloBonus,
    totalBonus,
    effectiveDC
  };
}

/**
 * Canonical Actor Blueprints for dnd5e v6.1.2 (Foundry v14).
 */
function buildActorBlueprints() {
  const splinterCureHtml = `
    <p><strong>Obsidian Mirror-Splinter (Corruption Cure):</strong> A jagged shard of cursed mirror-ice is lodged in this stag's brow. The stag can be purified and hitched to the sleigh by any of the following:</p>
    <ul>
      <li>While the stag is <em>Grappled</em>, <em>Restrained</em>, or <em>Prone</em>, succeed on a DC 16 check: [[/check skill=slt dc=16]], [[/check skill=med dc=16]], or [[/check skill=ani dc=16]] to extract the splinter.</li>
      <li>Cast <em>Remove Curse</em> or <em>Greater Restoration</em> on the stag.</li>
      <li>Reduce the stag to <strong>0 HP non-lethally</strong> to knock it out and shatter the mirror-splinter.</li>
    </ul>
  `;

  return [
    {
      key: "crackedIceberg",
      name: "Cracked Iceberg (1-Lane)",
      artKey: "crackedIceberg",
      role: "obstacle",
      tokenWidth: 3,
      tokenHeight: 2,
      collisionDamage: "4d10",
      collisionType: "bludgeoning",
      collisionSaveDC: 14,
      actorData: {
        name: "Cracked Iceberg (1-Lane)",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 13, calc: "flat" },
            hp: { value: 30, max: 30 }
          },
          details: {
            cr: 0,
            biography: {
              value: "<p><strong>1-Lane Glacial Hazard.</strong> AC 13, 30 HP. Shatters cleanly when reduced to 0 HP, clearing the flight lane. On collision with the sleigh: [[/save ability=dex dc=14]] or take [[/damage 4d10 type=bludgeoning]] (half on success; Hull Damage Threshold 10).</p>"
            }
          },
          traits: {
            size: "lg",
            di: { value: ["poison", "psychic"] },
            dv: { value: ["bludgeoning", "thunder"] }
          }
        }
      }
    },
    {
      key: "massiveIceShard",
      name: "Massive Ice Shard (2-Lane)",
      artKey: "massiveIceShard",
      role: "obstacle",
      tokenWidth: 7,
      tokenHeight: 3,
      collisionDamage: "6d10",
      collisionType: "bludgeoning",
      collisionSaveDC: 15,
      actorData: {
        name: "Massive Ice Shard (2-Lane)",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 14, calc: "flat" },
            hp: { value: 45, max: 45 }
          },
          details: {
            cr: 0,
            biography: {
              value: "<p><strong>2-Lane Towering Ice Ridge.</strong> AC 14, 45 HP. Shatters cleanly when reduced to 0 HP. On collision: [[/save ability=dex dc=15]] or take [[/damage 6d10 type=bludgeoning]] (Hull Damage Threshold 10).</p>"
            }
          },
          traits: {
            size: "grg",
            di: { value: ["poison", "psychic"] },
            dv: { value: ["thunder"] }
          }
        }
      }
    },
    {
      key: "driftingIceFloe",
      name: "Drifting Ice Floe",
      artKey: "driftingIceFloe",
      role: "floe",
      tokenWidth: 3,
      tokenHeight: 3,
      collisionDamage: null,
      collisionType: null,
      collisionSaveDC: null,
      actorData: {
        name: "Drifting Ice Floe",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 10, calc: "flat" },
            hp: { value: 50, max: 50 }
          },
          details: {
            cr: 0,
            biography: {
              value: "<p><strong>Non-Blocking Stepping Platform.</strong> Safe flat ice floe for dismounted outriders (Milo / Noatak) to vault onto while intercepting Corrupted Reindeer or flanking obstacles.</p>"
            }
          },
          traits: { size: "huge" }
        }
      }
    },
    {
      key: "illusoryIceWall",
      name: "Illusory Ice Wall",
      artKey: "illusoryIceWall",
      role: "mirage",
      mirageType: "illusoryWall",
      tokenWidth: 4,
      tokenHeight: 2,
      collisionDamage: null,
      collisionType: null,
      collisionSaveDC: null,
      actorData: {
        name: "Illusory Ice Wall",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 12, calc: "flat" },
            hp: { value: 1, max: 1 }
          },
          details: {
            cr: 0,
            biography: {
              value: "<p><strong>Mirror-Mirage Hazard (Illusion).</strong> Appears as a solid glacial wall to normal sight, but is harmless open air. Immediately exposed by Viggo's 60-ft Truesight.</p>"
            }
          },
          traits: { size: "huge" }
        }
      }
    },
    {
      key: "cloakedObsidianSpire",
      name: "Cloaked Obsidian Spire",
      artKey: "cloakedObsidianSpire",
      role: "mirage",
      mirageType: "cloakedSpire",
      tokenWidth: 3,
      tokenHeight: 3,
      collisionDamage: "5d10",
      collisionType: "piercing",
      collisionSaveDC: 16,
      actorData: {
        name: "Cloaked Obsidian Spire",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 15, calc: "flat" },
            hp: { value: 35, max: 35 }
          },
          details: {
            cr: 0,
            biography: {
              value: "<p><strong>Cloaked Mirror-Mirage Spire.</strong> Hidden by mirror-glamour until exposed by Viggo's Truesight (or collision!). On collision: [[/save ability=dex dc=16]] or take [[/damage 5d10 type=piercing]].</p>"
            }
          },
          traits: { size: "lg", di: { value: ["poison", "psychic"] } }
        }
      }
    },
    {
      key: "frostPeryton",
      name: "Frost-Winged Peryton",
      artKey: "frostPeryton",
      role: "monster",
      tokenWidth: 1,
      tokenHeight: 1,
      actorData: {
        name: "Frost-Winged Peryton",
        type: "npc",
        system: {
          abilities: {
            str: { value: 16 }, dex: { value: 15 }, con: { value: 14 },
            int: { value: 9 }, wis: { value: 13 }, cha: { value: 10 }
          },
          attributes: {
            ac: { flat: 14, calc: "flat" },
            hp: { value: 58, max: 58 },
            movement: { fly: 60, walk: 20 }
          },
          details: {
            cr: 4,
            biography: {
              value: "<p><strong>Storm Aerial Harasser (Sections 3–4).</strong> Dive-bombs harness riders and outriders. Gore/Talons: +6 to hit, [[/damage 2d8+3 type=piercing]] + [[/damage 2d6 type=cold]].</p>"
            }
          },
          traits: { size: "med", dr: { value: ["cold"] } }
        }
      }
    },
    {
      key: "mirrorHawk",
      name: "Mirror-Hawk",
      artKey: "mirrorHawk",
      role: "monster",
      tokenWidth: 1,
      tokenHeight: 1,
      actorData: {
        name: "Mirror-Hawk",
        type: "npc",
        system: {
          abilities: {
            str: { value: 12 }, dex: { value: 18 }, con: { value: 12 },
            int: { value: 8 }, wis: { value: 15 }, cha: { value: 11 }
          },
          attributes: {
            ac: { flat: 15, calc: "flat" },
            hp: { value: 45, max: 45 },
            movement: { fly: 70, walk: 10 }
          },
          details: {
            cr: 3,
            biography: {
              value: "<p><strong>Storm Aerial Harasser (Sections 3–4).</strong> Faceted mirror-feathers flash blinding light ([[/save ability=con dc=14]]) and slash riders for [[/damage 2d6+4 type=slashing]].</p>"
            }
          },
          traits: { size: "med", dr: { value: ["cold", "radiant"] } }
        }
      }
    },
    {
      key: "corruptedDasher",
      name: "Corrupted Dasher",
      artKey: "corruptedDasher",
      role: "boss",
      bossId: "dasher",
      tokenWidth: 2,
      tokenHeight: 2,
      actorData: {
        name: "Corrupted Dasher",
        type: "npc",
        system: {
          abilities: {
            str: { value: 20 }, dex: { value: 18 }, con: { value: 16 },
            int: { value: 10 }, wis: { value: 14 }, cha: { value: 14 }
          },
          attributes: {
            ac: { flat: 16, calc: "flat" },
            hp: { value: 119, max: 119 },
            movement: { fly: 80, walk: 60 }
          },
          details: {
            cr: 8,
            biography: {
              value: `<p><strong>Section 1 Boss — Gale-Breaker Stag (CR 8).</strong> Weaves laterally across lanes ahead of the sleigh, trailing sonic frost shockwaves ([[/save ability=dex dc=15]] or [[/damage 3d8 type=cold]]).</p>${splinterCureHtml}<p><strong>Purified Reward:</strong> +2 Piloting (7/9 Reindeer), unlocks <em>Section 2 (Gale & Debris)</em>, and grants 1/round <strong>Afterburner Surge</strong> (Free 2-Lane Shift).</p>`
            }
          },
          traits: { size: "lg", dr: { value: ["cold", "lightning"] } }
        }
      }
    },
    {
      key: "corruptedDancer",
      name: "Corrupted Dancer",
      artKey: "corruptedDancer",
      role: "boss",
      bossId: "dancer",
      tokenWidth: 2,
      tokenHeight: 2,
      actorData: {
        name: "Corrupted Dancer",
        type: "npc",
        system: {
          abilities: {
            str: { value: 16 }, dex: { value: 22 }, con: { value: 16 },
            int: { value: 11 }, wis: { value: 15 }, cha: { value: 16 }
          },
          attributes: {
            ac: { flat: 17, calc: "flat" },
            hp: { value: 114, max: 114 },
            movement: { fly: 75, walk: 50 }
          },
          details: {
            cr: 8,
            biography: {
              value: `<p><strong>Section 2 Boss — Razor-Pirouette Stag (CR 8).</strong> Darts effortlessly between lanes amidst gale debris, flinging mirror-shard volleys ([[/save ability=dex dc=16]] or [[/damage 3d10 type=slashing]]).</p>${splinterCureHtml}<p><strong>Purified Reward:</strong> +4 Piloting (8/9 Reindeer), unlocks <em>Section 3 (Heavy Storm)</em>, and grants 1/round <strong>Barrel Roll</strong> evasion maneuver.</p>`
            }
          },
          traits: { size: "lg", dr: { value: ["cold", "force"] } }
        }
      }
    },
    {
      key: "corruptedRudolph",
      name: "Corrupted Rudolph",
      artKey: "corruptedRudolph",
      role: "boss",
      bossId: "rudolph",
      tokenWidth: 2,
      tokenHeight: 2,
      actorData: {
        name: "Corrupted Rudolph",
        type: "npc",
        system: {
          abilities: {
            str: { value: 18 }, dex: { value: 18 }, con: { value: 18 },
            int: { value: 12 }, wis: { value: 16 }, cha: { value: 18 }
          },
          attributes: {
            ac: { flat: 17, calc: "flat" },
            hp: { value: 136, max: 136 },
            movement: { fly: 80, walk: 55 }
          },
          details: {
            cr: 9,
            biography: {
              value: `<p><strong>Section 3 Boss — Fractured Beacon Stag (CR 9).</strong> His cursed crimson glare fires searing storm-beams through the blizzard ([[/save ability=con dc=16]] or [[/damage 4d8 type=radiant]] + blinded until end of next turn).</p>${splinterCureHtml}<p><strong>Purified Reward:</strong> +6 Piloting (9/9 Reindeer), unlocks <em>Section 4 (Maelstrom Gauntlet)</em> & <em>Final Landing Pad</em>, and activates the <strong>Crimson Guiding Beacon</strong> cone.</p>`
            }
          },
          traits: { size: "lg", dr: { value: ["cold", "radiant", "thunder"] } }
        }
      }
    }
  ];
}

const BLUEPRINTS_BY_KEY = new Map(buildActorBlueprints().map((b) => [b.key, b]));

/**
 * Ensure all targetable dnd5e v6.1.2 encounter Actors exist in the World (under folder "Blizzard Sleighride").
 */
export async function ensureEncounterActors() {
  let folder = game.folders.find((f) => f.type === "Actor" && f.name === ACTOR_FOLDER_NAME);
  if (!folder) {
    folder = await Folder.create({
      name: ACTOR_FOLDER_NAME,
      type: "Actor",
      color: "#1e5b8c"
    });
  }

  const created = [];
  const actorsByKey = new Map();

  for (const bp of buildActorBlueprints()) {
    const img = getArtPath(bp.artKey);
    let actor = game.actors.find(
      (a) => a.getFlag(MODULE_ID, "blueprintKey") === bp.key || a.name === bp.name
    );

    if (!actor) {
      const data = foundry.utils.deepClone(bp.actorData);
      data.img = img;
      data.folder = folder.id;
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
          entityRole: bp.role
        }
      };
      actor = await Actor.create(data);
      created.push(actor.name);
    }
    actorsByKey.set(bp.key, actor);
  }

  if (created.length) {
    ui.notifications.info(`Provisioned ${created.length} dnd5e v6.1.2 Blizzard Sleighride Actor(s).`);
  }
  return actorsByKey;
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

  if (sectionNumber <= 1) {
    // Section 1 (Outer Void): 1-2 Cracked Icebergs, 1 Drifting Ice Floe, occasional Illusory Ice Wall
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
        await postBossInterceptCard("Corrupted Dasher", "Section 1 — Outer Void", lanes[3] + 1);
      }
    }
  } else if (sectionNumber === 2) {
    // Section 2 (Gale & Debris): 1 Massive Ice Shard (2-lane) + Cracked Iceberg + Floe or Mirage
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
    if (!encounter.rescued.dancer && !hasActiveBoss(scene, "dancer")) {
      const boss = await spawnEncounterEntity(scene, "corruptedDancer", lanes[0], 3);
      if (boss) {
        spawned.push(boss);
        await postBossInterceptCard("Corrupted Dancer", "Section 2 — Gale & Debris", lanes[0] + 1);
      }
    }
  } else if (sectionNumber === 3) {
    // Section 3 (Heavy Storm): Massive Shard + Mirror-Mirage + Aerial Storm Monster + Corrupted Rudolph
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
        await postBossInterceptCard("Corrupted Rudolph", "Section 3 — Heavy Storm", lanes[0] + 1);
      }
    }
  } else if (sectionNumber === 4) {
    // Section 4 (Maelstrom Gauntlet): Massive Shard + Cracked Iceberg + Cloaked Spire + Aerial Monster
    const twoLaneStart = Math.floor(Math.random() * 4);
    spawned.push(await spawnEncounterEntity(scene, "massiveIceShard", twoLaneStart, 1));
    const others = [0, 1, 2, 3, 4].filter((l) => l !== twoLaneStart && l !== twoLaneStart + 1);
    if (others[0] !== undefined) {
      spawned.push(await spawnEncounterEntity(scene, "crackedIceberg", others[0], 1));
    }
    if (others[1] !== undefined) {
      spawned.push(await spawnEncounterEntity(scene, "cloakedObsidianSpire", others[1], 2));
    }
    if (others[2] !== undefined) {
      spawned.push(
        await spawnEncounterEntity(
          scene,
          Math.random() < 0.5 ? "frostPeryton" : "mirrorHawk",
          others[2],
          2
        )
      );
    }
  }

  return spawned.filter(Boolean);
}

function hasActiveBoss(scene, bossId) {
  return scene.tokens.some((t) => t.getFlag(MODULE_ID, "bossId") === bossId);
}

async function postBossInterceptCard(bossName, sectionLabel, laneNumber) {
  await ChatMessage.create({
    speaker: { alias: "Blizzard Sleighride — Boss Intercept" },
    content: `
      <div class="blizzard-card blizzard-card--boss">
        <header><i class="fa-solid fa-skull"></i> <strong>${bossName} Intercepts in Lane ${laneNumber}!</strong></header>
        <p>Out of the <em>${sectionLabel}</em> bounds <strong>${bossName}</strong>, eyes blazing around a jagged <strong>Obsidian Mirror-Splinter</strong>!</p>
        <p class="blizzard-hint"><strong>Cure Rules:</strong> Grapple/Restrain/Prone + [[/check skill=slt dc=16]] / [[/check skill=med dc=16]] / [[/check skill=ani dc=16]], cast <em>Remove Curse</em> / <em>Greater Restoration</em>, or drop to 0 HP non-lethally.</p>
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
  const stageMeta = STAGE_META[conveyor.currentStage] ?? STAGE_META[STAGES.SECTION_1];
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
  const summary = computePilotCheckSummary(conveyor.currentStage, encounter);
  const stageMeta = STAGE_META[conveyor.currentStage] ?? STAGE_META[STAGES.SECTION_1];

  const runnerWarning = summary.damagedRunner
    ? `<p class="blizzard-warn"><i class="fa-solid fa-triangle-exclamation"></i> <strong>Damaged Runner (&lt;75 HP):</strong> +2 DC drag penalty applied (or roll with Disadvantage).</p>`
    : "";

  await ChatMessage.create({
    speaker: { alias: "Emmet Galloway — Sleigh Piloting" },
    content: `
      <div class="blizzard-card blizzard-card--pilot">
        <header><i class="fa-solid fa-compass"></i> <strong>Piloting Check — ${stageMeta.label}</strong></header>
        <p><strong>Target DC ${summary.effectiveDC}</strong> (Base ${summary.baseDC}${summary.crosswind ? ` + ${summary.crosswind} Crosswind` : ""}${summary.runnerPenalty ? ` + ${summary.runnerPenalty} Damaged Runner` : ""})</p>
        <p><strong>Harness & Outrider Bonus:</strong> <strong>+${summary.totalBonus}</strong> (+${summary.reindeerBonus} from ${summary.reindeerCount}/9 Reindeer${summary.miloBonus ? " + 2 Milo Side-Runner Counterweight" : ""})</p>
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
