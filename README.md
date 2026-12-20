# Blizzard Sleighride — Stationary Sleigh Treadmill

A complete, standalone **Foundry VTT v14** & **`dnd5e` v6.1.2** module (`id: "blizzard-sleighride"`) for a step-based vertical-scroller vehicle encounter inspired by *Raptor: Call of the Shadows* and *SkiFree*.

- **Zero External Module Dependencies:** Does **not** require `token-attacher`, `rideable`, or `tile-scroll`.
- **Native Foundry VTT v14 APIs:** Built strictly for Foundry v14 (`ApplicationV2`, `HandlebarsApplicationMixin`, `DialogV2`, `PrimaryCanvasGroup.SORT_LAYERS`, v14 `getSceneControlButtons`).
- **Native `dnd5e` v6.1.2 Enrichers:** All GM/event chat cards emit clickable `[[/check ...]]`, `[[/save ...]]`, and `[[/damage ...]]` rolls.

---

## Quick Start (GM)

1. Enable **Blizzard Sleighride — Stationary Sleigh Treadmill** in your Foundry v14 `dnd5e` (v6.1.2+) world.
2. Click the **Sleigh** tool button in the Token Scene Controls toolbar (or run `game.modules.get("blizzard-sleighride").api.openHUD()`).
3. In the **GM Director HUD**:
   - Click **Create 25×25 Encounter Scene** (auto-configures a `2500×2500 px`, `100 px` / `5 ft` grid, deploys the `3×3` Sleigh Tile + 6 Base non-blocking Reindeer Harness Tiles in Lane 3, and provisions all targetable `dnd5e` v6.1.2 obstacle, mirage, monster, and Corrupted Reindeer boss Actors).
   - Click **Auto-Seat Party** (choose **Side-Runners** or **Flank Reindeer** for Milo & Noatak).
   - Click **🚀 Launch Sleigh** to scroll off the Snowglobe Edge (`Transition 1`) seamlessly into the **Outer Void (`Section 1`)**.
   - Use **▲ Advance Next Patch**, **Pilot / Lane Shifts (`◀◀ L2` `◀ L1` `R1 ▶` `R2 ▶▶`)**, **👁️ Viggo Truesight**, and **✨ Hitch Dasher / Dancer / Rudolph** to run the encounter.

---

## Architecture Highlights

### 1. 9-Tile Leapfrog & Transition Background Conveyor (`BlizzardConveyorLayer`)
- Mounted inside `canvas.primary` (`SORT_LAYERS.SCENE`) **only** on scenes flagged with `scene.getFlag("blizzard-sleighride", "active") === true`, and cleanly disposed on `canvasTearDown`.
- **Zero Per-Frame DB Updates:** Driven deterministically on every connected client from `scene.flags["blizzard-sleighride"].conveyor` (`anchorScrollY`, `anchorTimestamp`, `speedPxPerSec`, `currentStage`, `queuedNextStage`, `transitionCycleAnchor`).
- **Pixel-Matched Seamless Topology:**
  1. `transition-1-snowglobe-edge.png` (`2500×2500`, `Top(T1) == Bottom(S1)`)
  2. `section-1-outer-void.png` (`2500×2500`, self-looping)
  3. `transition-2-into-gale.png` (`2500×1250`, `S1 → S2`)
  4. `section-2-gale-debris.png` (`2500×2500`, self-looping)
  5. `transition-3-into-storm.png` (`2500×1250`, `S2 → S3`)
  6. `section-3-heavy-storm.png` (`2500×2500`, self-looping)
  7. `transition-4-into-maelstrom.png` (`2500×1250`, `S3 → S4`)
  8. `section-4-maelstrom-gauntlet.png` (`2500×2500`, self-looping)
  9. `final-section-landing-pad-v2.png` (`2500×2500`, smooth kinematic deceleration to `y = 0, speed = 0`)
- Uses `Math.round` + `1px` overlap guard to prevent WebGL subpixel seams.

### 2. 5 Flight Lanes, 3 Depth Bands, & Dynamic Storm Visibility
- **Lanes 1–5** (`5` squares / `25 ft` wide each): Cols `0–4`, `5–9`, `10–14` (Start), `15–19`, `20–24`.
- **Depth Bands:** Band 1 Horizon (`Rows 0–5`), Band 2 Approach / Artillery (`Rows 6–13`), Band 3 Contact & Vehicle (`Rows 14–24`).
- **Escalating Storm Masks & Rudolph's Beacon:** Whiteout mask over Band 1 in Sections 1–2, expanding into Band 2 in Section 3, and full blinding maelstrom in Section 4 carved open by Rudolph's dynamic **Crimson Beacon Cone** projecting upward from Row 14.

### 3. Compact `3×3` 5-Seat Sleigh, Non-Blocking Harness, & Outriders
- **5 Interior Seats (`relCol 1..3, rows 19..21`):** Emmet Galloway (Driver), Milgi Bronzehell (Shotgun/Winch), Kenia (Port Mid Artillery), Brynnar (Starboard Mid Storm Control), Hilti (Rear Hearth-Bench).
- **Non-Blocking Reindeer Harness (`TileDocument`s locked below the Token Layer):** 6 Base Reindeer (`rows 16–18`), Dasher & Dancer (`row 15`), Rudolph (`row 14`), so Viggo (Lookout Mount) and flank riders can always be clicked and dragged without accidentally selecting reindeer tiles.
- **Combined Synchronized Carry Mask & Dismount Detection:** Steering batch-updates the sleigh tile, harness tiles, and every PC token inside the sleigh body + outer side-runners (`relCol 0 & 4, rows 19..21`) + harness (`relCol 1..3, rows 14..18`). Dragging a token outside automatically marks it **Dismounted**, renders a PIXI safety-tether line back to Milgi's winch post, and lets you pull them back with **Winch Outriders Aboard**.

### 4. Custom Art Overrides & Asset Regeneration
- Every one of the 9 background tiles, vehicle/harness sprites, corrupted boss tokens, obstacles, mirages, and storm monsters has a `filePicker: "image"` **Module Setting** so you can swap in custom PNG/WebP art directly from Foundry's UI.
- To regenerate the bundled procedural seamless assets (with automated pixel-diff seam verification):
  ```bash
  python3 tools/generate_assets.py
  ```
- To run the automated module verification test suite:
  ```bash
  node --test tests/verify-module.mjs
  ```
