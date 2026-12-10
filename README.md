# Nocturne at Meridian House

A 1926 Art Deco noir **3D vertical-layer stealth strategy & mystery game** built with Three.js, React, and TypeScript.

You arrive at the outer iron gate of **Meridian House** at midnight with only a torn telegram in your coat pocket:

> *"THE MERIDIAN DOES NOT KEEP TIME. FIND WHAT VANCE HID BEFORE THE BELL STRIKES ONE. — A."*

There are no GPS waypoints or explicit objective checklists. Explore five stacked architectural floors spanning exterior and interior environments, inspect clues, outmaneuver coordinated patrols, solve interconnected mechanical and observational puzzles, and escape with the truth—**get caught and the run ends instantly.**

---

## Key Features

- **5 Interconnected Vertical Layers in One Cohesive World**:
  - **B1 — Sea-Cave & Boiler Cistern**: Flooded basalt cavern, moored skiff dock, glowing coal boilers, and cellar steam mains.
  - **1F — Moonlit Courtyard & Grand Foyer**: Rain-slick exterior cobblestone hedge labyrinth, central fountain, and interior Art Deco marble lobby.
  - **2F — Velvet Gallery & Cartographer's Study**: Acoustic creaky floorboards, gallery canvases, cartographer's globe, and curator's brass cryptex vault.
  - **3F — Clockwork Belfry & Telegraph Hub**: Rotating brass gears, swinging pendulum shaft, and the syndicate's cross-floor shortwave relay.
  - **ROOF — Glass Dome Observatory & Beacon Walk**: Sweeping lighthouse spotlight, brass azimuth telescope, and the Meridian Astrolabe Core.
- **2D Per-Layer Movement + 90° Camera Orbit**: Move cleanly in 2D (`X-Z`) on your active floor while rotating the 3D isometric camera in smooth 90° increments (`Q` / `E` or HUD compass) with camera-relative controls and wheel/pinch zoom.
- **Strict Vertical Occlusion, Portal Peeking & Aether Lens X-Ray**:
  - Only your current vertical layer is visible by default.
  - Approach any grate, staircase, dumbwaiter, freight lift, or hatch to **Peek (`F`)** live into the connected layer before committing (while staying vulnerable on your own floor).
  - Activate the rechargeable **Aether Lens (`X`)** for a temporary exploded 5-layer X-ray blueprint view revealing enemies, sightlines, conduits, and comms networks across every floor simultaneously.
- **Deep Stealth, Continuous Suspicion & Unit-Specific Coordination**:
  - Raycasted, wall-clipped core and peripheral vision cones scaled by light/shadow exposure and crouch stance, plus footsteps, creaky boards, coin decoys, and rear awareness.
  - **Slightly alerted (`?`)** guards halt patrol, investigate the last stimulus via 2D grid A* pathfinding, sweep with their lanterns, and return at heightened vigilance.
  - **Alarmed (`!`)** guards pursue (including chasing through unlocked portals) and coordinate at distinct archetype and distance-scaled speeds:
    - **Harbor Watchman** — Slow whistle/shout (same floor, distance-delayed).
    - **Signal Officer** — Fast shortwave radio relaying **across adjacent floors** unless you sabotage the Belfry Telegraph Breaker.
    - **Clockwork Hound** — Hyper-acute hearing with near-instant chime links to other Hounds.
    - **Master Sentinel** — Wide arc-lamp and command orders directing nearby guards to **flank portals**.
- **Procedural Web Audio & Responsive Desktop + Mobile Controls**: Synthesized ambience, stealth cues, and comms alerts with zero external audio assets; full keyboard/mouse controls plus touch thumbstick and radial Aether ring on mobile.

---

## Controls

| Action | Desktop | Touch / Mobile |
| --- | --- | --- |
| Move (camera-relative 2D) | `WASD` / Arrow keys | Brass thumbstick |
| Crouch / Creep silently | `Shift` (hold or tap) | `CROUCH` button |
| Rotate Camera 90° | `Q` / `E` or compass | Compass `↺` / `↻` |
| Zoom In / Out | Mouse wheel | Two-finger pinch |
| Peek Portal | `F` | `PEEK` button |
| Interact / Traverse | `Space` | `ACT` button |
| Aether Lens (X-Ray) | `X` | `X-RAY` button |
| Toss Brass Coin Decoy | `C` or Right-Click | `×5` Coin button |
| Field Notebook (Clues, Satchel, Dossier, Hints) | `Tab` | Book icon |
| Controls / Mute Audio | `H` / `M` | `?` / Speaker icons |

---

## Quick Start

```bash
npm install
npm run dev
```

### Build & Test

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest stealth AI, coordination, portal safety & full 5-floor playthrough suite (18 tests)
npm run build       # Production build (dist/)
npm run preview     # Preview production bundle
```

---

## Architecture

- `src/data/` — 5-floor Meridian House architectural geometry, portals, lights, interactables, clues, and mystery hints (`floors.ts`, `mystery.ts`).
- `src/engine/` — Deterministic stealth simulation, 2D grid A* pathfinding, LOS raycasting, suspicion/coordination state machine, Web Audio synthesis, and Vitest suite (`stealthAI.ts`, `simulation.ts`, `audio.ts`, `worldData.ts`, `constants.ts`).
- `src/renderer/` — Three.js procedural PBR textures, sculpted architectural & character meshes, effective-range vision cones, Peek aperture, and exploded 5-layer Aether X-Ray (`SceneRenderer.ts`, `meshBuilders.ts`, `effects.ts`, `proceduralTextures.ts`).
- `src/ui/` — Art Deco HUD, Field Notebook, Cryptex & Telescope puzzle modals, Title Screen, and Forensic Capture / Gazette outcomes.
