import { MODULE_ID } from "./constants.js";

/**
 * Increment whenever creature/hazard statblocks or embedded items/activities change
 * so existing World Actors in the "Blizzard Sleighride" folder auto-upgrade cleanly.
 */
export const BLUEPRINT_VERSION = 3;

const ICONS = Object.freeze({
  multiattack: "icons/skills/melee/blade-tips-triple-steel.webp",
  antler: "icons/creatures/mammals/elk-moose-marked-green.webp",
  talon: "icons/commodities/claws/claw-bird-pink.webp",
  beak: "icons/commodities/bones/beak-hooked-red.webp",
  ranged: "icons/magic/light/projectiles-star-purple.webp",
  beam: "icons/creatures/abilities/dragon-ice-breath-blue.webp",
  cyclone: "icons/magic/air/wind-tornado-cyclone-white.webp",
  gust: "icons/magic/air/air-wave-gust-blue.webp",
  mirror: "icons/magic/air/air-pressure-shield-blue.webp",
  legres: "icons/equipment/shield/targe-steel-blue.webp",
  splinter: "icons/magic/fire/dagger-rune-enchant-teal.webp",
  radiant: "icons/magic/defensive/barrier-shield-dome-pink.webp"
});

const ALPHANUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Generate a deterministic 16-character alphanumeric ID matching Foundry's DocumentIdField.
 */
function makeActivityId(tag) {
  const seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35];
  const hashes = seeds.map((seed, sIdx) => {
    let h = seed >>> 0;
    const str = `${MODULE_ID}:${BLUEPRINT_VERSION}:${sIdx}:${tag}`;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  });

  let id = "";
  for (let i = 0; i < 16; i++) {
    const hIdx = i % 4;
    const shift = Math.floor(i / 4) * 7;
    const v = ((hashes[hIdx] >>> shift) ^ (hashes[(hIdx + 1) % 4] >>> (shift % 13)) ^ (i * 19)) >>> 0;
    id += ALPHANUM[v % ALPHANUM.length];
  }
  return id;
}

function makeDamagePart(number, denomination, type, bonus = "") {
  return {
    number,
    denomination,
    bonus,
    types: [type],
    custom: { enabled: false, formula: "" },
    scaling: { mode: "", number: null, formula: "" }
  };
}

function makeBaseActivityFields(id, {
  type,
  name = "",
  activationType = "action",
  activationValue = 1,
  condition = "",
  rangeUnits = "self",
  rangeValue = "",
  templateType = "",
  templateSize = "",
  templateWidth = "",
  affectsCount = "",
  affectsType = "",
  consumptionTargets = [],
  usesMax = "",
  usesRecovery = [],
  sort = 100000
}) {
  return {
    _id: id,
    type,
    name,
    img: "",
    sort,
    flags: {},
    activation: {
      type: activationType,
      value: activationType === "special" ? null : activationValue,
      condition,
      override: false
    },
    consumption: {
      targets: consumptionTargets,
      scaling: { allowed: false, max: "" },
      spellSlot: true
    },
    description: {
      chatFlavor: "",
      value: ""
    },
    duration: {
      concentration: false,
      value: "",
      units: "inst",
      special: "",
      override: false
    },
    effects: [],
    range: {
      value: rangeValue,
      units: rangeUnits,
      special: "",
      override: false
    },
    target: {
      template: {
        count: "",
        contiguous: false,
        stationary: false,
        type: templateType,
        size: templateSize,
        width: templateWidth,
        height: "",
        units: "ft"
      },
      affects: {
        count: affectsCount,
        type: affectsType,
        choice: false,
        special: ""
      },
      prompt: true,
      override: false
    },
    uses: {
      spent: 0,
      max: usesMax,
      recovery: usesRecovery
    },
    visibility: {
      identifier: "",
      level: { min: null, max: null },
      requireAttunement: false,
      requireIdentification: false,
      requireMagic: false
    }
  };
}

function makeSeededFlags() {
  return {
    [MODULE_ID]: {
      seededItem: true,
      blueprintVersion: BLUEPRINT_VERSION
    }
  };
}

function makePassiveTrait({ name, identifier, img, descriptionHtml, sort = 100000 }) {
  return {
    name,
    type: "feat",
    img,
    sort,
    system: {
      identifier,
      description: { value: descriptionHtml, chat: "" },
      source: { custom: "Blizzard Sleighride", book: "", page: "", license: "", revision: 1, rules: "2024" },
      uses: { max: "", spent: 0, recovery: [] },
      type: { value: "monster", subtype: "" },
      requirements: "",
      properties: ["trait"],
      activities: {},
      enchant: {},
      prerequisites: { level: null, items: [], repeatable: false },
      advancement: {},
      crewed: false
    },
    effects: [],
    flags: makeSeededFlags()
  };
}

function makeUtilityFeature({
  idTag,
  name,
  identifier,
  img,
  activationType = "action",
  activationValue = 1,
  condition = "",
  consumeLegRes = false,
  isTrait = false,
  descriptionHtml,
  activityName = "",
  sort = 100000
}) {
  const actId = makeActivityId(idTag ?? identifier);
  const consumptionTargets = consumeLegRes
    ? [{ type: "attribute", value: "1", target: "resources.legres.value", scaling: {} }]
    : [];

  return {
    name,
    type: "feat",
    img,
    sort,
    system: {
      identifier,
      description: { value: descriptionHtml, chat: "" },
      source: { custom: "Blizzard Sleighride", book: "", page: "", license: "", revision: 1, rules: "2024" },
      uses: { max: "", spent: 0, recovery: [] },
      type: { value: "monster", subtype: "" },
      requirements: "",
      properties: isTrait ? ["trait"] : [],
      activities: {
        [actId]: {
          ...makeBaseActivityFields(actId, {
            type: "utility",
            name: activityName,
            activationType,
            activationValue,
            condition,
            rangeUnits: "self",
            affectsType: consumeLegRes ? "self" : "",
            consumptionTargets
          }),
          roll: {
            formula: "",
            name: "",
            prompt: false,
            visible: false
          }
        }
      },
      enchant: {},
      prerequisites: { level: null, items: [], repeatable: false },
      advancement: {},
      crewed: false
    },
    effects: [],
    flags: makeSeededFlags()
  };
}

