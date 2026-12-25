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

A tiny pixelated low-poly 3D rally game: one car, one gravel forest stage, one clock.

- **Stage:** Blackpine Forest — 1.31 km of gravel corners and two crest jumps.
- **Desktop controls:** Arrows / WASD to drive, Enter to start or restart, R to restart a run.
- **Touch controls:** On-screen left/right steering with gas and brake buttons.
- **Goal:** Cross the finish line as fast as you can; your best time is saved locally.

### Play locally

```bash
python3 -m http.server 3000
# open http://localhost:3000/
```

### Tests

```bash
node tests/drive-test.mjs
```

The game uses locally vendored Three.js and procedural art/audio with a low-resolution pixel buffer, no shadows, and no post-processing. It is designed to run well on low-end phones and in mobile browsers.

