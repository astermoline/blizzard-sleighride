import {
  BANDS,
  GRID_SIZE,
  LANE_WIDTH_PX,
  MODULE_ID,
  NUM_LANES,
  SCENE_HEIGHT,
  SCENE_WIDTH,
  SLEIGH_GEOMETRY,
  STAGE_META,
  STAGES,
  defaultConveyorState,
  defaultEncounterState,
  laneToCol
} from "./constants.js";
import { evaluateConveyorFrame } from "./conveyor-math.js";
import { applyStageEnvironment } from "./encounter-engine.js";
import { getArtPath } from "./settings.js";
import { getEncounterState, shiftSleighLane } from "./sleigh-controller.js";
import { isPartyRideableToken, isTokenAttachedToSleigh } from "./sleigh-geometry.js";

const BG_TILE_KEYS = [
  "transition1",
  "section1",
  "transition2",
  "section2",
  "transition3",
  "section3",
  "transition4",
  "section4",
  "finalLanding"
];

/**
 * Helper to resolve Foundry v14 texture loading cleanly.
 */
async function loadFoundryTexture(src) {
  if (!src) return PIXI.Texture.EMPTY;
  try {
    if (foundry?.canvas?.loadTexture) {
      const tex = await foundry.canvas.loadTexture(src);
      if (tex) return tex;
    }
    if (foundry?.canvas?.TextureLoader?.loader?.loadTexture) {
      const tex = await foundry.canvas.TextureLoader.loader.loadTexture(src);
      if (tex) return tex;
    }
    return await PIXI.Assets.load(src);
  } catch (err) {
    console.warn(`${MODULE_ID} | Failed to load texture ${src}:`, err);
    return PIXI.Texture.EMPTY;
  }
}

/**
 * Dedicated PIXI background conveyor + tactical visibility overlay controller.
 * Mounts ONLY on scenes flagged with `scene.getFlag("blizzard-sleighride", "active") === true`,
 * and disposes cleanly on `canvasTearDown`.
 */
export class BlizzardConveyorLayer {
  constructor(scene) {
    this.scene = scene;
    this.mounted = false;
    this.disposed = false;

    /** @type {Map<string, PIXI.Texture>} */
    this.textures = new Map();
    /** @type {Map<string, PIXI.Sprite>} */
    this.spritePool = new Map();

    // Primary PIXI containers mounted into canvas.primary using v14 SORT_LAYERS
    this.bgContainer = null;
    this.bgMask = null;
    this.laneContainer = null;
    this.tetherContainer = null;
    this.weatherContainer = null;

    this.laneGraphics = null;
    this.tetherGraphics = null;
    this.weatherGraphics = null;
    this.snowParticles = null;
    this.particleData = [];

    this._tickerFn = null;
    this._lastEffectiveStage = null;
    this._promotedAnchorKey = null;
    this._lastTetherHash = "";
    this._beaconPhase = 0;
  }

  /**
   * Mount containers into Foundry v14 `canvas.primary` and start the local PIXI ticker.
   */
  async mount() {
    if (this.mounted || this.disposed || !canvas?.ready || !canvas.primary) return;

    const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0, width: SCENE_WIDTH, height: SCENE_HEIGHT };
    const sortLayers = foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS;

    // 1. Background Conveyor Container (below Tiles & Tokens, clipped to 2500x2500 sceneRect)
    this.bgContainer = new PIXI.Container();
    this.bgContainer.name = "BlizzardConveyorLayer";
    this.bgContainer.position.set(rect.x, rect.y);
    this.bgContainer.eventMode = "none";
    this.bgContainer.interactiveChildren = false;
    this.bgContainer.elevation = 0;
    this.bgContainer.sortLayer = sortLayers.SCENE;
    this.bgContainer.sort = 10;
    this.bgContainer.zIndex = 10;

    this.bgMask = new PIXI.Graphics();
    this.bgMask.beginFill(0xffffff, 1);
    this.bgMask.drawRect(0, 0, SCENE_WIDTH, SCENE_HEIGHT);
    this.bgMask.endFill();
    this.bgContainer.addChild(this.bgMask);
    this.bgContainer.mask = this.bgMask;

