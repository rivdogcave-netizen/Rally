# Rally

<!-- omgithub:readme:start -->
## 🚀 Build, play, and remix with OMGithub

**Remixed using [OMGithub.com](https://go.ondev.store/).**

[![OMGithub](https://img.shields.io/badge/OMGithub-Open%20project-orange?style=for-the-badge)](https://go.ondev.store/rivdogcave-netizen/Rally)
[![GitHub](https://img.shields.io/badge/GitHub-Source-181717?logo=github&style=for-the-badge)](https://github.com/rivdogcave-netizen/Rally)

- 🎮 [Open the project](https://go.ondev.store/rivdogcave-netizen/Rally).
- ✨ [Remix this project](https://go.ondev.store/rivdogcave-netizen/Rally?remix=1).
- 💻 [Explore the source](https://github.com/rivdogcave-netizen/Rally).
- 🛠️ [Check build runs](https://github.com/rivdogcave-netizen/Rally/actions).
- 🐛 [Report an issue](https://github.com/rivdogcave-netizen/Rally/issues).
- 👤 [Explore the creator's projects](https://go.ondev.store/rivdogcave-netizen).
- 🌍 [Create with OMGithub](https://go.ondev.store/).
- 🧬 [Explore the remix source](https://github.com/rivdogcave-netizen/Rally).
<!-- omgithub:readme:end -->

## Ridgeline Rally

A tiny pixelated low-poly 3D rally game set in a gravel forest, with a fresh random stage every run.

- **Random stages:** Every run generates a new 0.85–1.8 km point-to-point forest route with sweeping corners, hairpins, narrow technical sections, banked bends, rolling hills, long crests, sharp drops, crest jumps and a checkered finish line. Gravel, loose dirt and rough rutted surfaces are mixed together with worn edges, camber and slight banking.
- **Three rally cars:**
  - **RWD — Vulpine RS:** tail-happy classic, loose on power and lift-off, big handbrake angles.
  - **FWD — Sparrow GTI:** planted hot hatch, strong launch, pushes wide under power.
  - **AWD — Northstar 4:** all-wheel traction monster, fastest out of corners and hardest to unsettle.
- **Arcade handling:** progressive steering, weight transfer, body roll and pitch, liftoff/power oversteer or understeer, surface-dependent grip, handbrake turns, floaty crest jumps and springy landing suspension bounce.
- **Off-road freedom:** There are no invisible roadside barriers or arrow jump markers. You can leave the road anywhere; rough ground gradually slows the car without resetting it, and tree impacts bounce the car back, scrub speed and add damage that reduces performance. Use the **R** key to restart from the stage start.
- **Co-driver pacenotes:** Timed spoken callouts (Web Speech Synthesis with an audio-tone fallback) warn you about upcoming corners, hairpins, jumps, crests, drops and the finish line, with the current note echoed in the HUD. A tiny HUD line shows damage and progress.
- **Controls:**
  - Desktop: **Arrows / WASD** to drive, **Space** handbrake, **Enter** to start / start a new stage, **R** to restart the current stage.
  - Touch: on-screen left/right steering, gas, brake/reverse and handbrake buttons.
- **Goal:** Cross the finish line as fast as you can; your best time is saved locally.

### Play locally

```bash
python3 -m http.server 3000
# open http://localhost:3000/
```

Add `?debug=1` for a small `window.__rally` debug hook (stage regeneration, teleport and car selection).

### Tests

```bash
node tests/drive-test.mjs
```

The headless test suite checks seeded stage variety and feature coverage, route self-clearance, pacenotes, finish flow, full-stage autopilot completion for all three cars, jumps and landing suspension, progressive steering and steering direction, drivetrain handling differences, surface grip, off-road slowdown without barriers, tree collision bounce/damage and reverse/brake behavior.

The game uses locally vendored Three.js and procedural art/audio with a low-resolution pixel buffer (max 480px), instanced low-poly scenery, no shadows, and no post-processing. It is designed to run well on low-end phones and in mobile browsers.

