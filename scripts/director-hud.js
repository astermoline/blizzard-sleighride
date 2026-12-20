import {
  BANDS,
  CROSSWIND_LEVELS,
  MODULE_ID,
  MODULE_VERSION,
  SLEIGH_GEOMETRY,
  STAGE_META,
  STAGES,
  getWeatherDisplayLabel
} from "./constants.js";
import {
  buildLaunchState,
  buildQueuedTransitionState,
  buildSpeedUpdateState,
  evaluateConveyorFrame
} from "./conveyor-math.js";
import {
  adjustSleighHullHp,
  advanceNextPatch,
  applyStageEnvironment,
  computePilotCheckSummary,
  ensureEncounterActors,
  evaluateStageGate,
  hitchRescuedReindeer,
  postPilotCheckCard,
  resetEncounterToBeginning,
  spawnEncounterEntity,
  triggerReindeerManeuver,
  triggerViggoTruesight
} from "./encounter-engine.js";
import {
  activateCurrentSceneAsSleighride,
  autoSeatPartyTokens,
  createEncounterScene,
  getConveyorState,
  getDismountedPartyTokens,
  getEncounterState,
  shiftSleighLane,
  syncVehicleAndHarnessTiles,
  winchOutridersAboard
} from "./sleigh-controller.js";
import { getReindeerStatus } from "./sleigh-geometry.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

const STAGE_PIP_ORDER = [
  { id: STAGES.DOCKED, short: "Dock" },
  { id: STAGES.SECTION_1, short: "S1" },
  { id: STAGES.SECTION_2, short: "S2" },
  { id: STAGES.SECTION_3, short: "S3" },
  { id: STAGES.SECTION_4, short: "S4" },
  { id: STAGES.FINAL_LANDING, short: "Pad" }
];

/**
 * Compact, draggable, GM-only Foundry VTT v14 ApplicationV2 Director HUD.
 */