    // 2. Tactical Lane Dividers & Depth Band Guides (above background, below sleigh tiles)
    this.laneContainer = new PIXI.Container();
    this.laneContainer.name = "BlizzardLaneOverlay";
    this.laneContainer.position.set(rect.x, rect.y);
    this.laneContainer.eventMode = "none";
    this.laneContainer.interactiveChildren = false;
    this.laneContainer.elevation = 0;
    this.laneContainer.sortLayer = sortLayers.TILES - 50;
    this.laneContainer.sort = 0;
    this.laneContainer.zIndex = 450;
    this.laneGraphics = new PIXI.Graphics();
    this.laneContainer.addChild(this.laneGraphics);

    // 3. Outrider Safety Tether Lines & Golden Harness Trace Accents (above tiles, below tokens)
    this.tetherContainer = new PIXI.Container();
    this.tetherContainer.name = "BlizzardTetherOverlay";
    this.tetherContainer.position.set(rect.x, rect.y);
    this.tetherContainer.eventMode = "none";
    this.tetherContainer.interactiveChildren = false;
    this.tetherContainer.elevation = 0;
    this.tetherContainer.sortLayer = sortLayers.TOKENS - 50;
    this.tetherContainer.sort = 0;
    this.tetherContainer.zIndex = 650;
    this.tetherGraphics = new PIXI.Graphics();
    this.tetherContainer.addChild(this.tetherGraphics);

    // 4. Escalating Whiteout Fog, Rudolph's Crimson Beacon Cone, & Ambient Snow Streaks
    this.weatherContainer = new PIXI.Container();
    this.weatherContainer.name = "BlizzardWeatherOverlay";
    this.weatherContainer.position.set(rect.x, rect.y);
    this.weatherContainer.eventMode = "none";
    this.weatherContainer.interactiveChildren = false;
    this.weatherContainer.elevation = 0;
    this.weatherContainer.sortLayer = sortLayers.WEATHER;
    this.weatherContainer.sort = 50;
    this.weatherContainer.zIndex = 1050;

    const weatherMask = new PIXI.Graphics();
    weatherMask.beginFill(0xffffff, 1);
    weatherMask.drawRect(0, 0, SCENE_WIDTH, SCENE_HEIGHT);
    weatherMask.endFill();
    this.weatherContainer.addChild(weatherMask);
    this.weatherContainer.mask = weatherMask;

    this.weatherGraphics = new PIXI.Graphics();
    this.weatherContainer.addChild(this.weatherGraphics);

    this.snowParticles = new PIXI.Graphics();
    this.weatherContainer.addChild(this.snowParticles);
    this._initParticles();

    // Attach to canvas.primary
    canvas.primary.addChild(this.bgContainer);
    canvas.primary.addChild(this.laneContainer);
    canvas.primary.addChild(this.tetherContainer);
    canvas.primary.addChild(this.weatherContainer);
    canvas.primary.sortDirty = true;

    // Preload all 9 conveyor tile textures from module settings
    await this.reloadTextures();

    if (this.disposed) return;

    this.mounted = true;
    this.redrawStaticOverlays();

