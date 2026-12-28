# pixelfx P0 18 effects — vendor bundle (도트 시너지 RPG v152.2)

- Upstream: https://github.com/patch-gg/pixelfx — `main` @ `5294518ce7c72e48b6100a744596e0acf57f2826` (package version `0.3.1`)
- License: **MIT** — Copyright (c) 2026 Patch · Copyright (c) 2026 Hugo Duprez (see `LICENSE`, `NOTICE.md`)
  - `NOTICE.md` inherited notices: parts of `src/core/sim.js` and effects marked at the top of their source adapt
    Sprite Fusion's pixel art VFX (Copyright (c) 2026 Hugo Duprez, MIT).
  - `gallery/fonts` (Patch Pixel font) is **NOT** MIT and is **NOT** included here.
- Bundle: `v152_pixelfx_effects.min.js` — slim core + the 18 P0 standalone effects only.
  No `o.actor`-dependent effects, no `gallery/`, `docs/`, `tools/`, `fonts/`.
  Built with esbuild 0.25.10: `esbuild pxf_entry.js --bundle --minify --format=iife --target=es2017 --legal-comments=inline --banner:js=...`

## 18 P0 effects (id → module)

| # | id | duration | loop | back layer |
|---:|---|---:|---|---|
| 1 | `impacts/hit-spark` | 0.5s | – | – |
| 2 | `impacts/crit-hit` | 0.9s | – | – |
| 3 | `melee/sword-slash` | 0.75s | – | – |
| 4 | `melee/heavy-cleave` | 1.9s | – | ✓ |
| 5 | `melee/double-slash` | 0.8s | – | – |
| 6 | `fire/fireball` | 1.2s | ✓ loop | – |
| 7 | `fire/flame-pillar` | 5.0s | – | ✓ |
| 8 | `water/splash` | 2.5s | – | ✓ |
| 9 | `water/water-jet` | 1.0s | ✓ loop | – |
| 10 | `ice/frost-nova` | 3.4s | – | ✓ |
| 11 | `ice/ice-lance` | 0.8s | ✓ loop | – |
| 12 | `lightning/lightning-strike` | 3.0s | – | ✓ |
| 13 | `lightning/zap-hit` | 0.9s | – | ✓ |
| 14 | `holy/holy-pillar` | 3.5s | – | ✓ |
| 15 | `holy/heal-aoe` | 2.9s | – | ✓ |
| 16 | `shadow/hex-sigil` | 4.2s | – | ✓ |
| 17 | `shadow/dark-explosion` | 3.8s | – | ✓ |
| 18 | `arcane/magic-circle-cast` | 3.9s | – | ✓ |

## Runtime adapter

`v152_pixelfx_fx.js` — `window.V152PixelFX` (low-res `PX=2` overlay canvases `#v152-pxfx-back` / `#v152-pxfx-front`,
driven by the game's existing `v115VfxLoop`, no own rAF/setInterval). Emergency switch: `window.V152_ENABLED = false` or `?pxfx=0`.
