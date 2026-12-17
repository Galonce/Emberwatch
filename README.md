# Emberwatch

A browser-based wildfire operator interface about one problem: **making decisions from incomplete drone data.**

A fire simulation runs underneath as ground truth, but the operator never sees it. The map shows only what drones have reported, and every area is marked as **known** (seen recently), **estimated** (seen, but stale) or **unknown** (never seen).

The structure is the same as a defense command-and-control picture, in a civilian domain.

## Status

**Stage 1: simulation and sensor picture** (current)

- [x] Stochastic grid fire model with fuel, wind and slope, behind a `FireSimulation` interface
- [x] Patrolling drones with sensor footprints
- [x] Operator picture built only from drone reports, with known / estimated / unknown states
- [x] Developer truth view (press `T`), clearly labeled
- [ ] Stage 2: 30-minute probabilistic spread forecast (many perturbed runs in a Web Worker)
- [ ] Stage 3: suggestions the operator can approve or override (drone retasking, firebreaks)

The forecast and suggestions are rule-based decision support, not machine learning.

## Architecture

```
src/
  sim/       Ground truth. GridFireSim implements the FireSimulation interface.
  sensors/   Drones and the OperatorPicture. The only bridge from truth to the UI.
  render/    Canvas rendering. Operator mode reads only the OperatorPicture.
  scenario.ts  Map size, wind, ignition point, drone routes.
```

The rule that holds it together: **nothing in the UI reads the simulation directly**, except the labeled developer view.

## Running it

```sh
npm install
npm run dev       # local dev server
npm test          # unit tests (Vitest)
npm run build     # type-check and production build
```

Desktop browsers only. Keys: `Space` pause, `+` / `-` sim speed, `T` truth view.

## Deploying

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds and publishes to GitHub Pages. In the repo's **Settings → Pages**, set the source to **GitHub Actions**. On a free GitHub plan, Pages requires the repo to be public.

Built with AI-assisted development (Claude Code).
