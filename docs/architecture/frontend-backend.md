# Frontend and backend architecture for Mini Melb

## Problem Statement

Visitors should see a current Melbourne map when it opens. On a cold start, live positions can arrive before the server finishes downloading and parsing the large Victorian GTFS archive. The live snapshots sampled during this investigation omitted speed for buses and trams, and trams also omitted bearing. Fresh GPS history and prepared route geometry both affect how vehicles appear. Visitors need a clear loading screen while the backend catches up.

The current Node server serves both the frontend files and the live API. It starts preparing timetables after serving the map and keeps the prepared data in memory. The frontend and backend need clear build and runtime boundaries so they can be tested, updated and operated independently. The application still needs a single browser origin and a straightforward local startup.

## Solution

Build a static frontend and an independently runnable Node backend in the same repository. Serve the frontend and reverse-proxy its API calls through one web entry point. Keep the existing MapLibre map, layers, attribution and selection flows. Run provider polling and timetable preparation independently of page requests.

The backend holds recent GPS fixes, opens a prepared timetable index at startup and reports when both are current. The frontend opens the map independently of transport readiness. While the timetable prepares, the vehicle switches and departure controls are disabled and report progress in place. Once the timetable is current, the map can display compact transport snapshots for the area in view, with bounded animation and credible headings. Optional source outages affect their own layers.

## User Stories

1. As a visitor, I want to open the map while transport data prepares, so that I can explore other layers straight away.
2. As a visitor, I want live buses, trams, metro trains and V/Line to remain separate layers, so that I can see the services I care about.
3. As a visitor, I want clickable icons for vehicles whose route or heading is unavailable, so that I can still inspect their reported positions once the map opens.
4. As a visitor, I want a new tab to benefit from recent GPS fixes collected by the backend, so that it can estimate motion on its first render.
5. As a visitor, I want vehicles with an uncertain heading to stay as icons, so that 3D buses and trams appear only when they can face a credible direction.
6. As a visitor, I want a vehicle to follow its matched trip geometry, so that its heading makes sense on curves and on routes that run in opposite directions.
7. As a visitor, I want credible motion between source updates, so that I can follow moving vehicles without sudden jumps.
8. As a visitor, I want a stopped vehicle to hold its position, so that I can distinguish a stop from predicted movement.
9. As a visitor, I want estimates to stop when the evidence runs out, so that I can judge how current the position is.
10. As a visitor, I want reduced motion to show the reported position, so that I can use the map without animated travel.
11. As a visitor, I want the transport layer to follow my viewport, so that zooming and panning remain responsive.
12. As a visitor, I want to distinguish loading, fresh reports, stale readings and a source outage, so that I can interpret empty or static parts of the map.
13. As a visitor, I want the observation time and source attribution on a reading, so that I can judge its age and origin.
14. As a visitor, I want to select an icon or 3D vehicle to inspect its route and stops, so that I can understand where it is going.
15. As a visitor, I want stop departures to distinguish scheduled times, predictions and cancellations, so that I can plan my trip.
16. As a visitor, I want the map to stay open during routine timetable checks when its data is current, so that normal refreshes leave my session uninterrupted.
17. As a visitor, I want City of Melbourne datasets, existing metro layers, traffic cameras and buildings to keep working, so that the transport changes preserve the map I use.
18. As a visitor, I want an outage in an optional source to affect its own layer, so that I can keep using the current map.
19. As a maintainer, I want a single local startup command and browser URL, so that I can exercise both applications together.
20. As a maintainer, I want to build and test each application independently, so that changes to one side have clear effects on the other.
21. As an operator, I want one backend to share provider refreshes across visitors, so that more tabs do not multiply upstream requests.
22. As an operator, I want provider credentials to live in the backend, so that the frontend can be built and served independently of secrets.
23. As an operator, I want timetable preparation to run outside the API process, so that the API stays responsive during an import.
24. As an operator, I want a restart to reuse a valid timetable index and recent position samples, so that ordinary releases have shorter cold starts.
25. As an operator, I want health checks and per-feed diagnostics, so that I can tell a failing process from a provider outage or stale data.
26. As an operator, I want to roll back an application release or timetable generation, so that a failed update can be recovered without rebuilding the archive.
27. As a visitor, I want a progress ring next to each unavailable transport switch, so that I can tell how far the timetable download has got.
28. As a visitor, I want timetable preparation and feed availability labelled separately, so that I know why a transport layer is unavailable.
29. As a returning visitor, I want transport layers and selections to resume automatically when the timetable is current again, so that I can keep my map view.
30. As a visitor using reduced motion or a screen reader, I want the preparation status in text, so that I can tell when the transport controls are ready.

