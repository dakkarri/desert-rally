# رالي الصحراء — Desert Rally 3D

A playable 3D desert rally stage in the browser: chase camera behind a buggy, five opponents,
a live position counter, speedometer, nitro boost and a results screen.

**Play:** https://dakkarri.github.io/desert-rally/

## Stages

Two stages ship with the game, picked from the start screen:

- **رالي الصحراء** — 5.2 km of open dunes, twelve corners, a rocky canyon section and a palm oasis.
- **وادي الصخر** — 4.2 km of rock walls and tighter corners.

The choice is remembered between sessions. Routes are data (`stages.js` + `route.js`), so more stages are
added without touching the game loop.

## Controls

| Action | Keys |
| --- | --- |
| Accelerate | `↑` / `W` |
| Brake / reverse | `↓` / `S` |
| Steer | `←` `→` / `A` `D` |
| Nitro boost | `Shift` (or `Space`) |
| Restart | `R` |
| Start race | `Enter` / `Space` / the start button |

## What's in it

- 5.2 km procedurally generated stage: wandering road, rolling dunes, boulder fields, rock
  buttes, a dusty trail with tyre ruts, roadside marker posts and flags.
- Low warm sun with long shadows, warm haze fog, gradient sky with sun glow.
- Arcade handling: fast acceleration, forgiving steering, off-road grip loss, dust plumes.
- Five AI opponents with their own racing lines, corner braking and lane changes.
- HUD in Arabic: position out of six, speed (km/h), distance to the finish, race timer, nitro bar.
- Results screen with your placing, your time and your best time this session; instant restart.
- Adaptive resolution keeps it smooth on modest laptops.

## Tech

Plain ES modules, no build step, no network calls. [three.js](https://threejs.org) r160 is vendored
in this repo (`three.module.js`, MIT licence, © three.js authors) so the game runs offline.
Everything else is generated in code: terrain, textures, cars, scenery, dust.

Open `index.html` from any static server (or just visit the link above).