    // Bind lightweight local ticker (zero DB writes)
    this._tickerFn = (delta) => this._onTick(delta);
    canvas.app.ticker.add(this._tickerFn);
    this._onTick(0);
  }

  /**
   * Reload all 9 conveyor textures (called on mount and whenever art settings change).
   */
  async reloadTextures() {
    const entries = await Promise.all(
      BG_TILE_KEYS.map(async (key) => {
        const path = getArtPath(key);
        const tex = await loadFoundryTexture(path);
        return [key, tex];
      })
    );
    if (this.disposed) return;
    for (const [key, tex] of entries) {
      this.textures.set(key, tex);
    }
    // Refresh textures on pooled sprites
    for (const sprite of this.spritePool.values()) {
      const tk = sprite._blizzardTileKey;
      if (tk && this.textures.has(tk)) {
        sprite.texture = this.textures.get(tk);
      }
    }
  }

  _initParticles() {
    this.particleData = [];
    for (let i = 0; i < 90; i++) {
      this.particleData.push({
        x: Math.random() * SCENE_WIDTH,
        y: Math.random() * SCENE_HEIGHT,
        len: 18 + Math.random() * 44,
        speedMul: 0.75 + Math.random() * 0.9,
        alpha: 0.25 + Math.random() * 0.45
      });
    }
  }

  /**
   * Redraw lane dividers, depth band markers, and whiteout/beacon visibility mask.
   */
  redrawStaticOverlays() {
    if (!this.mounted || this.disposed) return;
    this._drawLaneOverlay();
    this._drawWeatherAndBeacon();
    this._drawTethersAndHarnessTraces(true);
  }

  _getConveyorState() {
    return foundry.utils.mergeObject(
      defaultConveyorState(),
      this.scene.getFlag(MODULE_ID, "conveyor") ?? {},
      { inplace: false }
    );
  }

  _getEncounterState() {
    return foundry.utils.mergeObject(
      defaultEncounterState(),
      this.scene.getFlag(MODULE_ID, "encounter") ?? {},
      { inplace: false }
    );
  }

  _onTick(delta) {
    if (!this.mounted || this.disposed || !this.bgContainer) return;

    const conveyor = this._getConveyorState();
    const frame = evaluateConveyorFrame(conveyor, Date.now());

    // Mark all pooled sprites unused first
    const activeKeys = new Set();
    for (const strip of frame.strips) {
      activeKeys.add(strip.key);
      let sprite = this.spritePool.get(strip.key);
      const tex = this.textures.get(strip.tileKey) ?? PIXI.Texture.EMPTY;
      if (!sprite) {
        sprite = new PIXI.Sprite(tex);
        sprite.eventMode = "none";
        this.spritePool.set(strip.key, sprite);
        this.bgContainer.addChild(sprite);
      }
      if (sprite._blizzardTileKey !== strip.tileKey || sprite.texture !== tex) {
        sprite.texture = tex;
        sprite._blizzardTileKey = strip.tileKey;
      }
      sprite.visible = true;
      sprite.x = 0;
      sprite.y = strip.y;
      sprite.width = SCENE_WIDTH;
      sprite.height = strip.height;
    }

    for (const [key, sprite] of this.spritePool.entries()) {
      if (!activeKeys.has(key)) {
        sprite.visible = false;
      }
    }

    // Update ambient storm snow streaks scaled by stage intensity & speed
    this._updateSnowParticles(delta, frame.effectiveStage, frame.effectiveSpeed);

    // Subtle pulsing on Rudolph's crimson beacon in Section 4
    this._beaconPhase += (delta || 1) * 0.04;
    if (frame.effectiveStage !== this._lastEffectiveStage) {
      this._lastEffectiveStage = frame.effectiveStage;
      this._drawWeatherAndBeacon(frame.effectiveStage);
      // Re-render GM Director HUD if open so stage readout stays live
      Hooks.callAll("blizzardSleighrideStageChanged", this.scene, frame.effectiveStage);
    } else if (frame.effectiveStage === STAGES.SECTION_4 || frame.effectiveStage === STAGES.TRANSITION_4) {
      this._drawWeatherAndBeacon(frame.effectiveStage);
    }

    // Keep safety tether lines synced smoothly with token drags
    this._drawTethersAndHarnessTraces(false);

    // GM-only lazy promotion when a queued transition completes or final pad lands
    if (!conveyor.transitionCycleAnchor) {
      this._promotedAnchorKey = null;
    }
    if (game.user?.isGM && frame.transitionComplete && conveyor.transitionCycleAnchor) {
      const anchorKey = `${conveyor.transitionCycleAnchor.fromStage}->${conveyor.transitionCycleAnchor.toStage}@${conveyor.transitionCycleAnchor.spliceStartScrollY}`;
      if (this._promotedAnchorKey !== anchorKey) {
        this._promotedAnchorKey = anchorKey;
        this._promoteCompletedTransition(conveyor, frame);
      }
    }
  }

  async _promoteCompletedTransition(conveyor, frame) {
    try {
      const a = conveyor.transitionCycleAnchor;
      if (!a) return;
      const now = Date.now();
      if (frame.landed || a.toStage === STAGES.FINAL_LANDING) {
        await this.scene.setFlag(MODULE_ID, "conveyor", {
          currentStage: STAGES.FINAL_LANDING,
          queuedNextStage: null,
          anchorScrollY: frame.scrollY,
          anchorTimestamp: now,
          speedPxPerSec: 0,
          transitionCycleAnchor: null,
          landed: true
        });
        const enc = getEncounterState(this.scene);
        if (enc.laneIndex !== 2) {
          await shiftSleighLane(this.scene, 2 - enc.laneIndex);
        }
        await applyStageEnvironment(this.scene, STAGES.FINAL_LANDING, { silent: true });
        ui.notifications?.info("Blizzard Sleighride: Touchdown on the Snow Queen's Ice Castle Landing Pad!");
      } else {
        const isLaunch = a.fromStage === STAGES.TRANSITION_1 && !a.transitionStage;
        const consumed = isLaunch ? SCENE_HEIGHT : SCENE_HEIGHT + (a.transitionHeight ?? 0);
        const normalizedScrollY = Math.max(0, frame.scrollY - a.spliceStartScrollY - consumed);
        await this.scene.setFlag(MODULE_ID, "conveyor", {
          currentStage: a.toStage,
          queuedNextStage: null,
          anchorScrollY: normalizedScrollY,
          anchorTimestamp: now,
          speedPxPerSec: conveyor.speedPxPerSec,
          transitionCycleAnchor: null,
          landed: false
        });
        await applyStageEnvironment(this.scene, a.toStage);
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | Failed to promote completed transition:`, err);
    }
  }

  _drawLaneOverlay() {
    const g = this.laneGraphics;
    if (!g) return;
    g.clear();

    const encounter = this._getEncounterState();
    const clientPref = game.settings.get(MODULE_ID, "showLaneDividers");
    if (!clientPref || !encounter.showLaneDividers) return;

    // Subtle 5 vertical lane dividers
    g.lineStyle(2, 0xcceeff, 0.24);
    for (let lane = 1; lane < NUM_LANES; lane++) {
      const x = lane * LANE_WIDTH_PX;
      for (let y = 0; y < SCENE_HEIGHT; y += 36) {
        g.moveTo(x, y);
        g.lineTo(x, Math.min(SCENE_HEIGHT, y + 18));
      }
    }

    // Highlight active sleigh lane subtly
    const activeX = encounter.laneIndex * LANE_WIDTH_PX;
    g.beginFill(0x7cd8ff, 0.045);
    g.drawRect(activeX, 0, LANE_WIDTH_PX, SCENE_HEIGHT);
    g.endFill();

    // Depth Band horizontal guide lines (Band 1 -> Band 2 at row 6; Band 2 -> Band 3 at row 14)
    const bandLines = [
      { row: BANDS.APPROACH.minRow, color: 0x8be0ff, alpha: 0.32 },
      { row: BANDS.CONTACT.minRow, color: 0xffd27d, alpha: 0.36 }
    ];
    for (const b of bandLines) {
      const y = b.row * GRID_SIZE;
      g.lineStyle(2, b.color, b.alpha);
      for (let x = 0; x < SCENE_WIDTH; x += 48) {
        g.moveTo(x, y);
        g.lineTo(Math.min(SCENE_WIDTH, x + 28), y);
      }
    }
  }

  /**
   * Draw golden harness trace lines linking hitched reindeer to the sleigh yoke,
   * plus dynamic safety-tether lines connecting any Dismounted PC token back to
   * Milgi's winch post at (relCol: 3, row: 19).
   */
  _drawTethersAndHarnessTraces(force = false) {
    const g = this.tetherGraphics;
    if (!g) return;

    const encounter = this._getEncounterState();
    const baseCol = laneToCol(encounter.laneIndex);
    const winchX = (baseCol + SLEIGH_GEOMETRY.WINCH_REL_COL + 0.5) * GRID_SIZE;
    const winchY = (SLEIGH_GEOMETRY.WINCH_ROW + 0.35) * GRID_SIZE;

    const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0 };
    const offset = { offsetX: rect.x ?? 0, offsetY: rect.y ?? 0 };
    const gridSize = this.scene.grid?.size ?? GRID_SIZE;
    const dismounted = [];
    for (const token of this.scene.tokens) {
      if (
        isPartyRideableToken(token) &&
        !token.hidden &&
        !isTokenAttachedToSleigh(token, encounter.laneIndex, gridSize, offset)
      ) {
        const isAnimating = Boolean(token.object?.movementAnimationPromise);
        const rawX = isAnimating ? (token.x ?? token._source?.x ?? 0) : (token._source?.x ?? token.x ?? 0);
        const rawY = isAnimating ? (token.y ?? token._source?.y ?? 0) : (token._source?.y ?? token.y ?? 0);
        const tx = rawX - rect.x + ((token.width ?? 1) * gridSize) / 2;
        const ty = rawY - rect.y + ((token.height ?? 1) * gridSize) / 2;
        dismounted.push({ id: token.id, x: tx, y: ty });
      }
    }

    const hash = `${baseCol}|${encounter.rescued.dasher}|${encounter.rescued.dancer}|${encounter.rescued.rudolph}|` +
      dismounted.map((d) => `${d.id}:${Math.round(d.x)},${Math.round(d.y)}`).join(";");
    if (!force && hash === this._lastTetherHash) return;
    this._lastTetherHash = hash;

    g.clear();

    // Leather-backed golden twin side-traces aligned to each reindeer's shoulder D-rings (cx ± 19, row + 0.36)
    const leftX = (baseCol + 1.5) * GRID_SIZE;
    const rightX = (baseCol + 3.5) * GRID_SIZE;
    const centerX = (baseCol + 2.5) * GRID_SIZE;
    const traceOffset = 0.19 * GRID_SIZE;
    const yokeY = 19.12 * GRID_SIZE;
    const frontLeftCollarY = (encounter.rescued.dasher ? 15.36 : 16.36) * GRID_SIZE;
    const frontRightCollarY = (encounter.rescued.dancer ? 15.36 : 16.36) * GRID_SIZE;

    const strokeTrace = (segments, leatherWidth = 5, goldWidth = 2.5, goldColor = 0xf2c65e, goldAlpha = 0.9) => {
      g.lineStyle(leatherWidth, 0x3b2416, 0.72);
      for (const [x0, y0, x1, y1] of segments) {
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
      }
      g.lineStyle(goldWidth, goldColor, goldAlpha);
      for (const [x0, y0, x1, y1] of segments) {
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
      }
    };

    // Twin side-traces flanking left & right reindeer columns (no lines drawn across saddles or heads)
    const sideSegments = [
      [leftX - traceOffset, yokeY, leftX - traceOffset, frontLeftCollarY],
      [leftX + traceOffset, yokeY, leftX + traceOffset, frontLeftCollarY],
      [rightX - traceOffset, yokeY, rightX - traceOffset, frontRightCollarY],
      [rightX + traceOffset, yokeY, rightX + traceOffset, frontRightCollarY]
    ];
    strokeTrace(sideSegments, 5, 2.5, 0xf2c65e, 0.92);

    // Central draft trace & cross-yoke spreader bars strictly across the open center gap
    const centerTopY = (encounter.rescued.dasher || encounter.rescued.dancer ? 15.36 : 16.36) * GRID_SIZE;
    const centerSegments = [[centerX, yokeY, centerX, centerTopY]];
    for (const row of [18, 17, 16]) {
      const sy = (row + 0.36) * GRID_SIZE;
      centerSegments.push([leftX + traceOffset, sy, rightX - traceOffset, sy]);
    }
    if (encounter.rescued.dasher) {
      centerSegments.push([leftX + traceOffset, 15.36 * GRID_SIZE, centerX, 15.36 * GRID_SIZE]);
    }
    if (encounter.rescued.dancer) {
      centerSegments.push([centerX, 15.36 * GRID_SIZE, rightX - traceOffset, 15.36 * GRID_SIZE]);
    }
    strokeTrace(centerSegments, 4, 2, 0xe2b14a, 0.72);

    // Converging lead traces from front inner collar D-rings to Rudolph's collar D-rings (row 14, relCol 2)
    if (encounter.rescued.rudolph) {
      const rudolphCollarY = 14.36 * GRID_SIZE;
      const leadSegments = [
        [leftX + traceOffset, frontLeftCollarY, centerX - traceOffset, rudolphCollarY],
        [rightX - traceOffset, frontRightCollarY, centerX + traceOffset, rudolphCollarY]
      ];
      strokeTrace(leadSegments, 5, 2.8, 0xffd26e, 0.95);
    }

    // Driver's reins from Emmet's Port Front seat box to port bridle anchor and sweeping across to starboard bridle anchor
    const reinSegments = [
      [leftX - 10, 19.34 * GRID_SIZE, leftX, 19.15 * GRID_SIZE],
      [leftX + 12, 19.34 * GRID_SIZE, leftX, 19.15 * GRID_SIZE]
    ];
    strokeTrace(reinSegments, 4, 1.8, 0xffdf8c, 0.88);
    // Gentle curved sweep across the dash connecting the port & starboard bridle anchors
    g.lineStyle(4, 0x3b2416, 0.7);
    g.moveTo(leftX, 19.15 * GRID_SIZE);
    g.quadraticCurveTo(centerX, 19.29 * GRID_SIZE, rightX, 19.15 * GRID_SIZE);
    g.lineStyle(1.8, 0xffdf8c, 0.88);
    g.moveTo(leftX, 19.15 * GRID_SIZE);
    g.quadraticCurveTo(centerX, 19.29 * GRID_SIZE, rightX, 19.15 * GRID_SIZE);

    // Safety-tether lines from Milgi's winch post to every Dismounted PC token
    for (const d of dismounted) {
      // Subtle glow + taut braided-rope line
      g.lineStyle(6, 0xffc864, 0.25);
      g.moveTo(winchX, winchY);
      g.lineTo(d.x, d.y);

      g.lineStyle(2.5, 0xffe4a0, 0.9);
      const dx = d.x - winchX;
      const dy = d.y - winchY;
      const dist = Math.hypot(dx, dy);
      const steps = Math.max(4, Math.floor(dist / 24));
      for (let i = 0; i < steps; i += 2) {
        const t0 = i / steps;
        const t1 = Math.min(1, (i + 1.2) / steps);
        g.moveTo(winchX + dx * t0, winchY + dy * t0);
        g.lineTo(winchX + dx * t1, winchY + dy * t1);
      }

      // Anchor rings
      g.beginFill(0xffd26e, 0.9);
      g.drawCircle(winchX, winchY, 5);
      g.drawCircle(d.x, d.y, 6);
      g.endFill();
    }
  }

  /**
   * Escalating Storm Visibility Mask + Rudolph's Dynamic Crimson Beacon Cone.
   * - Sections 1-2: Toggleable whiteout mask over Band 1 (Horizon, Rows 0-5).
   * - Section 3: Heavy blizzard fog over Band 1 + partial obscurement into Band 2 (Rows 6-13).
   * - Section 4: Blinding storm whiteout across the upper map with Rudolph's dynamic Crimson
   *   Beacon Cone projecting upward from Row 14, cutting clear visibility through the sleigh's
   *   lane and adjacent lanes!
   * GMs see reduced opacity so they can manage Band 1/2 hazards seamlessly.
   */
  _drawWeatherAndBeacon(stageOverride = null) {
    const g = this.weatherGraphics;
    if (!g) return;
    g.clear();

    const encounter = this._getEncounterState();
    const worldPref = game.settings.get(MODULE_ID, "showWhiteoutMask");
    if (!worldPref || !encounter.showWhiteoutMask) return;

    const conveyor = this._getConveyorState();
    const stageId = stageOverride ?? this._lastEffectiveStage ?? conveyor.currentStage;
    const sectionNum = STAGE_META[stageId]?.sectionNumber ?? 0;
    if (sectionNum === 0 || stageId === STAGES.FINAL_LANDING) return;

    const isGM = Boolean(game.user?.isGM);
    const revealed = Boolean(encounter.truesightRevealed);
    // GM sees a translucent fog indicator; Truesight also clears/thins the Horizon veil
    const gmFactor = isGM ? 0.34 : 1.0;
    const revealFactor = revealed ? 0.25 : 1.0;

    const band1H = (BANDS.HORIZON.maxRow + 1) * GRID_SIZE; // 600 px
    const band2Bottom = (BANDS.APPROACH.maxRow + 1) * GRID_SIZE; // 1400 px

    if (sectionNum <= 2) {
      // Sections 1-2: Band 1 Horizon Whiteout Mask with feathered lower edge
      const maxAlpha = (sectionNum === 1 ? 0.72 : 0.84) * gmFactor * revealFactor;
      const steps = 10;
      for (let i = 0; i < steps; i++) {
        const y0 = (i / steps) * (band1H + 90);
        const h = (band1H + 90) / steps + 1;
        const fade = i < 6 ? 1.0 : Math.max(0, 1.0 - (i - 5) / 5);
        g.beginFill(0xdceeff, maxAlpha * fade);
        g.drawRect(0, y0, SCENE_WIDTH, h);
        g.endFill();
      }
      return;
    }

    if (sectionNum === 3) {
      // Section 3: Thick storm fog over Band 1 + partial obscurement into Band 2
      const band1Alpha = 0.90 * gmFactor * revealFactor;
      const band2Alpha = 0.56 * gmFactor * (revealed ? 0.45 : 1.0);

      g.beginFill(0xd2e4f4, band1Alpha);
      g.drawRect(0, 0, SCENE_WIDTH, band1H);
      g.endFill();

      const steps = 10;
      const band2H = band2Bottom - band1H;
      for (let i = 0; i < steps; i++) {
        const y0 = band1H + (i / steps) * band2H;
        const h = band2H / steps + 1;
        const fade = 1.0 - (i / steps) * 0.75;
        g.beginFill(0xc6dcef, band2Alpha * fade);
        g.drawRect(0, y0, SCENE_WIDTH, h);
        g.endFill();
      }
      return;
    }

    // Section 4 (Maelstrom Gauntlet): Blinding storm whiteout across upper map
    // with Rudolph's dynamic Crimson Beacon Cone carving clear visibility upward!
    const fogAlpha = 0.94 * gmFactor * (revealed ? 0.55 : 1.0);
    const hasRudolph = Boolean(encounter.rescued?.rudolph);
    const baseCol = laneToCol(encounter.laneIndex);
    const rudolphX = (baseCol + 2.5) * GRID_SIZE;
    const rudolphY = 14.12 * GRID_SIZE;

    if (!hasRudolph) {
      // Without Rudolph, blinding whiteout engulfs Bands 1 & 2 completely
      g.beginFill(0xe4f1fc, fogAlpha);
      g.drawRect(0, 0, SCENE_WIDTH, band2Bottom + 100);
      g.endFill();
      return;
    }

    // Carve Rudolph's Beacon Cone out of the whiteout polygon using PIXI beginHole/endHole!
    const pulse = Math.sin(this._beaconPhase) * 28;
    // Cone starts at Rudolph's glowing nose and fans upward across the sleigh's lane + adjacent lanes
    const topLeftX = Math.max(0, rudolphX - LANE_WIDTH_PX * 1.45 - pulse);
    const topRightX = Math.min(SCENE_WIDTH, rudolphX + LANE_WIDTH_PX * 1.45 + pulse);
    const conePts = [
      rudolphX - 38, rudolphY + 10,
      topLeftX, 0,
      topRightX, 0,
      rudolphX + 38, rudolphY + 10
    ];

    g.beginFill(0xe2f0fc, fogAlpha);
    g.drawRect(0, 0, SCENE_WIDTH, band2Bottom + 120);
    g.beginHole();
    g.drawPolygon(conePts);
    g.endHole();
    g.endFill();

    // Warm translucent Crimson Beacon beam glow projecting upward from Rudolph
    const beamAlpha = (0.14 + Math.sin(this._beaconPhase) * 0.03) * (isGM ? 0.85 : 1.0);
    g.beginFill(0xff2e4c, beamAlpha);
    g.drawPolygon(conePts);
    g.endFill();

    // Inner bright ruby core beam aligned to the sleigh's exact lane
    const innerPts = [
      rudolphX - 18, rudolphY + 4,
      Math.max(0, rudolphX - LANE_WIDTH_PX * 0.58), 0,
      Math.min(SCENE_WIDTH, rudolphX + LANE_WIDTH_PX * 0.58), 0,
      rudolphX + 18, rudolphY + 4
    ];
    g.beginFill(0xff7888, beamAlpha * 0.75);
    g.drawPolygon(innerPts);
    g.endFill();

    // Radiant nose halo around Rudolph's square
    g.beginFill(0xff2442, 0.34);
    g.drawCircle(rudolphX, rudolphY, 54 + Math.sin(this._beaconPhase) * 6);
    g.endFill();
    g.beginFill(0xff9aa6, 0.55);
    g.drawCircle(rudolphX, rudolphY, 22);
    g.endFill();
  }

  _updateSnowParticles(delta, stageId, speedPxPerSec) {
    const g = this.snowParticles;
    if (!g) return;
    g.clear();

    const sectionNum = STAGE_META[stageId]?.sectionNumber ?? 0;
    if (sectionNum === 0 || stageId === STAGES.FINAL_LANDING || speedPxPerSec <= 5) return;

    const dt = (delta || 1) / 60;
    const activeCount = Math.min(this.particleData.length, sectionNum * 22);
    const windDx = sectionNum * 75;
    const fallDy = Math.max(220, speedPxPerSec * 1.45);

    for (let i = 0; i < activeCount; i++) {
      const p = this.particleData[i];
      p.x = (p.x + windDx * p.speedMul * dt) % SCENE_WIDTH;
      p.y = (p.y + fallDy * p.speedMul * dt) % SCENE_HEIGHT;
      if (p.x < 0) p.x += SCENE_WIDTH;

      g.lineStyle(sectionNum >= 3 ? 2.2 : 1.5, 0xf0f8ff, p.alpha * (0.45 + sectionNum * 0.14));
      g.moveTo(p.x, p.y);
      g.lineTo(p.x + (windDx / fallDy) * p.len, p.y + p.len);
    }
  }

  /**
   * Cleanly tear down ticker listeners, masks, sprites, and PIXI containers on canvasTearDown.
   */
  destroy() {
    this.disposed = true;
    this.mounted = false;

    if (this._tickerFn && canvas?.app?.ticker) {
      canvas.app.ticker.remove(this._tickerFn);
    }
    this._tickerFn = null;

    for (const container of [
      this.bgContainer,
      this.laneContainer,
      this.tetherContainer,
      this.weatherContainer
    ]) {
      if (container) {
        container.parent?.removeChild(container);
        container.destroy({ children: true, texture: false, baseTexture: false });
      }
    }

    this.spritePool.clear();
    this.textures.clear();
    this.bgContainer = null;
    this.bgMask = null;
    this.laneContainer = null;
    this.tetherContainer = null;
    this.weatherContainer = null;
    this.laneGraphics = null;
    this.tetherGraphics = null;
    this.weatherGraphics = null;
    this.snowParticles = null;
  }
}