function makeNaturalWeapon({
  idTag,
  name,
  identifier,
  img,
  ability,
  isRanged = false,
  reach = 5,
  rangeShort = null,
  rangeLong = null,
  baseDiceNum,
  baseDie,
  baseDamageType,
  extraDamageParts = [],
  extraHtml = "",
  sort = 200000
}) {
  const actId = makeActivityId(idTag ?? identifier);
  const effectiveRange = String(isRanged ? rangeShort : reach);

  return {
    name,
    type: "weapon",
    img,
    sort,
    system: {
      identifier,
      description: {
        value: `<p>[[/attack extended]]. [[/damage extended]].${extraHtml ? ` ${extraHtml}` : ""}</p>`,
        chat: `<p>The [[lookup @name]]{creature} attacks with its [[lookup @item.name]].</p>`
      },
      source: { custom: "Blizzard Sleighride", book: "", page: "", license: "", revision: 1, rules: "2024" },
      quantity: 1,
      weight: { value: 0, units: "lb" },
      price: { value: 0, denomination: "gp" },
      attunement: "",
      attuned: false,
      equipped: true,
      rarity: "",
      identified: true,
      cover: null,
      crewed: false,
      proficient: 1,
      magicalBonus: null,
      mastery: "",
      properties: [],
      ammunition: {},
      type: { value: "natural", baseItem: "" },
      range: {
        value: isRanged ? rangeShort : null,
        long: isRanged ? rangeLong : null,
        reach: isRanged ? null : reach,
        units: "ft"
      },
      uses: { max: "", spent: 0, recovery: [] },
      damage: {
        base: makeDamagePart(baseDiceNum, baseDie, baseDamageType),
        versatile: {
          number: null,
          denomination: null,
          bonus: "",
          types: [],
          custom: { enabled: false, formula: "" },
          scaling: { mode: "", number: null, formula: "" }
        }
      },
      activities: {
        [actId]: {
          ...makeBaseActivityFields(actId, {
            type: "attack",
            name: "",
            activationType: "action",
            rangeUnits: "ft",
            rangeValue: effectiveRange,
            affectsCount: "1",
            affectsType: "creature"
          }),
          attack: {
            ability,
            bonus: "",
            critical: { threshold: null },
            flat: false,
            type: {
              value: isRanged ? "ranged" : "melee",
              classification: "weapon"
            }
          },
          damage: {
            critical: { bonus: "" },
            includeBase: true,
            parts: extraDamageParts.map((p) => makeDamagePart(p.number, p.denomination, p.type, p.bonus ?? ""))
          }
        }
      }
    },
    effects: [],
    flags: makeSeededFlags()
  };
}

function makeSaveFeature({
  idTag,
  name,
  identifier,
  img,
  activationType = "action",
  activationValue = 1,
  rechargeMin = null,
  saveAbility,
  dc,
  onSave = "half",
  damageParts = [],
  templateType = "",
  templateSize = "",
  templateWidth = "",
  rangeFt = null,
  descriptionHtml,
  activityName = "",
  sort = 300000
}) {
  const actId = makeActivityId(idTag ?? identifier);
  const hasRecharge = rechargeMin !== null && rechargeMin !== undefined;
  const uses = hasRecharge
    ? {
        max: "1",
        spent: 0,
        recovery: [{ period: "recharge", formula: String(rechargeMin), type: "recoverAll" }]
      }
    : { max: "", spent: 0, recovery: [] };
  const consumptionTargets = hasRecharge
    ? [{ type: "itemUses", value: "1", target: "", scaling: {} }]
    : [];

  return {
    name,
    type: "feat",
    img,
    sort,
    system: {
      identifier,
      description: { value: descriptionHtml, chat: "" },
      source: { custom: "Blizzard Sleighride", book: "", page: "", license: "", revision: 1, rules: "2024" },
      uses,
      type: { value: "monster", subtype: "" },
      requirements: "",
      properties: [],
      activities: {
        [actId]: {
          ...makeBaseActivityFields(actId, {
            type: "save",
            name: activityName,
            activationType,
            activationValue,
            rangeUnits: rangeFt ? "ft" : "self",
            rangeValue: rangeFt ? String(rangeFt) : "",
            templateType,
            templateSize: templateSize ? String(templateSize) : "",
            templateWidth: templateWidth ? String(templateWidth) : "",
            affectsType: "creature",
            consumptionTargets
          }),
          damage: {
            onSave,
            parts: damageParts.map((p) => makeDamagePart(p.number, p.denomination, p.type, p.bonus ?? ""))
          },
          save: {
            ability: [saveAbility],
            dc: {
              calculation: "",
              formula: String(dc)
            },
            bonus: "",
            visible: true
          }
        }
      },
      enchant: {},
      prerequisites: { level: null, items: [], repeatable: false },
      advancement: {},
      crewed: false
    },
    effects: [],
    flags: makeSeededFlags()
  };
}

function makeAbilities({ str, dex, con, int, wis, cha }, saveProfs = []) {
  const profSet = new Set(saveProfs);
  const scores = { str, dex, con, int, wis, cha };
  const out = {};
  for (const [key, value] of Object.entries(scores)) {
    out[key] = {
      value,
      proficient: profSet.has(key) ? 1 : 0,
      max: null
    };
  }
  return out;
}

function makeHazardItems(key, { name, collisionDamage, collisionType, collisionSaveDC, extraText }) {
  const items = [
    makePassiveTrait({
      name: "Glacial Hazard (Shatters at 0 HP)",
      identifier: "glacial-hazard",
      img: ICONS.mirror,
      descriptionHtml: `<p>${extraText}</p>`,
      sort: 100000
    })
  ];

  if (collisionDamage && collisionType && collisionSaveDC) {
    const match = /^(\d+)d(\d+)$/.exec(collisionDamage);
    const damageParts = match
      ? [{ number: Number(match[1]), denomination: Number(match[2]), type: collisionType }]
      : [];
    items.push(
      makeSaveFeature({
        idTag: `${key}-collision`,
        name: "Sleigh Collision Impact",
        identifier: "sleigh-collision-impact",
        img: ICONS.gust,
        activationType: "special",
        saveAbility: "dex",
        dc: collisionSaveDC,
        onSave: "half",
        damageParts,
        rangeFt: 5,
        activityName: "Collision Save",
        descriptionHtml: `<p>When ${name} collides with the sleigh, roll [[/save ability=dex dc=${collisionSaveDC}]] or take [[/damage ${collisionDamage} type=${collisionType}]] (half on success; Sleigh Hull Damage Threshold 10).</p>`,
        sort: 200000
      })
    );
  }

  return items;
}

