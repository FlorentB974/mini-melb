import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { metroBounds } from '../shared/metro-coordinates.mjs';
import { metroLiveLayers } from '../shared/metro-live-layers.mjs';
import { createSources } from './source.mjs';
import { createTransit } from './transit.mjs';
import { maxMotionFixAge } from './position-history.mjs';
import { createPreparedTimetables } from './timetable-store.mjs';
import { createRoads } from './roads.mjs';
import { loadAircraft } from './aircraft.mjs';
import { loadAirQuality } from './air-quality.mjs';
import { loadAirportWeather, loadWeatherForecast } from './weather.mjs';
import { loadBayWaves } from './bay-waves.mjs';
import { loadWesternGauges, loadYarraGauges } from './river-gauges.mjs';

const extent = metroBounds.flat();
const layers = new Map(metroLiveLayers.map(layer => [layer.id, layer]));
const defaultDataRoot = fileURLToPath(new URL('../.data/', import.meta.url));

function viewport(query) {
  const raw = query.get('bbox');
  if (raw === null) return extent;
  const cells = raw.split(',');
  const [west, south, east, north] = cells.map(Number);
  if (cells.length !== 4 || cells.some(cell => !cell.trim() || !Number.isFinite(Number(cell))) ||
      west >= east || south >= north || west < -180 || east > 180 || south < -90 || north > 90) return null;
  return [Math.max(west, extent[0]), Math.max(south, extent[1]), Math.min(east, extent[2]), Math.min(north, extent[3])];
}

function forecastLocation(query) {
  const raw = [query.get('lon'), query.get('lat')];
  if (raw.some(value => !value?.trim())) return null;
  const [longitude, latitude] = raw.map(Number);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) ||
      longitude < extent[0] || longitude > extent[2] || latitude < extent[1] || latitude > extent[3]) return null;
  return [longitude.toFixed(3), latitude.toFixed(3)].map(Number);
}

function overlaps(geometry, bounds) {
  if (geometry.type === 'Point') {
    const [longitude, latitude] = geometry.coordinates;
    return longitude >= bounds[0] && longitude <= bounds[2] && latitude >= bounds[1] && latitude <= bounds[3];
  }
  if (bounds[0] > bounds[2] || bounds[1] > bounds[3]) return false;
  if (geometry.type === 'GeometryCollection') return geometry.geometries.some(part => overlaps(part, bounds));
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  function measure(coords) {
    if (typeof coords[0] === 'number') {
      box[0] = Math.min(box[0], coords[0]);
      box[1] = Math.min(box[1], coords[1]);
      box[2] = Math.max(box[2], coords[0]);
      box[3] = Math.max(box[3], coords[1]);
    } else for (const part of coords) measure(part);
  }
  measure(geometry.coordinates);
  return box[0] <= bounds[2] && box[1] <= bounds[3] && box[2] >= bounds[0] && box[3] >= bounds[1];
}

function observationStatus(observed, staleMinutes, now, failed) {
  const time = Date.parse(observed ?? '');
  if (failed) return 'stale';
  if (!Number.isFinite(time) || time > now) return 'unknown';
  return now - time > staleMinutes * 60_000 ? 'stale' : 'current';
}

function waiting(reason, retryAfterSeconds, progress) {
  return { code: 503, headers: { 'Retry-After': String(retryAfterSeconds) },
    body: { status: 'waiting', reason, retryAfterSeconds, ...(progress ? { progress } : {}) } };
}

