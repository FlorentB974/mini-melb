# Mini Melb

A local, interactive map of Melbourne and its suburbs. The interface uses an original GTA VI-inspired palette and Melbourne geography.

Use Node.js 24 LTS or newer.

```sh
npm ci
npm start
```

Open [the local map](http://127.0.0.1:4173). `npm start` builds the frontend and supervises both local processes. The web entry point binds to `127.0.0.1` by default. Set `ATLAS_PORT` to choose another port.

## Separate applications

Run these commands from the repository root after `npm ci`.

| Command | Output or process |
| --- | --- |
| `npm run build` | Builds the static map from `dist`, shared public data and locked browser dependencies. The artifact is `web-dist`. |
| `npm run start:web` | Serves `web-dist` and forwards same-origin API requests to the backend. |
| `npm run start:backend` | Starts the private live API and loads backend provider credentials from `.env` or the shell. |
| `npm test` | Runs the existing map tests and exercises the backend through the web entry point using provider fixtures. |

The standalone web server uses `ATLAS_HOST` and `ATLAS_PORT` for its listener, `ATLAS_WEB_ROOT` to select the built artifact, and `ATLAS_BACKEND_URL` for a private API origin. The defaults are `127.0.0.1:4173`, `web-dist`, and `http://127.0.0.1:4174`. The standalone backend uses `ATLAS_BACKEND_HOST` and `ATLAS_BACKEND_PORT`, with a default of `127.0.0.1:4174`. Both processes answer `GET /_health` on their own listeners. The web process forwards `/api/ready` and `/api/live/*` and returns HTTP 503 with retry guidance when the backend cannot be reached.

Build the web release before starting its server. The web release needs `web.mjs`, `http-server.mjs`, and `web-dist`. The backend release needs `backend.mjs`, `http-server.mjs`, `live`, `shared`, and its Node dependencies. The backend can start before a web release is built. Public map data remains under `/attachments/` and is fetched on demand. When rebuilding a served `web-dist`, the build publishes the new HTML after its assets are available. It retains earlier fingerprinted assets for open tabs.

## Publish the frontend

GitHub Actions publishes the static assets on the `gh-pages` branch. Set the `ATLAS_PUBLIC_API_ORIGIN` repository variable to the live API's HTTPS origin. The workflow applies it to the frontend before deploying. Provider keys belong in the backend environment.

Build the static files from a clean source checkout.

```sh
npm ci
npm run build
```

Publish the contents of `web-dist/` to `gh-pages`. The publishing branch also needs `.github/workflows/pages.yml` and `scripts/configure-public-api.mjs` from the source checkout.

## Run the live backend

Set the provider keys and `ATLAS_PUBLIC_ORIGIN` in the backend's `.env`. Use the frontend's HTTPS origin, including the scheme and hostname. Retain the Compose data volume across releases.

```sh
docker compose up -d --build
```

Serve the public API routes through an HTTPS reverse proxy. The standard Compose setup publishes the backend on loopback port 4174. Keep health and diagnostic routes private. The browser origin check limits access from other sites, and proxy rate limits can limit scripted requests.

## Transport readiness and storage

The map and independent layers open while transport data prepares. The bus, tram, metro and V/Line switches show timetable status and stay disabled while the backend prepares a current index. If the timetable becomes unavailable, those layers pause and resume automatically with the same switch settings. Transport stop locations remain available, and departures return when the timetable is ready. Vehicle and optional feed availability is reported separately.

Set `ATLAS_DATA_DIR` to a persistent local volume for the backend, or use the default `.data` at the repository root. The first timetable import downloads the Victorian GTFS archive and builds a SQLite index in a child process. The archived data is several hundred megabytes. Large archives can download in parallel when the publisher supports byte ranges and supplies a strong version validator. Rings beside the switches show download progress and text describes the indexing and retry states. The volume needs space for the active and previous indexes, a candidate index, and the temporary archives. Retain the volume across backend releases so a restart can reopen the validated timetable and recent vehicle history.

The backend checks the timetable publisher about every 12 hours in normal operation. When the publisher reports the same archive version, the existing index stays active. A failed import leaves the previous validated data available to direct trip and stop API callers. The map pauses the timetable-dependent controls if a newer release is pending or the last version check has expired. Use `GET /api/ready` for timetable progress and overall transport readiness and the private `GET /_health` for process liveness. `GET /api/live/diagnostics` reports feed freshness and request outcomes, timetable versions and import progress, and aggregate API response times.

To restore the retained timetable generation, stop the backend and run `npm run timetable:rollback` from the repository root with the backend’s `ATLAS_DATA_DIR`. The command verifies the retained SQLite file and atomically swaps the active and previous generations. Restart the backend to serve trip and departure lookups from the restored generation. The timetable controls still require a fresh check and the latest known release. If the publisher still offers a newer version, the backend will try to prepare it again.

## 3D and the City catalog

Use **3D** to show extruded buildings and terrain across Greater Melbourne. The detailed suburban buildings appear from zoom 14, with OpenStreetMap outlines at zoom 13. The local November 2026 Overture snapshot combines OpenStreetMap and Microsoft footprints and heights. Matched 3D-GloBFP height estimates fill gaps, and terrain comes from Mapzen. Select a building to see its height, source and any capture or completion date. [Overture Buildings](https://docs.overturemaps.org/guides/buildings/) · [3D-GloBFP](https://doi.org/10.6084/m9.figshare.28906499) · [Mapzen terrain](https://registry.opendata.aws/terrain-tiles/)

Central Melbourne uses surveyed tiers captured between 2018 and May 2023. The same view shows newer Overture footprints where the survey has gaps and City development models for 69 buildings or projects recorded as completed from 2024 through 2026. Development-model heights are indicative. [City building footprints](https://data.melbourne.vic.gov.au/explore/dataset/2023-building-footprints/) · [Development Activity Monitor](https://data.melbourne.vic.gov.au/explore/dataset/development-activity-monitor/) · [Source audit and snapshot preparation](docs/data-audit/metro-3d-buildings.md)

In 3D, right-drag the map to tilt and rotate. On touch screens, drag two fingers together vertically to tilt or twist them to rotate. The view remembers its angles when you toggle 3D. **Reset map view** restores the starting angle and orientation.

Use **Layers** and **All datasets** to search the City catalog. Open a dataset to view its map layers, source files, or searchable City records. The City API supports browsing the first 10,000 matching records. Use the source’s full export for larger results. The map shows the City’s 2018 tiled aerial imagery and local CBD samples of aerial imagery and surface elevation. [City aerial imagery service](https://tiles.arcgis.com/tiles/KGdHCCUjGBpOPPac/arcgis/rest/services/Imagery_2018/MapServer) · [City surface model](https://data.melbourne.vic.gov.au/explore/dataset/digital-surface-model/)

The **Building permits** layer resolves exact normalised addresses against City property points for the latest 3,000 permits dated through the current Melbourne day. Its details show the match rate and list ambiguous or unmatched addresses as counts. Each plotted permit links to its City source record. [Building permits](https://data.melbourne.vic.gov.au/explore/dataset/building-permits/) · [Property boundaries](https://data.melbourne.vic.gov.au/explore/dataset/property-boundaries/)

## Live overlays

The map starts with nine layers enabled. They are **Live trams**, **Live metro trains**, **Live buses**, **Live V/Line trains**, **Freeway congestion**, **Unplanned road incidents**, **Planned roadworks**, **Live aircraft**, and **Traffic cameras**. Heat maps, environmental overlays and other layers start off.

Open **Live** and use the switch beside an environmental metric to show its readings. The readings can appear alongside one heat map in 2D or 3D. Each overlay has its own colour scale and can be turned off independently. Hover over, focus or tap a feed’s status dot for the City’s reporting cadence and latest observation in Melbourne time. Active feeds refresh every two minutes while the page is visible.

The views cover pedestrian activity, reporting occupied parking bays, hourly transport, air temperature, humidity, air particles, noise, wind speeds, pressure, soil temperature, and soil moisture from 10 to 80 cm. Environmental overlays show readings and units in badges. Amber labels mark stale readings or readings with unavailable observation times. Colours reflect relative values and the proximity of reporting locations. Select a badge to see its observation time and source. [City microclimate sensors](https://data.melbourne.vic.gov.au/explore/dataset/microclimate-sensors-data/) · [City soil readings](https://data.melbourne.vic.gov.au/explore/dataset/soil-sensor-readings-historical-data/)

Property boundaries and open-space contributions are available under **Layers → Planning & property**.

The browser reads current layers from the City of Melbourne Explore API. The local catalog and municipal boundary provide fallbacks. OpenFreeMap provides the attributed OpenStreetMap basemap. The basemap and live feeds require an internet connection.

## Live metro layers

In **Live**, enable trams, metro trains, buses and V/Line independently. Trams and metro trains switch to original 3D models from zoom level 16, and buses switch from zoom level 17. Buses and trams keep their icons until the map has a matched route or enough movement to estimate their heading. Metro trains can also use a reported bearing. The backend shares recent position reports across tabs, so a new tab can estimate motion once it has two usable fixes. Motion follows a matched route when available and stays close to the latest report when it uses an estimated direction. The detail panel labels estimated speeds. Reduced motion displays each observation without animation.

Select an icon or model to see the next stops and the full timetable when the trip matches. Tram and metro train times are marked as live estimates when supplied by GTFS Realtime and as scheduled when they come from GTFS Schedule. Use **Fit route on map** to see the route in context. In **Layers → Movement**, enable **Metro train, tram and bus stops** and select a stop to see predicted, cancelled and scheduled departures. For train stops, use the **Metro** or **V/Line** tab. Departures are available for stops with a verified timetable match. Trip and stop lookups use the prepared timetable index.

Use **Freeway congestion** for segment delay and speed, and the separate switches for unplanned incidents and planned roadworks. Freeway conditions carry a publishing time. Road disruption details include affected direction, lanes and validity times where reported. **Live aircraft** opens a wider 3D view. A line from each aircraft to the map shows its reported altitude. With motion enabled, the marker estimates travel from reported ground speed and track between three-minute snapshots. The estimate stops after 190 seconds without a newer observation. Aircraft heights use the source’s geometric or barometric altitude. Barometric altitude depends on atmospheric pressure. **EPA air-quality stations** shows the latest reported hourly measurement for each available parameter.

For a fresh checkout, copy `.env.example` to `.env` at the repository root. Fill in the provider keys below and restart the backend. The backend reads `.env` at startup. Variables already set in the shell take precedence. Git ignores `.env`.

| Variable | Use |
| --- | --- |
| `TRANSPORT_VICTORIA_KEY` | Provides realtime public transport, freeway conditions and road disruptions. Get a key from the Transport Victoria Open Data Portal. [Transport Victoria access](https://opendata.transport.vic.gov.au/news-and-updates/consolidating-access-to-transport-apis) |
| `EPA_VICTORIA_KEY` | EPA Environment Monitoring API subscription key. [EPA developer portal](https://portal.api.epa.vic.gov.au/) |
| `ADSB_LOL_KEY` | Optional adsb.lol key. The layer is paced to one request per three minutes for the anonymous allowance. [adsb.lol API and limits](https://www.adsb.lol/docs/open-data/api) |

The local server keeps keys private and shares refreshes across tabs. Tram reports refresh at the source every minute, freeway conditions every 30 seconds, unplanned incidents every minute and planned roadworks every 30 minutes. EPA publishes hourly measurements. Each layer shows its own status, coverage and attribution. The map displays observation times in Melbourne time and distinguishes delayed data, a lack of reports in view and a source outage. [GTFS Realtime](https://opendata.transport.vic.gov.au/dataset/gtfs-realtime) · [GTFS Schedule](https://opendata.transport.vic.gov.au/dataset/gtfs-schedule) · [Freeway travel time](https://opendata.transport.vic.gov.au/dataset/freeway-travel-time) · [Unplanned incidents](https://opendata.transport.vic.gov.au/dataset/unplanned-disruptions-road) · [Planned roadworks](https://opendata.transport.vic.gov.au/dataset/planned-disruptions-road) · [EPA monitoring](https://discover.data.vic.gov.au/dataset/environment-monitoring-api)

## Weather and waterways

In **Live**, enable airport weather, a local forecast, Port Phillip Bay waves and the river gauge layers independently. Airport details show the observation time at Melbourne Airport or Avalon. The forecast starts at the map centre. To choose another location, move the map and select **Forecast at map centre** in the forecast details. Forecast times indicate when a prediction is valid. The forecast uses Open-Meteo’s free tier for non-commercial use. [Airport observations](https://aviationweather.gov/data/api/) · [Forecast API](https://open-meteo.com/en/docs) · [Open-Meteo terms](https://open-meteo.com/en/terms)

Wave buoys show provisional significant wave height, peak period and the direction waves come from. Gauge details show available rainfall, river height and flow, each with its own observation time. The Maribyrnong and Werribee layer uses selected WMIS stations. Warrandyte readings come from Water Data Online and can arrive several days after measurement. **Melbourne rain radar** and **Bay and Yarra swimming conditions** open the official sites from **Live**. [Wave observations](https://registry.opendata.aws/aodn_wave_buoy_realtime_nonqc/) · [WMIS](https://data.water.vic.gov.au/surface-water) · [Water Data Online](https://www.bom.gov.au/waterdata/) · [Source decisions](docs/data-audit/live-source-decisions.md)

## City data and attachments

Layers are discoverable by name, topic and keywords. The map supports City sources with a geographic API schema, selected verified joins and georeferenced attachments prepared locally. Sources with unverified geometry, unsupported raw formats or missing reuse information can be accessed through the City catalog. Large layers are limited to the map viewport and show a prompt to zoom in when the response is capped. A layer’s details link to its source and show its dates and licence where published.

The prepared garden polygons, surface model tile coverage, 2012 thermal images and rooftop imagery are copies derived from the City’s licensed public attachments. `scripts/prepare-attachments.py` regenerates them with Python, pyshp, pyproj, rasterio and Pillow. The rooftop overlays use a relative display colour scale. The full input formats and supporting documentation are linked from each City dataset. The `prepare-buildings.mjs` and `prepare-raster-pilots.py` scripts document how the newer assets were prepared.

## Suburb data

Open **Layers**, search for **Suburb boundaries**, and select the layer name to use **Find a suburb**. Enter **Point Cook** and select **Go**. Search for **Point Cook** in Layers to find the suburb boundaries, metro parks and reserves, metro schools, train, tram and bus stops, and Wyndham playgrounds. The same metro layers cover inner and outer suburbs across the map extent, with council playground data for Wyndham.

The suburb boundaries, parks, schools, transport stops and playgrounds use bundled snapshots prepared on 29 November 2026. Run `python3 scripts/prepare-metro.py` from the repository root to fetch the publisher downloads and regenerate those layers. Parks and transport stops load the area in view. [Vicmap localities](https://discover.data.vic.gov.au/dataset/vicmap-admin-locality-polygon-aligned-to-topographic-features) · [Vicmap reserves](https://discover.data.vic.gov.au/dataset/vicmap-features-of-interest-rest-api) · [School locations 2026](https://discover.data.vic.gov.au/dataset/school-locations-2026) · [Transport Victoria stops](https://opendata.transport.vic.gov.au/dataset/public-transport-lines-and-stops) · [Wyndham playgrounds](https://data.gov.au/data/dataset/94aacccb-f3f0-42fa-be76-874b6b6908ca)

## Traffic cameras

Camera pins appear by default in 2D and 3D. Select a pin to open its camera popover. Select the **Traffic cameras** layer name in **Live** or **Layers → Movement** to fit all camera locations, or use its switch to show or hide the pins. When pins overlap, choose a feed from **Nearby cameras** in the popover.

West Gate Bridge and City Road at Southbank Boulevard show live video. The Windy road cameras open on their latest available snapshot and offer a 24-hour timelapse. The popover links to each publisher. [Camera inventory and source checks](docs/data-audit/live-traffic-cameras.md)