## Implementation Decisions

### Application boundaries

- Keep the existing browser modules and MapLibre rendering. Give the frontend its own deterministic build for HTML, styles, JavaScript, workers, fonts and public map attachments. Serve fingerprinted assets with long cache lifetimes and revalidate the HTML that points to them. Keep heavy map attachments on their existing on-demand paths.
- Run the frontend web server and Node API as separate deployable processes. The frontend web server serves the built assets and forwards API requests to the backend over the private network. The browser uses relative URLs. Development uses the same routing behind one loopback address and a single startup command.
- Keep City of Melbourne public data queries, public tiles and existing camera embeds on their current paths during this migration. The backend owns the live Metro layer sources, departures, trip details, credentials and provider-specific logic. Use a small shared, runtime-neutral module only for bounds, identifiers and response definitions that both applications need. The backend can start without a frontend build and neither application imports the other's artifact.
- Begin with one backend instance and one attached local data volume. Run the timetable importer as a supervised child process of the same backend release. Both applications build from versioned dependencies and deploy independently while preserving the existing API contract.

### Backend freshness and transport controls

- Keep the required transport feeds warm while the backend is running. Define transport readiness using fresh, validated vehicle snapshots for bus, tram, metro train and V/Line and an active timetable index for the latest known schedule release. Optional environmental and traffic sources have independent freshness. Use provider-specific freshness windows, a valid empty snapshot outside service hours, and distinct per-vehicle observation ages. A fresh feed can legitimately contain an older vehicle report or a vehicle with a single usable fix.
- Record when the timetable release was last checked. A valid current index remains ready during routine checks. When a newer release is detected or the version check exceeds its allowed age, readiness waits for a verified current index. Retain the last valid generation on disk throughout that process.
- Expose a same-origin `GET /api/ready` check with a small, uncached response. Use HTTP 200 when ready and 503 with a readable reason and retry guidance when waiting for data. The check reads existing backend state. Report a missing required provider configuration as waiting for configuration and keep polling for recovery. Exercise local development with a configured provider or fixtures.
- Mount the map immediately. Show timetable download progress beside the disabled transport switches, with text for preparation, indexing and retry states. Announce changes when the live panel is open and keep the indicator static for reduced motion.
- Recheck timetable readiness while the app is open and when the tab becomes visible. If readiness expires, suspend the vehicle layers and timetable lookups while leaving the map and independent layers usable. Preserve the viewport, enabled layers and selection, then refresh the suspended data automatically. Back off readiness retries during longer outages and honour the server's retry guidance.

### Live observations and rendering

- Poll vehicle-position feeds in the backend at the configured provider cadences, starting when the backend starts and the provider is configured. Keep one in-flight request per feed. Apply timeouts, provider retry hints and bounded backoff. API calls read the latest available snapshot and never wait for a provider to reply. Keep the existing shared caching and retry behavior for the other Metro layer sources.
- Deduplicate each vehicle trip instance, use observation time to order fixes, and keep the latest two distinct usable observations. Retain position history at the backend regardless of which area any browser is viewing. Load a bounded, short-lived checkpoint from the local volume on restart and revalidate age, ordering and trip identity before using it. Drop history outside the motion window and when a vehicle changes trip.
- Preserve the existing response envelope, feature IDs, observation and publication times, source metadata and freshness semantics. For animated transport, use the existing bounding-box query with padding for projection and panning. Keep the old result visible during a pan until the new response arrives, and preserve selected trip details if a position leaves the viewport. Keep departures and trip lookups explicit and independent of the viewport.
- Prefer a matched, direction-checked route tangent for orientation. For buses and trams without a matched route, require sufficient credible displacement before showing a 3D model. Preserve the current metro train bearing fallback. Infer speed only from suitable fixes when the provider omits it. Keep existing motion bounds, respect reported stops and reduced motion, and never reset the projection window on repeated observations.
- After readiness opens the map, a single fix can be shown as a marker. As fresh history or verified geometry becomes available, update the existing feature by identity so an open selection survives the transition. Keep stale vehicle positions visibly stale within a fresh feed and distinguish an outage from a valid snapshot with no reports in view.