export function createMetroLive({ env = process.env, fetchImpl = fetch, now = Date.now, timetable, positionFeeds } = {}) {
  const sources = createSources(fetchImpl, now);
  const transportKey = env.TRANSPORT_VICTORIA_KEY?.trim();
  const timetables = createPreparedTimetables({ directory: env.ATLAS_DATA_DIR ? join(env.ATLAS_DATA_DIR, 'timetable') : undefined,
    ...timetable, onGenerationChange: () => transit.refreshRoutes() }, now);
  const transit = createTransit(sources, transportKey, now, timetables,
    { positionFeeds, checkpointDirectory: env.ATLAS_DATA_DIR || defaultDataRoot });
  const roads = createRoads(sources, transportKey);
  const loadRoad = { 'freeway-congestion': roads.freeway, 'unplanned-incidents': roads.unplanned, 'planned-roadworks': roads.planned };
  const loadSource = {
    aircraft: interval => loadAircraft(sources, env.ADSB_LOL_KEY, interval),
    'epa-air-quality': interval => loadAirQuality(sources, env.EPA_VICTORIA_KEY, interval, now),
    'airport-weather': interval => loadAirportWeather(sources, interval, now),
    'weather-forecast': (interval, location) => loadWeatherForecast(sources, interval, ...location),
    'bay-waves': interval => loadBayWaves(sources, interval, now),
    'western-river-gauges': interval => loadWesternGauges(sources, interval, now),
    'yarra-river-gauge': interval => loadYarraGauges(sources, interval, now),
  };

  async function handle(id, query) {
    if (id === 'diagnostics') {
      return { code: 200, body: { feeds: transit.diagnostics(), timetable: timetables.status() } };
    }
    if (id === 'trip') {
      const mode = metroLiveLayers.find(layer => layer.mode && layer.mode === query.get('mode'));
      const trip = query.get('trip');
      const route = query.get('route');
      const direction = query.get('direction');
      const date = query.get('date');
      const start = query.get('start');
      const validId = /^[^\p{Cc}]{1,200}$/u;
      if (!mode || !validId.test(trip ?? '') || (route !== null && !validId.test(route)) ||
          (direction !== null && !['0', '1'].includes(direction)) || (date !== null && !/^\d{8}$/.test(date)) ||
          (start !== null && !/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(start))) {
        return { code: 400, body: { status: 'invalid-trip' } };
      }
      const result = await transit.trip(mode, { id: trip, route, direction, date, start });
      return { code: 200, body: result };
    }
    if (id === 'departures') {
      const stop = query.get('stop');
      const mode = metroLiveLayers.find(layer => layer.mode === query.get('mode'));
      if (!mode?.mode || !/^[a-z\d:-]{1,72}$/i.test(stop ?? '')) return { code: 400, body: { status: 'invalid-stop' } };
      const source = { attribution: mode.attribution, url: mode.sourceUrl, license: mode.license,
        licenseUrl: mode.licenseUrl, coverage: mode.scope, cadence: mode.cadence,
        scheduleUrl: 'https://opendata.transport.vic.gov.au/dataset/gtfs-schedule' };
      const result = await transit.departures(mode, stop).catch(() => ({ status: 'unavailable', reason: 'schedule-unavailable', departures: [], alerts: [] }));
      return { code: 200, body: { ...result, source } };
    }
    const layer = layers.get(id);
    if (!layer) return { code: 404, body: { status: 'unknown-layer' } };
    const bounds = viewport(query);
    if (!bounds) return { code: 400, body: { status: 'invalid-viewport' } };
    const location = layer.forecast ? forecastLocation(query) : null;
    if (layer.forecast && !location) return { code: 400, body: { status: 'invalid-location' } };
    const source = { attribution: layer.attribution, url: layer.sourceUrl, license: layer.license,
      licenseUrl: layer.licenseUrl, coverage: layer.scope, cadence: layer.cadence, refreshSeconds: layer.interval / 1_000 };
    const result = loadSource[id] ? await loadSource[id](layer.interval, location)
      : !transportKey ? { error: 'unconfigured' }
      : layer.mode ? await transit.vehicles(layer) : await loadRoad[id](layer.interval);
    const time = now();
    const features = (result.data?.features ?? []).filter(feature =>
      !(Date.parse(feature.properties.endsAt ?? '') <= time) && overlaps(feature.geometry, bounds)).flatMap(feature => {
      let properties = feature.properties;
      if (properties.atlasPreviousFix && time - properties.atlasPreviousFix.observed > maxMotionFixAge) {
        const { atlasPreviousFix, ...valid } = properties;
        properties = valid;
      }
      if (layer.forecast) {
        const forecast = properties.forecast.filter(entry => Date.parse(entry.validAt) >= time).slice(0, 6);
        if (!forecast.length) return [];
        const stale = Boolean(result.error) || time - Date.parse(result.fetchedAt) > layer.staleMinutes * 60_000;
        return [{ ...feature, properties: { ...properties, forecast, atlasStatus: stale ? 'stale' : 'current', atlasStale: stale } }];
      }
      const published = id === 'freeway-congestion' ? Date.parse(properties.atlasPublished ?? '') : NaN;
      const delay = time - published;
      const publishingDelayed = delay > layer.staleMinutes * 60_000;
      let status = observationStatus(properties.atlasObserved, layer.staleMinutes, time, result.error || publishingDelayed);
      if (status === 'unknown' && delay >= 0) status = 'published';
      const readings = properties.readings?.map(reading => ({ ...reading,
        status: observationStatus(reading.observedAt, layer.staleMinutes, time, result.error || reading.status === 'stale') }));
      if (readings?.some(reading => reading.status === 'current')) status = 'current';
      else if (readings?.some(reading => reading.status === 'stale')) status = 'stale';
      return [{ ...feature, properties: { ...properties, ...(readings ? { readings } : {}),
        atlasStatus: status, atlasStale: status === 'stale' } }];
    });
    let observed = null;
    for (const { properties: { atlasObserved } } of features) {
      if (atlasObserved > (observed ?? '') && Date.parse(atlasObserved) <= time) observed = atlasObserved;
    }
    const status = result.error ? 'unavailable' : !features.length ? 'empty'
      : features.some(feature => feature.properties.atlasStatus === 'current') ? 'current'
        : features.some(feature => feature.properties.atlasStatus === 'published') ? 'published'
          : features.some(feature => feature.properties.atlasStatus === 'stale') ? 'stale' : 'unknown';
    return { code: 200, body: { status, reason: result.error ?? null, source, latest: observed,
      fetchedAt: result.fetchedAt ?? null, publishedAt: result.data?.publishedAt ?? null,
      collection: { type: 'FeatureCollection', features } } };
  }

  function start() {
    timetables.start();
    void transit.start().catch(() => {});
  }

  async function stop() {
    await Promise.all([transit.stop(), timetables.stop()]);
  }

  function readiness() {
    if (!transportKey) return waiting('configuration', 15);
    const time = now();
    const timetable = timetables.status();
    const timetableExpiry = Date.parse(timetable.validUntil ?? '');
    if (!timetable.ready || !(timetableExpiry > time)) {
      const progress = timetable.importState === 'failed' ? { phase: 'retrying' }
        : timetable.download ? { phase: 'downloading', ...timetable.download }
          : timetable.importingFeed ? { phase: 'indexing' } : null;
      return waiting('timetable', 2, progress);
    }
    const positionExpiry = transit.validity(time);
    if (!(positionExpiry > time)) return waiting('transport', 2);
    return { code: 200, body: { status: 'ready', validForMs: Math.min(timetableExpiry, positionExpiry) - time } };
  }

  return { handle, readiness, start, stop };
}
