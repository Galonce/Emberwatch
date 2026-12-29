# Emberwatch

**[Try it live →](https://galonce.github.io/Emberwatch/)** (desktop, tablet or phone)

A browser-based wildfire operator interface about one problem: **making decisions from incomplete drone data.**

A fire simulation runs underneath as ground truth, but the operator never sees it. The map shows only what drones have reported, and every area is marked as **known** (seen recently), **estimated** (seen, but stale) or **unknown** (never seen).

The structure is the same as a defense command-and-control picture, in a civilian domain.

## Status

**Stage 1: simulation and sensor picture, on real maps** (current)

- [x] Stochastic grid fire model with fuel, wind and slope, behind a `FireSimulation` interface
- [x] Real locations: satellite basemap, mapped vegetation, elevation and event wind
- [x] Drone cameras projected onto the terrain: oblique views are trapezoids, ridges hide what's behind them
- [x] Drones flown by crews on tasks (orbit the fire, survey lanes, scout stale areas), with wandering headings, wind drift and battery swaps
- [x] Operator picture built only from drone reports, with known / estimated / unknown states
- [x] Developer truth view (press `T`), clearly labeled
- [ ] Stage 2: 30-minute probabilistic spread forecast (many perturbed runs in a Web Worker)
- [ ] Stage 3: suggestions the operator can approve or override (drone retasking, firebreaks)

The forecast and suggestions are rule-based decision support, not machine learning.

## Architecture

```
src/
  sim/       Ground truth. GridFireSim implements the FireSimulation interface.
  locations/ The list of real places, map loading, and wind records.
  sensors/   Cameras, drone flight, the Fleet and the OperatorPicture. The only bridge from truth to the UI.
  render/    Canvas rendering. Operator mode reads only the OperatorPicture.
  scenario.ts  Builds a run at a location: terrain, ignition point, drone routes.
scripts/
  build_locations.py  Generates public/locations/ from open datasets.
```

The rule that holds it together: **nothing in the UI reads the simulation directly**, except the labeled developer view.

The satellite map, roads and names stay faintly visible in unknown areas, because an operator would already have a map. Only the fire picture has to be earned by a drone.

## Drones and sensing

The drones are modeled on the small multirotors many fire agencies fly, with a ~40° thermal camera.

- **Footprint.** Each frame, rays through the camera's corners and edges are cast onto the elevation model. Looking ahead at an angle gives a trapezoid; looking straight down gives a small rectangle; hills bend the edges. Ground behind a ridge isn't reported.
- **What gets reported.** Active fire is hot, so it stands out up to 1.4 km away, but distant fire can be missed, and each hot spot is placed with an error of about 5 m plus 2% of range. Cooler ground is only reported as clear within 900 m.
- **Flight.** One team launches from a spot upwind of the reported start. D1 orbits the fire with the camera turned inward and widens the orbit as reports grow. D2 and D4 scout, choosing where to go next by where the picture is oldest. D3 flies mapping lanes with the camera pointed down. Headings wander, speed varies, crosswind pushes tracks off line, and crews stop to look at new heat. Batteries last about 38 minutes, then the drone flies home for a 4-minute swap.
- **Two report layers**, as on real incidents:
  - *Live detections* (`L`): what the cameras see, reaching the operator 4 to 15 seconds after capture. Fresh, but patchy and noisy.
  - *Approved perimeters* (`P`): every 20 minutes the team turns recent reports into a heat perimeter with intense, scattered and isolated heat (the NWCG infrared map classes). Stitching, interpretation and pilot approval take 10 to 25 minutes, so each product describes the fire as it was, and is labeled with its age.
- **Crew decisions read only the operator picture.** Where to orbit and where to scout come from reports, never from the simulation.

## Real locations

Each location is a 9.6 x 6 km area in 30 m cells.

| Location | Event | Wind |
| --- | --- | --- |
| Mount Carmel, Israel | Carmel forest fire, December 2, 2010 | Hourly, Haifa station |
| Jerusalem Hills, Israel | Beit Meir fire, August 15, 2021 | Hourly, Jerusalem station |
| Feather River canyon, California | Camp Fire, November 8, 2018 | 15 m/s reported at the scene, held constant |

What drives the fire:

- **Vegetation** (ESA WorldCover, 10 m) sets the fuel. Trees and shrubs carry the most. Roads and houses thin it out. Water, bare ground and built-up areas don't burn.
- **Elevation** (Copernicus DEM, 30 m) sets the slope. Fire runs uphill faster.
- **Wind** (NOAA hourly records) changes over the run. It can also be set by hand.

What it leaves out: wind bending around terrain, embers starting new fires ahead of the front, fuel moisture, burning buildings and firefighting. These are scenarios set in real places, not reconstructions, and the model is not validated for real-world use. Forward spread was tuned to the same order as the rule of thumb of 10% of wind speed; it runs somewhat slower than that.

To add a place, add it to `scripts/build_locations.py` and `src/locations/catalog.ts`, then run:

```sh
pip install rasterio pyarrow numpy pillow shapely
python scripts/build_locations.py <location-id>
```

The generated files are committed, so the site needs no API keys and calls no map service.

### Data credits

- Contains modified Copernicus Sentinel data (2018, 2021).
- © ESA WorldCover project 2021. Contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium. CC BY 4.0.
- Copernicus DEM: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.
- Roads and place names: © OpenStreetMap contributors, Overture Maps Foundation. ODbL.
- Wind: NOAA Integrated Surface Database; NIST Camp Fire progression timeline.

## Running it

```sh
npm install
npm run dev       # local dev server
npm test          # unit tests (Vitest)
npm run build     # type-check and production build
```

Works on desktop and touch screens. On a phone or tablet: pinch to zoom, drag to pan, double tap to zoom in, tap to read the ground, press and hold to share a spot, and use the buttons under the map. On desktop: scroll to zoom, drag to pan, and keys `Space` pause, `+` / `-` sim speed, `L` / `P` report layers, `T` truth view, `0` fit the map, right-click to share a spot.

**Sharing a spot.** The pop-up gives the exact latitude and longitude (each map's UTM grid converted to WGS84), with Copy, Share (where the device has a share sheet) and a QR code that opens the spot in Google Maps.

## Deploying

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds and publishes to GitHub Pages. In the repo's **Settings → Pages**, set the source to **GitHub Actions**. On a free GitHub plan, Pages requires the repo to be public.

Built with AI-assisted development (Claude Code).