### Timetable preparation and operation

- Download and parse GTFS in the background. Stream bounded inputs to the importer and load a versioned SQLite timetable index on the backend volume. Index the relevant trip, direction, shape, stop sequence and service calendar data for vehicle matching, trip details and departures. Preserve the current verified stop matching and Melbourne service-day behavior.
- Import a candidate generation separately from the active index. Validate its feed version, schema and required joins before activation. Publish it atomically and retain one previous valid generation for rollback. On restart, open the last approved generation before starting a refresh. A cancelled, malformed or failed import keeps the current generation in service. Keep one importer active and cap temporary disk usage. [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html)
- Give each process a liveness check that stays healthy while it can answer HTTP, including when map readiness is pending. Keep the web entry point and readiness responses reachable during provider outages. Track provider request outcomes, snapshot and observation ages, active timetable generation, import progress and API response latency. Keep these diagnostics free of credential values and per-vehicle identifiers.
- Split the builds and enable same-origin routing first, with the current endpoints passing their existing tests. Move transport polling and timetable lookups behind the snapshot and prepared index after the boundary works. Enable the freshness gate and padded viewport requests, and validate cold starts through the frontend entry point before retiring the old combined server.

## Testing Decisions

- Use black-box HTTP integration tests through the public web entry point as the main seam. Reuse the existing fixture-driven live API, timetable, departures, trip and source-failure tests. Control provider responses and time so the tests assert visible behavior, including freshness transitions and observation ordering.
- Exercise clean installs, warm restarts, unavailable providers, rejected timetable generations, an interrupted refresh and expired history. Verify that readiness stays pending until required feeds and the current index are ready, that optional outages and valid empty snapshots allow entry, and that a failed import preserves the previous generation. Verify that concurrent tabs share provider requests and that viewport filtering retains enough history for a newly visible vehicle.
- Replay cold starts in a browser at close zoom using deterministic transport data. Check that the map is usable before the first readiness response, and that transport controls show preparation progress during a blocked import and after the timetable becomes stale. Verify automatic recovery, preservation of the map view and equivalent status feedback with reduced motion. After the transport controls are enabled, check that contradictory data avoids an incorrect heading and that a selected icon becomes the same selected vehicle when a model becomes eligible.
- Keep focused motion and timetable tests for edge cases such as midnight service days, opposing shapes, stationary jitter, duplicate or out-of-order GPS fixes and separate trips sharing a vehicle identifier.
- Verify that the frontend artifact contains no configured credentials and that the backend can start with no frontend artifact. Run the existing City, metro, camera, buildings and regional layers smoke checks against the new routing.
- Record first map paint, time from timetable readiness to first vehicle marker, first usable motion after a second observation, and API p95 under a representative replay of about 1,800 bus reports. Run the API replay with and without a timetable import in progress. Treat zero blocking timetable work on the HTTP request path and at most one upstream position refresh per feed interval as acceptance conditions. Record timings against the current server before setting machine-specific latency budgets.

## Out of Scope

- GitHub Pages hosting, choosing a production hosting provider, or deploying the migration publicly.
- A map redesign, rewriting the frontend in a new framework, or changing existing datasets and source licences.
- A distributed queue, database cluster, multiple backend replicas, permanent vehicle history or WebSocket delivery. Revisit these if measured traffic or requirements change.
- Moving public City queries, map tiles or camera media through the backend during the initial split.

## Further Notes

- The previous startup fix established the fallback icon and shared timetable warm-up behavior. The new architecture carries forward the fallback and removes the dependency on a map request to start backend work.
- Provider refresh cadence puts a practical lower bound on how soon a cold backend can get a second observation. Transport Victoria publishes the tram vehicle feed every minute. [Transport Victoria GTFS Realtime](https://opendata.transport.vic.gov.au/dataset/gtfs-realtime)