export class BlizzardDirectorHUD extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "blizzard-sleighride-hud",
    classes: ["blizzard-sleighride-app"],
    tag: "div",
    window: {
      title: "BLIZZARD.HudTitle",
      icon: "fa-solid fa-sleigh",
      resizable: true,
      minimizable: true
    },
    position: {
      width: 390,
      height: "auto",
      top: 72,
      left: 112
    },
    actions: {
      createScene: BlizzardDirectorHUD._onCreateScene,
      activateCurrentScene: BlizzardDirectorHUD._onActivateCurrentScene,
      launchSleigh: BlizzardDirectorHUD._onLaunchSleigh,
      queueNextStage: BlizzardDirectorHUD._onQueueNextStage,
      resetEncounter: BlizzardDirectorHUD._onResetEncounter,
      resetDocked: BlizzardDirectorHUD._onResetEncounter,
      hullDelta: BlizzardDirectorHUD._onHullDelta,
      hullCustom: BlizzardDirectorHUD._onHullCustom,
      shiftLane: BlizzardDirectorHUD._onShiftLane,
      postPilotCheck: BlizzardDirectorHUD._onPostPilotCheck,
      advancePatch: BlizzardDirectorHUD._onAdvancePatch,
      viggoTruesight: BlizzardDirectorHUD._onViggoTruesight,
      openSpawnDialog: BlizzardDirectorHUD._onOpenSpawnDialog,
      toggleLaneDividers: BlizzardDirectorHUD._onToggleLaneDividers,
      toggleWhiteoutMask: BlizzardDirectorHUD._onToggleWhiteoutMask,
      hitchReindeer: BlizzardDirectorHUD._onHitchReindeer,
      triggerManeuver: BlizzardDirectorHUD._onTriggerManeuver,
      resetManeuvers: BlizzardDirectorHUD._onResetManeuvers,
      autoSeatParty: BlizzardDirectorHUD._onAutoSeatParty,
      winchOutriders: BlizzardDirectorHUD._onWinchOutriders,
      provisionActors: BlizzardDirectorHUD._onProvisionActors
    }
  };

  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/director-hud.hbs`
    }
  };

  get activeScene() {
    const scene = canvas?.scene ?? null;
    if (!scene?.getFlag(MODULE_ID, "active")) return null;
    return scene;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const scene = this.activeScene;
    context.moduleVersion = MODULE_VERSION;
    context.hasViewedScene = Boolean(canvas?.scene);
    context.hasActiveScene = Boolean(scene);

    if (!scene) return context;

    const encounter = getEncounterState(scene);
    const conveyor = getConveyorState(scene);
    const frame = evaluateConveyorFrame(conveyor, Date.now());
    const effectiveStage = frame.effectiveStage ?? conveyor.currentStage;
    const stageMeta = STAGE_META[effectiveStage] ?? STAGE_META[STAGES.DOCKED];
    const reindeer = getReindeerStatus(encounter.rescued);
    const gate = evaluateStageGate(
      frame.transitionComplete ? effectiveStage : conveyor.currentStage,
      encounter.rescued,
      encounter.forceGateOverride
    );
    const pilot = computePilotCheckSummary(effectiveStage, encounter);

    const sectionNum = stageMeta.sectionNumber ?? 0;
    const stagePips = STAGE_PIP_ORDER.map((pip) => {
      const pipSec = STAGE_META[pip.id]?.sectionNumber ?? 0;
      const isCurrent =
        effectiveStage === pip.id ||
        (pip.id !== STAGES.DOCKED && sectionNum === pipSec && pipSec > 0 && pipSec < 5);
      return {
        ...pip,
        label: STAGE_META[pip.id]?.label ?? pip.short,
        active: isCurrent,
        passed: pipSec < sectionNum,
        queued: conveyor.queuedNextStage === pip.id
      };
    });

    const dismountedCount = getDismountedPartyTokens(scene).length;
    const maxHp = encounter.maxHullHp || SLEIGH_GEOMETRY.MAX_HULL_HP;
    const hullPct = Math.round(((encounter.hullHp ?? maxHp) / maxHp) * 100);

    return {
      ...context,
      encounter,
      conveyor,
      stageLabel: stageMeta.label,
      stagePips,
      isDocked: effectiveStage === STAGES.DOCKED,
      isLanded: frame.landed || conveyor.landed,
      isQueued: Boolean(conveyor.transitionCycleAnchor && !frame.transitionComplete),
      queuedLabel: STAGE_META[conveyor.queuedNextStage]?.shortLabel ?? "",
      reindeer,
      gate,
      pilot,
      crosswindLevels: CROSSWIND_LEVELS,
      weatherLabel: getWeatherDisplayLabel(scene.weather),
      hullAC: SLEIGH_GEOMETRY.HULL_AC,
      damageThreshold: SLEIGH_GEOMETRY.DAMAGE_THRESHOLD,
      hullPct,
      damagedRunner: pilot.damagedRunner,
      activeLaneNumber: encounter.laneIndex + 1,
      dismountedCount
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    if (!root) return;

    // Bind non-click input controls cleanly using native DOM listeners (no jQuery)
    const speedSlider = root.querySelector('[data-role="speedSlider"]');
    speedSlider?.addEventListener("change", async (ev) => {
      const scene = this.activeScene;
      if (!scene) return;
      const newSpeed = Number(ev.currentTarget.value);
      const next = buildSpeedUpdateState(getConveyorState(scene), newSpeed, Date.now());
      await scene.setFlag(MODULE_ID, "conveyor", next);
    });

    const overrideChk = root.querySelector('[data-role="forceGateOverride"]');
    overrideChk?.addEventListener("change", async (ev) => {
      const scene = this.activeScene;
      if (!scene) return;
      const enc = getEncounterState(scene);
      await scene.setFlag(MODULE_ID, "encounter", {
        ...enc,
        forceGateOverride: Boolean(ev.currentTarget.checked)
      });
    });

    const crosswindSel = root.querySelector('[data-role="crosswindPenalty"]');
    crosswindSel?.addEventListener("change", async (ev) => {
      const scene = this.activeScene;
      if (!scene) return;
      const enc = getEncounterState(scene);
      await scene.setFlag(MODULE_ID, "encounter", {
        ...enc,
        crosswindPenalty: Number(ev.currentTarget.value) || 0
      });
    });

    const outriderSel = root.querySelector('[data-role="outriderPlacement"]');
    outriderSel?.addEventListener("change", async (ev) => {
      const scene = this.activeScene;
      if (!scene) return;
      const enc = getEncounterState(scene);
      await scene.setFlag(MODULE_ID, "encounter", {
        ...enc,
        outriderPlacement: ev.currentTarget.value
      });
    });
  }

  /* ------------------------------------------------------------------------ */
  /* ApplicationV2 Declarative Action Handlers                                */
  /* ------------------------------------------------------------------------ */

  static async _onCreateScene() {
    await createEncounterScene();
    await ensureEncounterActors();
    this.render();
  }

  static async _onActivateCurrentScene() {
    await activateCurrentSceneAsSleighride(canvas.scene);
    await ensureEncounterActors();
    this.render();
  }

  static async _onLaunchSleigh() {
    const scene = this.activeScene;
    if (!scene) return;
    const launchSpeed = game.settings.get(MODULE_ID, "defaultScrollSpeed") ?? 210;
    const state = buildLaunchState(launchSpeed, Date.now());
    await scene.setFlag(MODULE_ID, "conveyor", state);
    await applyStageEnvironment(scene, STAGES.SECTION_1, { force: true, silent: true });

    const launchDC = STAGE_META[STAGES.SECTION_1].basePilotDC;
    await ChatMessage.create({
      speaker: { alias: "Blizzard Sleighride — Launch!" },
      content: `
        <div class="blizzard-card blizzard-card--launch">
          <header><i class="fa-solid fa-rocket"></i> <strong>Sleigh Launched Off the Snowglobe Edge!</strong></header>
          <p>The runners scream down the frosted timber launch deck and pierce the crystalline glass rim into the <strong>Outer Void (Section 1)</strong>!</p>
          <p class="blizzard-hint">Initial Launch Piloting Check: [[/check skill=ani dc=${launchDC}]] or [[/check skill=ath dc=${launchDC}]]</p>
        </div>
      `
    });
    this.render();
  }

  static async _onQueueNextStage() {
    const scene = this.activeScene;
    if (!scene) return;
    const conveyor = getConveyorState(scene);
    const encounter = getEncounterState(scene);
    const frame = evaluateConveyorFrame(conveyor, Date.now());
    const effective = frame.transitionComplete ? frame.effectiveStage : conveyor.currentStage;
    const gate = evaluateStageGate(effective, encounter.rescued, encounter.forceGateOverride);

    if (!gate.allowed) {
      ui.notifications.warn(gate.reason);
      return;
    }

    const next = buildQueuedTransitionState(conveyor, Date.now());
    if (!next) return;
    await scene.setFlag(MODULE_ID, "conveyor", next);
    if (next.queuedNextStage === STAGES.FINAL_LANDING && encounter.laneIndex !== 2) {
      await shiftSleighLane(scene, 2 - encounter.laneIndex);
    }

    const destMeta = STAGE_META[next.queuedNextStage];
    ui.notifications.info(`Queued seamless transition into ${destMeta?.label ?? next.queuedNextStage}!`);
    this.render();
  }

  static async _onResetEncounter() {
    const scene = this.activeScene;
    if (!scene) return;
    const confirmed = await DialogV2.confirm({
      window: { title: "Reset Encounter to Beginning" },
      rejectClose: false,
      content: `
        <p>Reset <strong>${scene.name}</strong> back to the Snowglobe Edge?</p>
        <p class="hint">Clears spawned hazards, monsters, and bosses, restores 150/150 Sleigh Hull HP, resets rescued reindeer to 6/9, sets Crosswind to Calm (+0) and Weather to Snow, and re-seats active party tokens in Lane 3.</p>
      `
    });
    if (!confirmed) return;
    await resetEncounterToBeginning(scene);
    this.render();
  }

  static async _onHullDelta(event, target) {
    const scene = this.activeScene;
    if (!scene) return;
    const delta = Number(target.dataset.delta || 0);
    if (!delta) return;
    await adjustSleighHullHp(scene, delta);
  }

  static async _onHullCustom() {
    const scene = this.activeScene;
    if (!scene) return;
    const result = await DialogV2.input({
      window: { title: "Adjust Sleigh Hull HP" },
      rejectClose: false,
      content: `
        <div class="form-group">
          <label>HP Change (negative for damage, positive for repair)</label>
          <div class="form-fields">
            <input type="number" name="delta" value="-15" step="1" autofocus required />
          </div>
          <p class="hint">Sleigh Hull AC ${SLEIGH_GEOMETRY.HULL_AC} | Damage Threshold ${SLEIGH_GEOMETRY.DAMAGE_THRESHOLD}.</p>
        </div>
      `,
      ok: {
        label: "Apply",
        icon: "fa-solid fa-check"
      }
    });
    if (result && Number.isFinite(Number(result.delta)) && Number(result.delta) !== 0) {
      await adjustSleighHullHp(scene, Number(result.delta));
    }
  }

  static async _onShiftLane(event, target) {
    const scene = this.activeScene;
    if (!scene) return;
    const delta = Number(target.dataset.delta || 0);
    if (!delta) return;
    await shiftSleighLane(scene, delta);
  }

  static async _onPostPilotCheck() {
    const scene = this.activeScene;
    if (!scene) return;
    await postPilotCheckCard(scene);
  }

  static async _onAdvancePatch() {
    const scene = this.activeScene;
    if (!scene) return;
    await advanceNextPatch(scene);
  }

  static async _onViggoTruesight() {
    const scene = this.activeScene;
    if (!scene) return;
    await triggerViggoTruesight(scene);
  }

  static async _onOpenSpawnDialog() {
    const scene = this.activeScene;
    if (!scene) return;
    const result = await DialogV2.input({
      window: { title: "Spawn Hazard, Mirage, Monster, or Boss" },
      rejectClose: false,
      content: `
        <div class="form-group">
          <label>Encounter Entity</label>
          <div class="form-fields">
            <select name="blueprintKey">
              <optgroup label="Targetable Obstacles">
                <option value="crackedIceberg">Cracked Iceberg (1-Lane, AC 14, 55 HP)</option>
                <option value="massiveIceShard">Massive Ice Shard (2-Lane, AC 15, 90 HP)</option>
                <option value="driftingIceFloe">Drifting Ice Floe (Outrider Platform)</option>
              </optgroup>
              <optgroup label="Mirror-Mirage Hazards (Viggo Truesight)">
                <option value="illusoryIceWall">Illusory Ice Wall (Harmless Mirage)</option>
                <option value="cloakedObsidianSpire">Cloaked Obsidian Spire (Hidden, AC 16, 70 HP)</option>
              </optgroup>
              <optgroup label="Storm Aerial Monsters (Sections 2–4)">
                <option value="frostPeryton">Frost-Winged Peryton (CR 8)</option>
                <option value="mirrorHawk">Mirror-Hawk (CR 7)</option>
              </optgroup>
              <optgroup label="Corrupted Reindeer Bosses">
                <option value="corruptedDasher">Corrupted Dasher (CR 12 — Section 1)</option>
                <option value="corruptedDancer">Corrupted Dancer (CR 13 — Section 2)</option>
                <option value="corruptedRudolph">Corrupted Rudolph (CR 15 — Section 3)</option>
              </optgroup>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Flight Lane (1–5)</label>
          <div class="form-fields">
            <select name="laneIndex">
              <option value="0">Lane 1 (Cols 0–4)</option>
              <option value="1">Lane 2 (Cols 5–9)</option>
              <option value="2" selected>Lane 3 (Cols 10–14)</option>
              <option value="3">Lane 4 (Cols 15–19)</option>
              <option value="4">Lane 5 (Cols 20–24)</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Depth Band</label>
          <div class="form-fields">
            <select name="row">
              <option value="${BANDS.HORIZON.spawnRow}" selected>Band 1 — Horizon (Row 1)</option>
              <option value="${BANDS.APPROACH.targetRow}">Band 2 — Approach / Artillery (Row 8)</option>
            </select>
          </div>
        </div>
      `,
      ok: {
        label: "Spawn",
        icon: "fa-solid fa-plus"
      }
    });

    if (result?.blueprintKey) {
      await spawnEncounterEntity(
        scene,
        result.blueprintKey,
        Number(result.laneIndex ?? 2),
        Number(result.row ?? BANDS.HORIZON.spawnRow)
      );
    }
  }

  static async _onToggleLaneDividers() {
    const scene = this.activeScene;
    if (!scene) return;
    const enc = getEncounterState(scene);
    await scene.setFlag(MODULE_ID, "encounter", {
      ...enc,
      showLaneDividers: !enc.showLaneDividers
    });
  }

  static async _onToggleWhiteoutMask() {
    const scene = this.activeScene;
    if (!scene) return;
    const enc = getEncounterState(scene);
    await scene.setFlag(MODULE_ID, "encounter", {
      ...enc,
      showWhiteoutMask: !enc.showWhiteoutMask
    });
  }

  static async _onHitchReindeer(event, target) {
    const scene = this.activeScene;
    if (!scene) return;
    const stag = target.dataset.stag;
    if (stag) await hitchRescuedReindeer(scene, stag);
  }

  static async _onTriggerManeuver(event, target) {
    const scene = this.activeScene;
    if (!scene) return;
    const maneuver = target.dataset.maneuver;
    if (maneuver) await triggerReindeerManeuver(scene, maneuver);
  }

  static async _onResetManeuvers() {
    const scene = this.activeScene;
    if (!scene) return;
    const enc = getEncounterState(scene);
    await scene.setFlag(MODULE_ID, "encounter", {
      ...enc,
      maneuversUsedThisRound: {
        afterburner: false,
        barrelRoll: false,
        crimsonBeacon: false
      }
    });
  }

  static async _onAutoSeatParty() {
    const scene = this.activeScene;
    if (!scene) return;
    const enc = getEncounterState(scene);
    await syncVehicleAndHarnessTiles(scene);
    await autoSeatPartyTokens(scene, enc.outriderPlacement);
  }

  static async _onWinchOutriders() {
    const scene = this.activeScene;
    if (!scene) return;
    await winchOutridersAboard(scene);
  }

  static async _onProvisionActors() {
    await ensureEncounterActors(this.activeScene, { notifyIfUnchanged: true });
  }
}