function buildSplinterCureHtml(dc) {
  return `
    <p><strong>Obsidian Mirror-Splinter (Corruption Cure):</strong> A jagged shard of cursed mirror-ice is lodged in this stag's brow. The stag can be purified and hitched to the sleigh by any of the following:</p>
    <ul>
      <li>While the stag is <em>Grappled</em>, <em>Restrained</em>, or <em>Prone</em>, succeed on a DC ${dc} check: [[/check skill=slt dc=${dc}]], [[/check skill=med dc=${dc}]], or [[/check skill=ani dc=${dc}]] to extract the splinter.</li>
      <li>Cast <em>Remove Curse</em> or <em>Greater Restoration</em> on the stag.</li>
      <li>Reduce the stag to <strong>0 HP non-lethally</strong> to knock it out and shatter the mirror-splinter.</li>
    </ul>
  `;
}

/**
 * Canonical Actor Blueprints for dnd5e v6.1.2 (Foundry v14), scaled for a large Level 12 party (CR 12 → CR 16).
 * Pure ES module (no Foundry globals at import time) so Node tests verify schemas directly.
 */
export function buildActorBlueprints() {
  return [
    {
      key: "crackedIceberg",
      name: "Cracked Iceberg (1-Lane)",
      artKey: "crackedIceberg",
      role: "obstacle",
      tokenWidth: 3,
      tokenHeight: 2,
      collisionDamage: "6d10",
      collisionType: "bludgeoning",
      collisionSaveDC: 16,
      items: makeHazardItems("crackedIceberg", {
        name: "Cracked Iceberg (1-Lane)",
        collisionDamage: "6d10",
        collisionType: "bludgeoning",
        collisionSaveDC: 16,
        extraText: "1-Lane Glacial Hazard (AC 14, 55 HP). Vulnerable to bludgeoning and thunder; shatters cleanly when reduced to 0 HP, clearing the flight lane."
      }),
      actorData: {
        name: "Cracked Iceberg (1-Lane)",
        type: "npc",
        system: {
          abilities: makeAbilities({ str: 18, dex: 1, con: 16, int: 1, wis: 1, cha: 1 }),
          attributes: {
            ac: { flat: 14, calc: "flat" },
            hp: { value: 55, max: 55, formula: "" }
          },
          details: {
            cr: 0,
            type: { value: "custom", subtype: "", custom: "Glacial Hazard" },
            biography: {
              value: "<p><strong>1-Lane Glacial Hazard (CR 12–16 Tier).</strong> AC 14, 55 HP. Shatters cleanly when reduced to 0 HP, clearing the flight lane. On collision with the sleigh: [[/save ability=dex dc=16]] or take [[/damage 6d10 type=bludgeoning]] (half on success; Hull Damage Threshold 10).</p>"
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
      collisionDamage: "9d10",
      collisionType: "bludgeoning",
      collisionSaveDC: 18,
      items: makeHazardItems("massiveIceShard", {
        name: "Massive Ice Shard (2-Lane)",
        collisionDamage: "9d10",
        collisionType: "bludgeoning",
        collisionSaveDC: 18,
        extraText: "2-Lane Towering Ice Ridge (AC 15, 90 HP). Vulnerable to thunder; shatters cleanly when reduced to 0 HP, clearing both lanes."
      }),
      actorData: {
        name: "Massive Ice Shard (2-Lane)",
        type: "npc",
        system: {
          abilities: makeAbilities({ str: 18, dex: 1, con: 16, int: 1, wis: 1, cha: 1 }),
          attributes: {
            ac: { flat: 15, calc: "flat" },
            hp: { value: 90, max: 90, formula: "" }
          },
          details: {
            cr: 0,
            type: { value: "custom", subtype: "", custom: "Glacial Hazard" },
            biography: {
              value: "<p><strong>2-Lane Towering Ice Ridge (CR 14–16 Tier).</strong> AC 15, 90 HP. Shatters cleanly when reduced to 0 HP. On collision: [[/save ability=dex dc=18]] or take [[/damage 9d10 type=bludgeoning]] (Hull Damage Threshold 10).</p>"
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
      items: [],
      actorData: {
        name: "Drifting Ice Floe",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 11, calc: "flat" },
            hp: { value: 80, max: 80, formula: "" }
          },
          details: {
            cr: 0,
            type: { value: "custom", subtype: "", custom: "Glacial Platform" },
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
      items: [],
      actorData: {
        name: "Illusory Ice Wall",
        type: "npc",
        system: {
          attributes: {
            ac: { flat: 12, calc: "flat" },
            hp: { value: 1, max: 1, formula: "" }
          },
          details: {
            cr: 0,
            type: { value: "custom", subtype: "", custom: "Mirror-Mirage" },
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
      collisionDamage: "8d10",
      collisionType: "piercing",
      collisionSaveDC: 18,
      items: makeHazardItems("cloakedObsidianSpire", {
        name: "Cloaked Obsidian Spire",
        collisionDamage: "8d10",
        collisionType: "piercing",
        collisionSaveDC: 18,
        extraText: "Cloaked Mirror-Mirage Spire (AC 16, 70 HP). Concealed until revealed by Viggo's 60-ft Truesight or impact; shatters cleanly when reduced to 0 HP."
      }),
      actorData: {
        name: "Cloaked Obsidian Spire",
        type: "npc",
        system: {
          abilities: makeAbilities({ str: 18, dex: 1, con: 16, int: 1, wis: 1, cha: 1 }),
          attributes: {
            ac: { flat: 16, calc: "flat" },
            hp: { value: 70, max: 70, formula: "" }
          },
          details: {
            cr: 0,
            type: { value: "custom", subtype: "", custom: "Mirror-Mirage" },
            biography: {
              value: "<p><strong>Cloaked Mirror-Mirage Spire (CR 14–16 Tier).</strong> Hidden by mirror-glamour until exposed by Viggo's Truesight (or collision!). On collision: [[/save ability=dex dc=18]] or take [[/damage 8d10 type=piercing]].</p>"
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
      items: [
        makePassiveTrait({
          name: "Flyby",
          identifier: "flyby",
          img: ICONS.cyclone,
          descriptionHtml: "<p>The peryton doesn't provoke Opportunity Attacks when it flies out of an enemy's reach.</p>",
          sort: 100000
        }),
        makePassiveTrait({
          name: "Frost-Dive Ambush",
          identifier: "frost-dive-ambush",
          img: ICONS.gust,
          descriptionHtml: "<p>If the peryton dives at least 30 feet straight toward a target and hits with <em>Rime-Antler Gore</em> on the same turn, the attack deals an extra [[/damage 3d8 type=cold]] damage. A Large or smaller target (including a harnessed rider or outrider) must succeed on a [[/save ability=str dc=17]] saving throw or be knocked <em>Prone</em> or pulled 5 feet off its perch.</p>",
          sort: 150000
        }),
        makeUtilityFeature({
          idTag: "peryton-multiattack",
          name: "Multiattack",
          identifier: "multiattack",
          img: ICONS.multiattack,
          activationType: "action",
          descriptionHtml: "<p>The peryton makes two attacks: one with its <em>Rime-Antler Gore</em> and one with its <em>Ice-Talon Rake</em>.</p>",
          sort: 200000
        }),
        makeNaturalWeapon({
          idTag: "peryton-gore",
          name: "Rime-Antler Gore",
          identifier: "rime-antler-gore",
          img: ICONS.antler,
          ability: "str",
          reach: 5,
          baseDiceNum: 2,
          baseDie: 8,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 2, denomination: 8, type: "cold" }],
          sort: 250000
        }),
        makeNaturalWeapon({
          idTag: "peryton-talons",
          name: "Ice-Talon Rake",
          identifier: "ice-talon-rake",
          img: ICONS.talon,
          ability: "str",
          reach: 5,
          baseDiceNum: 2,
          baseDie: 6,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 2, denomination: 6, type: "cold" }],
          extraHtml: "A creature hit by this attack has <strong>Disadvantage</strong> on its next piloting or hang-on check before the end of its next turn.",
          sort: 300000
        }),
        makeSaveFeature({
          idTag: "peryton-screech",
          name: "Freezing Screech",
          identifier: "freezing-screech",
          img: ICONS.beam,
          activationType: "action",
          rechargeMin: 5,
          saveAbility: "con",
          dc: 16,
          onSave: "half",
          damageParts: [{ number: 7, denomination: 6, type: "cold" }],
          templateType: "cone",
          templateSize: 30,
          activityName: "Freezing Screech (30-ft Cone)",
          descriptionHtml: "<p>The peryton emits a shrieking blast of blizzard air in a 30-foot cone. Each creature in the cone must make a [[/save ability=con dc=16]] saving throw, taking [[/damage 7d6 type=cold]] damage on a failed save, or half as much on a success. On a failed save, the creature's speed is also halved until the end of its next turn.</p>",
          sort: 350000
        })
      ],
      actorData: {
        name: "Frost-Winged Peryton",
        type: "npc",
        system: {
          abilities: makeAbilities(
            { str: 20, dex: 16, con: 16, int: 9, wis: 14, cha: 11 },
            ["str", "dex", "con"]
          ),
          attributes: {
            ac: { flat: 17, calc: "flat" },
            hp: { value: 135, max: 135, formula: "18d8 + 54" },
            movement: { fly: 60, walk: 20, hover: false, units: "ft" },
            senses: { ranges: { darkvision: 60 }, units: "ft", special: "" }
          },
          skills: {
            prc: { value: 2 },
            ath: { value: 1 },
            ste: { value: 1 }
          },
          details: {
            cr: 8,
            type: { value: "monstrosity", subtype: "", custom: "" },
            biography: {
              value: "<p><strong>Storm Aerial Predator (CR 8 — Sections 3–4).</strong> Dive-bombs harness riders and outriders. Rime-Antler Gore: +8 to hit, [[/damage 2d8+5 type=piercing]] + [[/damage 2d8 type=cold]].</p>"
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
      items: [
        makePassiveTrait({
          name: "Flyby",
          identifier: "flyby",
          img: ICONS.cyclone,
          descriptionHtml: "<p>The mirror-hawk doesn't provoke Opportunity Attacks when it flies out of an enemy's reach.</p>",
          sort: 100000
        }),
        makePassiveTrait({
          name: "Reflective Mirror-Plumage",
          identifier: "reflective-mirror-plumage",
          img: ICONS.mirror,
          descriptionHtml: "<p>The mirror-hawk has <strong>Advantage</strong> on saving throws against illusions and spells that deal radiant damage, and creatures relying on mirror-mirages cannot hide from its 30-foot Truesight.</p>",
          sort: 150000
        }),
        makeUtilityFeature({
          idTag: "hawk-multiattack",
          name: "Multiattack",
          identifier: "multiattack",
          img: ICONS.multiattack,
          activationType: "action",
          descriptionHtml: "<p>The mirror-hawk makes two <em>Razor-Glass Talons</em> attacks or two <em>Mirror-Feather Dart</em> attacks.</p>",
          sort: 200000
        }),
        makeNaturalWeapon({
          idTag: "hawk-talons",
          name: "Razor-Glass Talons",
          identifier: "razor-glass-talons",
          img: ICONS.talon,
          ability: "dex",
          reach: 5,
          baseDiceNum: 2,
          baseDie: 8,
          baseDamageType: "slashing",
          extraDamageParts: [{ number: 1, denomination: 6, type: "cold" }],
          sort: 250000
        }),
        makeNaturalWeapon({
          idTag: "hawk-dart",
          name: "Mirror-Feather Dart",
          identifier: "mirror-feather-dart",
          img: ICONS.ranged,
          ability: "dex",
          isRanged: true,
          rangeShort: 60,
          rangeLong: 120,
          baseDiceNum: 2,
          baseDie: 6,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 2, denomination: 6, type: "radiant" }],
          sort: 300000
        }),
        makeSaveFeature({
          idTag: "hawk-flash",
          name: "Prismatic Flash",
          identifier: "prismatic-flash",
          img: ICONS.radiant,
          activationType: "action",
          rechargeMin: 5,
          saveAbility: "con",
          dc: 16,
          onSave: "half",
          damageParts: [{ number: 6, denomination: 6, type: "radiant" }],
          templateType: "cone",
          templateSize: 20,
          activityName: "Prismatic Flash (20-ft Cone)",
          descriptionHtml: "<p>The mirror-hawk flares its faceted feathers in a 20-foot cone. Each creature in the area must make a [[/save ability=con dc=16]] saving throw, taking [[/damage 6d6 type=radiant]] damage on a failed save (half on success). On a failed save, the creature is also <em>Blinded</em> until the end of its next turn.</p>",
          sort: 350000
        })
      ],
      actorData: {
        name: "Mirror-Hawk",
        type: "npc",
        system: {
          abilities: makeAbilities(
            { str: 13, dex: 20, con: 16, int: 9, wis: 16, cha: 12 },
            ["dex", "wis"]
          ),
          attributes: {
            ac: { flat: 17, calc: "flat" },
            hp: { value: 112, max: 112, formula: "15d8 + 45" },
            movement: { fly: 70, walk: 10, hover: false, units: "ft" },
            senses: { ranges: { darkvision: 60, truesight: 30 }, units: "ft", special: "" }
          },
          skills: {
            prc: { value: 2 },
            acr: { value: 1 },
            ste: { value: 1 }
          },
          details: {
            cr: 7,
            type: { value: "monstrosity", subtype: "", custom: "" },
            biography: {
              value: "<p><strong>Storm Aerial Harasser (CR 7 — Sections 2–4).</strong> Faceted mirror-feathers flash blinding light ([[/save ability=con dc=16]]) and slash riders for [[/damage 2d8+5 type=slashing]] + [[/damage 1d6 type=cold]].</p>"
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
      cureDC: 17,
      tokenWidth: 2,
      tokenHeight: 2,
      items: [
        makePassiveTrait({
          name: "Obsidian Mirror-Splinter (Corruption Cure)",
          identifier: "obsidian-mirror-splinter",
          img: ICONS.splinter,
          descriptionHtml: buildSplinterCureHtml(17),
          sort: 100000
        }),
        makePassiveTrait({
          name: "Magic Resistance",
          identifier: "magic-resistance",
          img: ICONS.mirror,
          descriptionHtml: "<p>Corrupted Dasher has <strong>Advantage</strong> on saving throws against spells and other magical effects.</p>",
          sort: 125000
        }),
        makePassiveTrait({
          name: "Gale-Breaker Charge",
          identifier: "gale-breaker-charge",
          img: ICONS.gust,
          descriptionHtml: "<p>If Dasher moves at least 20 feet straight toward a target and hits with <em>Supersonic Antler Gore</em> on the same turn, the attack deals an extra [[/damage 3d8 type=thunder]] damage and the target must succeed on a [[/save ability=str dc=18]] saving throw or be knocked <em>Prone</em>.</p>",
          sort: 150000
        }),
        makeUtilityFeature({
          idTag: "dasher-legres",
          name: "Legendary Resistance (2/Day)",
          identifier: "legendary-resistance",
          img: ICONS.legres,
          activationType: "special",
          condition: "When Corrupted Dasher fails a saving throw.",
          consumeLegRes: true,
          isTrait: true,
          activityName: "Persevere",
          descriptionHtml: "<p>If Corrupted Dasher fails a saving throw, he can choose to succeed instead.</p>",
          sort: 180000
        }),
        makeUtilityFeature({
          idTag: "dasher-multiattack",
          name: "Multiattack",
          identifier: "multiattack",
          img: ICONS.multiattack,
          activationType: "action",
          descriptionHtml: "<p>Corrupted Dasher makes three attacks: two with his <em>Supersonic Antler Gore</em> and one with his <em>Thunder-Hoof Slam</em>.</p>",
          sort: 200000
        }),
        makeNaturalWeapon({
          idTag: "dasher-gore",
          name: "Supersonic Antler Gore",
          identifier: "supersonic-antler-gore",
          img: ICONS.antler,
          ability: "str",
          reach: 10,
          baseDiceNum: 2,
          baseDie: 10,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 2, denomination: 8, type: "cold" }],
          sort: 250000
        }),
        makeNaturalWeapon({
          idTag: "dasher-hoof",
          name: "Thunder-Hoof Slam",
          identifier: "thunder-hoof-slam",
          img: ICONS.talon,
          ability: "str",
          reach: 5,
          baseDiceNum: 2,
          baseDie: 8,
          baseDamageType: "bludgeoning",
          extraDamageParts: [{ number: 2, denomination: 6, type: "lightning" }],
          sort: 300000
        }),
        makeSaveFeature({
          idTag: "dasher-shockwave",
          name: "Sonic Frost Shockwave",
          identifier: "sonic-frost-shockwave",
          img: ICONS.beam,
          activationType: "action",
          rechargeMin: 5,
          saveAbility: "dex",
          dc: 18,
          onSave: "half",
          damageParts: [
            { number: 6, denomination: 8, type: "cold" },
            { number: 3, denomination: 8, type: "thunder" }
          ],
          templateType: "cone",
          templateSize: 30,
          activityName: "Sonic Frost Shockwave (30-ft Cone)",
          descriptionHtml: "<p>Dasher whips his antlers in a screaming 30-foot cone. Each creature in the cone must make a [[/save ability=dex dc=18]] saving throw, taking [[/damage 6d8 type=cold]] + [[/damage 3d8 type=thunder]] damage on a failed save (half on success), and is pushed 10 feet laterally on a failure.</p>",
          sort: 350000
        }),
        makeUtilityFeature({
          idTag: "dasher-vault",
          name: "Slipstream Vault",
          identifier: "slipstream-vault",
          img: ICONS.cyclone,
          activationType: "bonus",
          activityName: "Slipstream Vault",
          descriptionHtml: "<p>Dasher surges up to 40 feet by flying without provoking Opportunity Attacks, leaving a churning wake of gale-force wind behind him.</p>",
          sort: 400000
        }),
        makeUtilityFeature({
          idTag: "dasher-leg-hoof-vault",
          name: "Hoof Vault",
          identifier: "hoof-vault",
          img: ICONS.cyclone,
          activationType: "legendary",
          activationValue: 1,
          activityName: "Hoof Vault (1 Action)",
          descriptionHtml: "<p><em>Legendary Action (1 Action).</em> Dasher flies up to half his flying speed without provoking Opportunity Attacks.</p>",
          sort: 450000
        }),
        makeSaveFeature({
          idTag: "dasher-leg-gust-wake",
          name: "Sonic Gust Wake",
          identifier: "sonic-gust-wake",
          img: ICONS.gust,
          activationType: "legendary",
          activationValue: 2,
          saveAbility: "str",
          dc: 17,
          onSave: "half",
          damageParts: [{ number: 3, denomination: 8, type: "thunder" }],
          templateType: "radius",
          templateSize: 15,
          activityName: "Sonic Gust Wake (2 Actions)",
          descriptionHtml: "<p><em>Legendary Action (2 Actions).</em> Dasher kicks up a sonic shockwave in a 15-foot radius. Each other creature in the area must make a [[/save ability=str dc=17]] saving throw, taking [[/damage 3d8 type=thunder]] damage (half on success) and being pushed 5 feet on a failure.</p>",
          sort: 500000
        })
      ],
      actorData: {
        name: "Corrupted Dasher",
        type: "npc",
        system: {
          abilities: makeAbilities(
            { str: 22, dex: 18, con: 20, int: 10, wis: 15, cha: 15 },
            ["str", "dex", "con", "wis"]
          ),
          attributes: {
            ac: { flat: 18, calc: "flat" },
            hp: { value: 210, max: 210, formula: "20d10 + 100" },
            movement: { fly: 90, walk: 60, hover: true, units: "ft" },
            senses: { ranges: { darkvision: 120 }, units: "ft", special: "" }
          },
          skills: {
            ath: { value: 2 },
            acr: { value: 1 },
            prc: { value: 1 }
          },
          resources: {
            legres: { max: 2, spent: 0 },
            legact: { max: 2, spent: 0 }
          },
          details: {
            cr: 12,
            type: { value: "fey", subtype: "", custom: "" },
            biography: {
              value: `<p><strong>Section 1 Boss — Gale-Breaker Stag (CR 12).</strong> Weaves laterally across lanes ahead of the sleigh, trailing sonic frost shockwaves ([[/save ability=dex dc=18]] or [[/damage 6d8 type=cold]] + [[/damage 3d8 type=thunder]]).</p>${buildSplinterCureHtml(17)}<p><strong>Purified Reward:</strong> +2 Piloting (7/9 Reindeer), unlocks <em>Section 2 (Gale & Debris)</em>, and grants 1/round <strong>Afterburner Surge</strong> (Free 2-Lane Shift).</p>`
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
      cureDC: 18,
      tokenWidth: 2,
      tokenHeight: 2,
      items: [
        makePassiveTrait({
          name: "Obsidian Mirror-Splinter (Corruption Cure)",
          identifier: "obsidian-mirror-splinter",
          img: ICONS.splinter,
          descriptionHtml: buildSplinterCureHtml(18),
          sort: 100000
        }),
        makePassiveTrait({
          name: "Magic Resistance",
          identifier: "magic-resistance",
          img: ICONS.mirror,
          descriptionHtml: "<p>Corrupted Dancer has <strong>Advantage</strong> on saving throws against spells and other magical effects.</p>",
          sort: 125000
        }),
        makePassiveTrait({
          name: "Evasive Pirouette",
          identifier: "evasive-pirouette",
          img: ICONS.mirror,
          descriptionHtml: "<p>When Dancer is subjected to an effect that allows a Dexterity saving throw to take half damage, she takes no damage on a success and half damage on a failure. Opportunity Attacks against her have <strong>Disadvantage</strong>.</p>",
          sort: 150000
        }),
        makeUtilityFeature({
          idTag: "dancer-legres",
          name: "Legendary Resistance (3/Day)",
          identifier: "legendary-resistance",
          img: ICONS.legres,
          activationType: "special",
          condition: "When Corrupted Dancer fails a saving throw.",
          consumeLegRes: true,
          isTrait: true,
          activityName: "Persevere",
          descriptionHtml: "<p>If Corrupted Dancer fails a saving throw, she can choose to succeed instead.</p>",
          sort: 180000
        }),
        makeUtilityFeature({
          idTag: "dancer-multiattack",
          name: "Multiattack",
          identifier: "multiattack",
          img: ICONS.multiattack,
          activationType: "action",
          descriptionHtml: "<p>Corrupted Dancer makes three attacks in any combination of <em>Crystalline Antler Slash</em> and <em>Mirror-Shard Volley</em>.</p>",
          sort: 200000
        }),
        makeNaturalWeapon({
          idTag: "dancer-slash",
          name: "Crystalline Antler Slash",
          identifier: "crystalline-antler-slash",
          img: ICONS.antler,
          ability: "dex",
          reach: 10,
          baseDiceNum: 2,
          baseDie: 8,
          baseDamageType: "slashing",
          extraDamageParts: [{ number: 2, denomination: 8, type: "cold" }],
          sort: 250000
        }),
        makeNaturalWeapon({
          idTag: "dancer-volley",
          name: "Mirror-Shard Volley",
          identifier: "mirror-shard-volley",
          img: ICONS.ranged,
          ability: "dex",
          isRanged: true,
          rangeShort: 60,
          rangeLong: 120,
          baseDiceNum: 2,
          baseDie: 8,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 2, denomination: 6, type: "force" }],
          sort: 300000
        }),
        makeSaveFeature({
          idTag: "dancer-cyclone",
          name: "Whirling Razor Cyclone",
          identifier: "whirling-razor-cyclone",
          img: ICONS.cyclone,
          activationType: "action",
          rechargeMin: 5,
          saveAbility: "dex",
          dc: 19,
          onSave: "half",
          damageParts: [
            { number: 8, denomination: 8, type: "slashing" },
            { number: 3, denomination: 8, type: "cold" }
          ],
          templateType: "radius",
          templateSize: 20,
          activityName: "Whirling Razor Cyclone (20-ft Radius)",
          descriptionHtml: "<p>Dancer spins into a storm of razor mirror-shards in a 20-foot radius. Each other creature in that area must make a [[/save ability=dex dc=19]] saving throw, taking [[/damage 8d8 type=slashing]] + [[/damage 3d8 type=cold]] damage on a failed save (half on success). Dancer then flies up to 30 feet without provoking Opportunity Attacks.</p>",
          sort: 350000
        }),
        makeUtilityFeature({
          idTag: "dancer-sidestep",
          name: "Mirror-Step Sidestep",
          identifier: "mirror-step-sidestep",
          img: ICONS.mirror,
          activationType: "reaction",
          condition: "When hit by an attack roll.",
          activityName: "Sidestep (+4 AC & Teleport)",
          descriptionHtml: "<p>Dancer gains <strong>+4 AC</strong> against the triggering attack, potentially causing it to miss, and teleports up to 25 feet in a swirl of frost-wisps to an unoccupied space she can see.</p>",
          sort: 400000
        }),
        makeUtilityFeature({
          idTag: "dancer-leg-pirouette",
          name: "Graceful Pirouette",
          identifier: "graceful-pirouette",
          img: ICONS.cyclone,
          activationType: "legendary",
          activationValue: 1,
          activityName: "Graceful Pirouette (1 Action)",
          descriptionHtml: "<p><em>Legendary Action (1 Action).</em> Dancer flies up to 40 feet without provoking Opportunity Attacks, weaving between lanes.</p>",
          sort: 450000
        }),
        makeSaveFeature({
          idTag: "dancer-leg-ribbon",
          name: "Shattering Ribbon",
          identifier: "shattering-ribbon",
          img: ICONS.ranged,
          activationType: "legendary",
          activationValue: 2,
          saveAbility: "dex",
          dc: 18,
          onSave: "half",
          damageParts: [{ number: 4, denomination: 8, type: "slashing" }],
          templateType: "line",
          templateSize: 30,
          templateWidth: 5,
          activityName: "Shattering Ribbon (2 Actions)",
          descriptionHtml: "<p><em>Legendary Action (2 Actions).</em> Dancer whips a ribbon of mirror-shards in a 30-foot-long, 5-foot-wide line. Each creature in the line must make a [[/save ability=dex dc=18]] saving throw, taking [[/damage 4d8 type=slashing]] damage on a failed save (half on success).</p>",
          sort: 500000
        })
      ],
      actorData: {
        name: "Corrupted Dancer",
        type: "npc",
        system: {
          abilities: makeAbilities(
            { str: 18, dex: 22, con: 18, int: 12, wis: 16, cha: 18 },
            ["dex", "con", "wis", "cha"]
          ),
          attributes: {
            ac: { flat: 19, calc: "flat" },
            hp: { value: 228, max: 228, formula: "24d10 + 96" },
            movement: { fly: 85, walk: 50, hover: true, units: "ft" },
            senses: { ranges: { darkvision: 120 }, units: "ft", special: "" }
          },
          skills: {
            acr: { value: 2 },
            ste: { value: 1 },
            prc: { value: 1 },
            prf: { value: 1 }
          },
          resources: {
            legres: { max: 3, spent: 0 },
            legact: { max: 2, spent: 0 }
          },
          details: {
            cr: 13,
            type: { value: "fey", subtype: "", custom: "" },
            biography: {
              value: `<p><strong>Section 2 Boss — Razor-Pirouette Stag (CR 13).</strong> Darts effortlessly between lanes amidst gale debris, flinging mirror-shard volleys and razor cyclones ([[/save ability=dex dc=19]] or [[/damage 8d8 type=slashing]] + [[/damage 3d8 type=cold]]).</p>${buildSplinterCureHtml(18)}<p><strong>Purified Reward:</strong> +4 Piloting (8/9 Reindeer), unlocks <em>Section 3 (Heavy Storm)</em>, and grants 1/round <strong>Barrel Roll</strong> evasion maneuver.</p>`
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
      cureDC: 19,
      tokenWidth: 2,
      tokenHeight: 2,
      items: [
        makePassiveTrait({
          name: "Obsidian Mirror-Splinter (Corruption Cure)",
          identifier: "obsidian-mirror-splinter",
          img: ICONS.splinter,
          descriptionHtml: buildSplinterCureHtml(19),
          sort: 100000
        }),
        makePassiveTrait({
          name: "Magic Resistance",
          identifier: "magic-resistance",
          img: ICONS.mirror,
          descriptionHtml: "<p>Corrupted Rudolph has <strong>Advantage</strong> on saving throws against spells and other magical effects.</p>",
          sort: 125000
        }),
        makePassiveTrait({
          name: "Corrupted Crimson Aura",
          identifier: "corrupted-crimson-aura",
          img: ICONS.radiant,
          descriptionHtml: "<p>Rudolph's fractured ruby nose radiates blistering crimson light out to 30 feet, cutting cleanly through blizzard whiteouts. Hostile creatures starting their turn within 10 feet of Rudolph have <strong>Disadvantage</strong> on saving throws against being <em>Blinded</em> until the end of their turn.</p>",
          sort: 150000
        }),
        makeUtilityFeature({
          idTag: "rudolph-legres",
          name: "Legendary Resistance (3/Day)",
          identifier: "legendary-resistance",
          img: ICONS.legres,
          activationType: "special",
          condition: "When Corrupted Rudolph fails a saving throw.",
          consumeLegRes: true,
          isTrait: true,
          activityName: "Persevere",
          descriptionHtml: "<p>If Corrupted Rudolph fails a saving throw, he can choose to succeed instead.</p>",
          sort: 180000
        }),
        makeUtilityFeature({
          idTag: "rudolph-multiattack",
          name: "Multiattack",
          identifier: "multiattack",
          img: ICONS.multiattack,
          activationType: "action",
          descriptionHtml: "<p>Corrupted Rudolph makes three attacks in any combination of <em>Radiant Antler Gore</em> and <em>Fractured Ruby Lance</em>.</p>",
          sort: 200000
        }),
        makeNaturalWeapon({
          idTag: "rudolph-gore",
          name: "Radiant Antler Gore",
          identifier: "radiant-antler-gore",
          img: ICONS.antler,
          ability: "str",
          reach: 10,
          baseDiceNum: 2,
          baseDie: 10,
          baseDamageType: "piercing",
          extraDamageParts: [{ number: 3, denomination: 8, type: "radiant" }],
          sort: 250000
        }),
        makeNaturalWeapon({
          idTag: "rudolph-lance",
          name: "Fractured Ruby Lance",
          identifier: "fractured-ruby-lance",
          img: ICONS.ranged,
          ability: "cha",
          isRanged: true,
          rangeShort: 90,
          rangeLong: 180,
          baseDiceNum: 3,
          baseDie: 8,
          baseDamageType: "radiant",
          extraDamageParts: [{ number: 2, denomination: 8, type: "cold" }],
          sort: 300000
        }),
        makeSaveFeature({
          idTag: "rudolph-beam",
          name: "Searing Maelstrom Beam",
          identifier: "searing-maelstrom-beam",
          img: ICONS.beam,
          activationType: "action",
          rechargeMin: 5,
          saveAbility: "con",
          dc: 19,
          onSave: "half",
          damageParts: [
            { number: 8, denomination: 8, type: "radiant" },
            { number: 4, denomination: 8, type: "cold" }
          ],
          templateType: "line",
          templateSize: 60,
          templateWidth: 10,
          activityName: "Searing Maelstrom Beam (60×10 ft Line)",
          descriptionHtml: "<p>Rudolph unleashes a blinding crimson beam in a 60-foot-long, 10-foot-wide line. Each creature in the line must make a [[/save ability=con dc=19]] saving throw, taking [[/damage 8d8 type=radiant]] + [[/damage 4d8 type=cold]] damage on a failed save (half on success). On a failed save, the creature is also <em>Blinded</em> until the end of its next turn.</p>",
          sort: 350000
        }),
        makeSaveFeature({
          idTag: "rudolph-pulse",
          name: "Blinding Beacon Pulse",
          identifier: "blinding-beacon-pulse",
          img: ICONS.radiant,
          activationType: "bonus",
          saveAbility: "con",
          dc: 19,
          onSave: "none",
          damageParts: [],
          templateType: "radius",
          templateSize: 20,
          activityName: "Beacon Pulse (20-ft Radius)",
          descriptionHtml: "<p>Rudolph flares his cursed ruby beacon in a 20-foot radius. Each other creature in that area must succeed on a [[/save ability=con dc=19]] saving throw or be <em>Blinded</em> until the start of Rudolph's next turn.</p>",
          sort: 400000
        }),
        makeUtilityFeature({
          idTag: "rudolph-leg-glare",
          name: "Ruby Glare-Bolt",
          identifier: "ruby-glare-bolt",
          img: ICONS.ranged,
          activationType: "legendary",
          activationValue: 1,
          activityName: "Ruby Glare-Bolt (1 Action)",
          descriptionHtml: "<p><em>Legendary Action (1 Action).</em> Rudolph makes one <em>Fractured Ruby Lance</em> attack.</p>",
          sort: 450000
        }),
        makeSaveFeature({
          idTag: "rudolph-leg-gale",
          name: "Maelstrom Wing-Gale",
          identifier: "maelstrom-wing-gale",
          img: ICONS.gust,
          activationType: "legendary",
          activationValue: 2,
          saveAbility: "dex",
          dc: 19,
          onSave: "half",
          damageParts: [
            { number: 4, denomination: 8, type: "cold" },
            { number: 2, denomination: 8, type: "radiant" }
          ],
          templateType: "radius",
          templateSize: 15,
          activityName: "Maelstrom Wing-Gale (2 Actions)",
          descriptionHtml: "<p><em>Legendary Action (2 Actions).</em> Rudolph erupts in a vortex of radiant sleet in a 15-foot radius. Each other creature in the area must make a [[/save ability=dex dc=19]] saving throw, taking [[/damage 4d8 type=cold]] + [[/damage 2d8 type=radiant]] damage (half on success) and falling <em>Prone</em> on a failure. Rudolph then flies up to 40 feet without provoking Opportunity Attacks.</p>",
          sort: 500000
        })
      ],
      actorData: {
        name: "Corrupted Rudolph",
        type: "npc",
        system: {
          abilities: makeAbilities(
            { str: 20, dex: 18, con: 20, int: 13, wis: 18, cha: 22 },
            ["str", "dex", "con", "wis", "cha"]
          ),
          attributes: {
            ac: { flat: 19, calc: "flat" },
            hp: { value: 273, max: 273, formula: "26d10 + 130" },
            movement: { fly: 90, walk: 60, hover: true, units: "ft" },
            senses: { ranges: { truesight: 120, darkvision: 120 }, units: "ft", special: "" }
          },
          skills: {
            prc: { value: 2 },
            ath: { value: 1 },
            acr: { value: 1 },
            itm: { value: 1 }
          },
          resources: {
            legres: { max: 3, spent: 0 },
            legact: { max: 3, spent: 0 }
          },
          details: {
            cr: 15,
            type: { value: "fey", subtype: "", custom: "" },
            biography: {
              value: `<p><strong>Section 3 Boss — Fractured Beacon Stag (CR 15).</strong> His cursed crimson glare fires searing storm-beams through the blizzard ([[/save ability=con dc=19]] or [[/damage 8d8 type=radiant]] + [[/damage 4d8 type=cold]] + blinded until end of next turn).</p>${buildSplinterCureHtml(19)}<p><strong>Purified Reward:</strong> +6 Piloting (9/9 Reindeer), unlocks <em>Section 4 (Maelstrom Gauntlet)</em> & <em>Final Landing Pad</em>, and activates the <strong>Crimson Guiding Beacon</strong> cone.</p>`
            }
          },
          traits: {
            size: "lg",
            dr: { value: ["cold", "radiant", "thunder"] },
            ci: { value: ["blinded"] }
          }
        }
      }
    }
  ];
}
