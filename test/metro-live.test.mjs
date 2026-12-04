import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { strToU8, zipSync } from 'fflate';
import gtfs from 'gtfs-realtime-bindings';
import { createBackendServer } from '../backend.mjs';
import { createWebServer } from '../web.mjs';
import { aircraftMotionSeconds, aircraftRefreshAt } from '../dist/metro-live.mjs';
import { railPose, updateRailMotion, vehicleBearing } from '../dist/rail-motion.mjs';
import { railPathNear } from '../live/route-match.mjs';

const now = Date.parse('2026-11-29T04:35:00Z');
const seconds = now / 1_000;
const dtp = 'https://api.opendata.transport.vic.gov.au';

function realtime(entities, timestamp = seconds) {
  return new Response(gtfs.transit_realtime.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0', timestamp }, entity: entities,
  }).finish());
}

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startServer(t, { env = {}, positionModes = [], fetchImpl, timetable, archive, groups = ['2'], ...options }) {
  const directory = await mkdtemp(join(tmpdir(), 'melb-http-fixture-'));
  const source = archive && await listen(t, createServer((request, response) => {
    const bytes = typeof archive === 'function' ? archive() : archive;
    const version = createHash('sha256').update(bytes).digest('hex');
    response.writeHead(200, { ETag: `"${version}"` }).end(request.method === 'HEAD' ? undefined : bytes);
  }));
  const clock = options.now ?? (() => now);
  const backendUrl = await listen(t, createBackendServer({
    now: clock, env: { ATLAS_DATA_DIR: directory, ...env },
    fetchImpl: async (url, request) => {
      const mode = /\/(metro|bus|tram|vline)\/vehicle-positions$/.exec(String(url))?.[1];
      if (mode && !positionModes.includes(mode)) return realtime([], clock() / 1_000);
      return fetchImpl ? fetchImpl(url, request) : new Response(null, { status: 503 });
    },
    timetable: { url: source || 'http://127.0.0.1:1', groups, ...timetable }, ...options,
  }));
  const address = await listen(t, createWebServer({ backendUrl, root: new URL('../dist/', import.meta.url) }));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return address;
}

async function serve(t, options) {
  const address = await startServer(t, options);
  const get = async path => {
    const response = await fetch(`${address}/api/live/${path}`);
    assert.equal(response.status, 200);
    return response.json();
  };
  if (options.archive) await eventually(() => get('diagnostics'), result => result.timetable.ready);
  return get;
}

test('the web entry reports missing transport configuration while both processes answer health checks', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-configuration-test-'));
  const backendUrl = await listen(t, createBackendServer({ env: {}, fetchImpl: async () => assert.fail('Unconfigured realtime'),
    timetable: { directory, url: 'http://127.0.0.1:1' } }));
  const address = await listen(t, createWebServer({ backendUrl, root: new URL('../dist/', import.meta.url) }));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const response = await fetch(`${address}/api/ready`);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json();
  assert.equal(body.status, 'waiting');
  assert.equal(body.reason, 'configuration');
  assert.ok(body.retryAfterSeconds > 0);
  assert.equal(response.headers.get('Retry-After'), String(body.retryAfterSeconds));
  for (const base of [address, backendUrl]) {
    assert.equal((await fetch(`${base}/_health`)).status, 200);
  }
});

test('the public API requires the configured browser Origin and keeps diagnostics private', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-public-api-'));
  const origin = 'https://example.github.io';
  const address = await listen(t, createBackendServer({
    env: { ATLAS_PUBLIC_ORIGIN: origin, ATLAS_DATA_DIR: directory },
    timetable: { url: 'http://127.0.0.1:1' },
  }));
  t.after(() => rm(directory, { recursive: true, force: true }));

  for (const [path, status] of [['/api/ready', 503], ['/api/live/trams', 200]]) {
    const allowed = await fetch(address + path, { headers: { Origin: origin } });
    assert.equal(allowed.status, status);
    assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(allowed.headers.get('Access-Control-Expose-Headers'), 'Retry-After');
    assert.equal(allowed.headers.get('Vary'), 'Origin');
    const body = await allowed.json();
    if (status === 503) assert.equal(allowed.headers.get('Retry-After'), String(body.retryAfterSeconds));

    for (const headers of [{}, { Origin: 'https://another.github.io' }]) {
      const blocked = await fetch(address + path, { headers });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), null);
      assert.equal(blocked.headers.get('Vary'), 'Origin');
      await blocked.text();
    }
  }

  for (const headers of [{}, { Origin: origin }]) {
    const diagnostics = await fetch(address + '/api/live/diagnostics', { headers });
    assert.equal(diagnostics.status, 404);
    await diagnostics.text();
  }
  const health = await fetch(address + '/_health');
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'OK');
});

test('the public API rejects a Pages URL that includes a project path', () => {
  assert.throws(() => createBackendServer({ env: { ATLAS_PUBLIC_ORIGIN: 'https://example.github.io/mini-melb/' } }),
    /ATLAS_PUBLIC_ORIGIN must be an HTTPS origin without a path/);
});

test('a tram layer plots reported metro positions with their own observation time', async t => {
  const get = await serve(t, {
    positionModes: ['tram'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture-transport-key' },
    fetchImpl: async (url, options) => {
      assert.equal(String(url), `${dtp}/opendata/public-transport/gtfs/realtime/v1/tram/vehicle-positions`);
      assert.equal(new Headers(options.headers).get('KeyID'), 'fixture-transport-key');
      assert.equal(new Headers(options.headers).get('Ocp-Apim-Subscription-Key'), 'fixture-transport-key');
      return realtime([
        { id: 'entity-1', vehicle: { vehicle: { id: 'tram-501', label: '501' }, trip: { routeId: '86' },
          position: { latitude: -37.81, longitude: 144.97 }, timestamp: seconds - 20 } },
        { id: 'entity-2', vehicle: { position: { latitude: -36.4, longitude: 146.2 }, timestamp: seconds } },
      ]);
    },
  });
  const result = await eventually(() => get('trams'), result => result.status === 'current');
  assert.equal(result.status, 'current');
  assert.equal(result.source.attribution, 'Transport Victoria');
  assert.equal(result.publishedAt, '2026-11-29T04:35:00.000Z');
  assert.deepEqual(result.collection.features.map(feature => [feature.id, feature.geometry.coordinates.map(value => Number(value.toFixed(4))),
    feature.properties.route, feature.properties.atlasObserved]), [
    ['tram-501', [144.97, -37.81], '86', '2026-11-29T04:34:40.000Z'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-transport-key/);
});

const scheduleFiles = {
  'routes.txt': 'route_id,route_short_name,route_long_name\nroute-1,Alamein,Alamein Line\n',
  'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nroute-1,sun,prediction,Flinders Street\nroute-1,sun,cancelled,Alamein\nroute-1,sun,scheduled,Camberwell\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,parent_station\n11212,Flinders Street Station,-37.818,144.967,\n',
  'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\nprediction,11212,15:40:00,3\ncancelled,11212,15:45:00,1\nscheduled,11212,15:50:00,1\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nsun,0,0,0,0,0,0,1,20261101,20261210\n',
};

function timetableArchive(files = scheduleFiles, mode = '2') {
  const timetable = zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
  return zipSync(Object.fromEntries([mode].flat().map(group => [`${group}/google_transit.zip`, timetable])));
}

async function eventually(read, accept) {
  let result;
  for (let i = 0; i < 140; i++) {
    result = await read();
    if (accept(result)) return result;
    await delay(20);
  }
  assert.fail(`Unexpected response: ${JSON.stringify(result)}`);
}

test('fresh empty feeds satisfy transport readiness and independent polling recovers an expired V/Line feed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-ready-'));
  let finishTimetable;
  const timetableGate = new Promise(resolve => { finishTimetable = resolve; });
  const archive = timetableArchive({
    ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,shape_id\nroute-1,sun,prediction,Flinders Street,city-track\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\nprediction,11212,15:40:00,1\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\ncity-track,-37.81,144.96,1\ncity-track,-37.81,144.98,2\n',
  });
  const providerUrl = await listen(t, createServer(async (_request, response) => {
    await timetableGate;
    response.writeHead(200, { ETag: '"timetable-fixture"' }).end(archive);
  }));
  const attempts = new Map();
  let finishTrams;
  const firstTrams = new Promise(resolve => { finishTrams = resolve; });
  let clock = now;
  let vline = 'outage';
  const address = await startServer(t, {
    positionModes: ['tram', 'bus', 'metro', 'vline'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture-secret' },
    now: () => clock,
    timetable: { directory, url: providerUrl, groups: ['2'] },
    positionFeeds: { intervals: { metro: 60, bus: 70, tram: 90, vline: 100 } },
    fetchImpl: async url => {
      const mode = /\/(metro|bus|tram|vline)\/vehicle-positions$/.exec(String(url))?.[1];
      if (!mode) return new Response(null, { status: 502 });
      attempts.set(mode, (attempts.get(mode) ?? 0) + 1);
      if (mode === 'tram' && attempts.get(mode) === 1) await firstTrams;
      if (mode === 'vline' && vline === 'outage') return new Response(null, { status: 502 });
      if (mode === 'vline' && vline === 'future') return realtime([], clock / 1_000 + 300);
      if (mode === 'vline' && vline === 'train') return realtime([{ id: 'vline-fixture', vehicle: {
        timestamp: clock / 1_000, position: { latitude: -37.81, longitude: 144.965 },
      } }], clock / 1_000);
      if (mode === 'vline' && vline === 'malformed') return realtime([{ id: 'malformed', vehicle: {
        timestamp: clock / 1_000,
      } }], clock / 1_000);
      if (mode === 'vline' && vline === 'missing-id') return realtime([{ id: '', vehicle: {
        timestamp: clock / 1_000, position: { latitude: -37.81, longitude: 144.965 },
      } }], clock / 1_000);
      if (mode === 'metro') return realtime([{ id: 'train', vehicle: { timestamp: clock / 1_000,
        trip: { tripId: 'prediction', routeId: 'route-1' }, position: { latitude: -37.81, longitude: 144.965 } } }], clock / 1_000);
      return realtime([], mode === 'vline' && vline === 'old' ? seconds : clock / 1_000);
    },
  });
  t.after(() => rm(directory, { recursive: true, force: true }));
  const get = async path => (await fetch(`${address}/api/${path}`, { signal: AbortSignal.timeout(1_000) })).json();
  const train = async () => (await get('live/metro-trains')).collection.features[0];
  let trainId;
  try {
    assert.equal((await get('ready')).reason, 'timetable');
    const before = await eventually(train, Boolean);
    assert.equal(before.properties.atlasRailPath, null);
    trainId = before.id;
    await eventually(async () => attempts.get('tram'), value => value === 1);
    const requests = await Promise.all(Array.from({ length: 5 }, () => get('live/trams')));
    assert.ok(requests.every(result => result.status === 'unavailable'));
    assert.equal(attempts.get('tram'), 1);
  } finally {
    finishTimetable();
    finishTrams();
  }
  await eventually(() => get('ready'), result => result.reason === 'transport');
  vline = 'fresh';
  const ready = await eventually(() => get('ready'), result => result.status === 'ready');
  assert.ok(ready.validForMs > 0);
  const matched = await eventually(train, feature => feature?.properties.atlasRailPath?.length > 1);
  assert.equal(matched.id, trainId);
  assert.equal((await get('live/vline-trains')).status, 'empty');
  assert.equal((await get('live/aircraft')).status, 'unavailable');
  assert.equal((await get('ready')).status, 'ready');

  vline = 'outage';
  await eventually(() => get('live/diagnostics'), result => result.feeds?.vline?.outcome === 'unavailable');
  assert.equal((await get('live/vline-trains')).status, 'empty');
  assert.equal((await get('ready')).status, 'ready');

  clock += 1_000;
  vline = 'train';
  await eventually(() => get('live/vline-trains'), result => result.collection.features.length === 1);
  clock += 1_000;
  vline = 'malformed';
  await eventually(() => get('live/diagnostics'), result => result.feeds?.vline?.outcome === 'invalid-snapshot');
  assert.equal((await get('ready')).status, 'ready');
  assert.equal((await get('live/vline-trains')).collection.features[0].id, 'vline-fixture');
  clock += 1_000;
  vline = 'missing-id';
  await eventually(() => get('live/diagnostics'), result => result.feeds.vline.attemptedAt === new Date(clock).toISOString() &&
    result.feeds.vline.nextAttemptAt > result.feeds.vline.attemptedAt);
  assert.equal((await get('live/diagnostics')).feeds.vline.outcome, 'invalid-snapshot');
  assert.equal((await get('live/vline-trains')).collection.features[0].id, 'vline-fixture');

  clock += 4 * 60_000;
  assert.equal((await get('ready')).reason, 'transport');
  assert.equal((await get('live/vline-trains')).status, 'unavailable');
  await delay(260);
  assert.equal((await get('ready')).reason, 'transport');
  vline = 'old';
  await eventually(() => get('live/diagnostics'), result => result.feeds?.vline?.outcome === 'invalid-snapshot');
  assert.equal((await get('ready')).reason, 'transport');
  vline = 'future';
  await delay(260);
  assert.equal((await get('ready')).reason, 'transport');
  vline = 'fresh';
  await eventually(() => get('ready'), result => result.status === 'ready');
  const diagnostics = await get('live/diagnostics');
  assert.deepEqual(Object.keys(diagnostics.feeds).sort(), ['bus', 'metro', 'tram', 'vline']);
  assert.equal(diagnostics.timetable.ready, true);
  assert.ok(diagnostics.api.responses > 0);
  assert.doesNotMatch(JSON.stringify(diagnostics), /fixture-secret/);
});

test('a fresh bus report reuses only recent fixes for the same trip after a backend restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-position-history-'));
  const backends = [];
  t.after(async () => {
    await Promise.all(backends.map(server => new Promise(resolve => server.close(resolve))));
    await rm(directory, { recursive: true, force: true });
  });
  const reports = (elapsed, longitude) => ['continues', 'changes', 'expires'].map(id => ({ id, vehicle: {
    vehicle: { id: `${id}-fixture-fleet` }, trip: { tripId: `${id}-trip`, startDate: '20261129', startTime: '14:30:00' },
    timestamp: seconds + elapsed, position: { latitude: -37.81, longitude },
  } }));
  let clock = now;
  let buses = reports(0, 144.96);
  let providerRequests = 0;
  async function launch() {
    const server = createBackendServer({ env: { TRANSPORT_VICTORIA_KEY: 'fixture', ATLAS_DATA_DIR: directory },
      now: () => clock,
      timetable: { url: 'http://127.0.0.1:1', groups: ['2'] },
      positionFeeds: { intervals: { bus: 80 } },
      fetchImpl: async url => {
        if (!String(url).endsWith('/bus/vehicle-positions')) return realtime([], clock / 1_000);
        providerRequests++;
        return realtime(buses, clock / 1_000);
      },
    });
    backends.push(server);
    const backendUrl = await listen(t, server);
    const address = await listen(t, createWebServer({ backendUrl, root: new URL('../dist/', import.meta.url) }));
    return { address, close: () => new Promise(resolve => server.close(resolve)), async get(bbox = '') {
      return (await fetch(`${address}/api/live/buses${bbox}`)).json();
    } };
  }
  const first = await launch();
  await eventually(first.get, value => value.status === 'current');
  // Requests outside the buses' viewport leave their backend position history available.
  assert.equal((await first.get('?bbox=144.98,-37.82,145.01,-37.79')).status, 'empty');
  clock += 155_000;
  buses = reports(155, 144.961).filter(report => report.id !== 'expires');
  await eventually(first.get, value => value.latest === new Date(clock).toISOString());
  await first.close();

  clock += 30_000;
  buses = reports(185, 144.962);
  buses.find(report => report.id === 'changes').vehicle.trip.tripId = 'next-trip';
  const previousAttempts = providerRequests;
  const restarted = await launch();
  const result = await eventually(restarted.get, value => value.latest === new Date(clock).toISOString());
  assert.ok(providerRequests > previousAttempts);
  const vehicles = Object.fromEntries(result.collection.features.map(({ properties }) => [properties.atlasTripId, properties]));
  const earlier = vehicles['continues-trip'].atlasPreviousFix;
  assert.equal(earlier?.observed, now + 155_000);
  assert.equal(Number(earlier.coordinates[0].toFixed(3)), 144.961);
  assert.equal(vehicles['next-trip'].atlasPreviousFix, undefined);
  assert.equal(vehicles['expires-trip'].atlasPreviousFix, undefined);
  const diagnostics = await (await fetch(`${restarted.address}/api/live/diagnostics`)).json();
  assert.doesNotMatch(JSON.stringify(diagnostics), /fixture-fleet/);

  clock += 15_000;
  const late = reports(175, 144.9615)[0];
  buses = [...reports(200, 144.963).slice(1), late, late];
  const latest = await eventually(restarted.get, value => value.publishedAt === new Date(clock).toISOString());
  const continued = latest.collection.features.filter(feature => feature.properties.atlasTripId === 'continues-trip');
  assert.equal(continued.length, 1);
  assert.equal(continued[0].properties.atlasObserved, new Date(now + 185_000).toISOString());
  assert.equal(continued[0].properties.atlasPreviousFix.observed, now + 175_000);
});

test('a feed request times out, observes a provider retry hint and resumes without a map request', async t => {
  let attempts = 0;
  const address = await startServer(t, {
    positionModes: ['bus'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    positionFeeds: { intervals: { bus: 50 }, timeoutMs: 100 },
    fetchImpl: async (url, { signal }) => {
      if (!String(url).endsWith('/bus/vehicle-positions')) return realtime([]);
      attempts++;
      if (attempts === 1) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      if (attempts === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
      return realtime([]);
    },
  });
  const outcome = async () => (await (await fetch(`${address}/api/live/diagnostics`)).json()).feeds.bus.outcome;
  await eventually(outcome, value => value === 'timeout');
  await eventually(outcome, value => value === 'rate-limited');
  await delay(100);
  assert.equal(attempts, 2);
  await eventually(outcome, value => value === 'ok');
  assert.equal((await (await fetch(`${address}/api/live/buses`)).json()).status, 'empty');
});

test('the web entry serves the map shell and live reports during one shared timetable download', async t => {
  const archive = timetableArchive({
    ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,shape_id\nroute-1,sun,03-cold,City,tram-shape\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\n03-cold,11212,15:40:00,1\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
      'tram-shape,-37.81,144.96,1\ntram-shape,-37.81,144.965,2\n',
  }, '3');
  let downloads = 0;
  let liveFetches = 0;
  let finishDownload;
  const pending = new Promise(resolve => { finishDownload = resolve; });
  const source = await listen(t, createServer(async (request, response) => {
    assert.equal(request.headers.keyid, undefined);
    response.setHeader('ETag', '"cold-tram"');
    if (request.method === 'HEAD') return response.end();
    downloads++;
    await pending;
    response.end(archive);
  }));
  const address = await startServer(t, {
    timetable: { url: source, groups: ['3'] },
    positionModes: ['tram'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async () => {
      liveFetches++;
      return realtime([{ id: 'tram', vehicle: { timestamp: seconds, position: { latitude: -37.81, longitude: 144.96, bearing: 270, speed: 7 },
        trip: { tripId: '03-cold', routeId: 'route-1' } } }]);
    },
  });
  const report = async () => (await (await fetch(`${address}/api/live/trams`)).json()).collection.features[0];
  let cold;
  try {
    await eventually(async () => downloads, value => value === 1);
    const waiting = await fetch(`${address}/api/ready`);
    assert.equal(waiting.status, 503);
    assert.equal((await waiting.json()).reason, 'timetable');
    const response = await fetch(address, { signal: AbortSignal.timeout(2_000) });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<!doctype html>/i);
    const first = await report();
    assert.equal(first.properties.atlasRailPath, null);
    cold = updateRailMotion(null, first, 'tram', now);
    assert.equal(cold.oriented, false);
    assert.equal(railPose(cold, now + 1_000).moving, false);
    const secondPage = await fetch(`${address}/index.html`);
    await secondPage.text();
    assert.equal(downloads, 1);
    assert.equal(liveFetches, 1);
  } finally {
    finishDownload();
  }
  const ready = await eventually(report, feature => feature?.properties.atlasRailPath?.length > 1);
  assert.equal(downloads, 1);
  assert.ok(ready.properties.atlasRailPath?.length > 1, 'a verified eastbound trip gets a path despite its westward bearing');
  const matched = updateRailMotion(cold, ready, 'tram', now + 1_000);
  assert.equal(matched.oriented, true);
  const pose = railPose(matched, now + 2_000);
  assert.equal(pose.heading, Math.PI / 2);
  assert.equal(pose.moving, true);
});

test('selecting a vehicle resolves the shape and ordered stops for its reported trip and direction', async t => {
  const archive = timetableArchive({
    ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n' +
      'route-1,sun,2-selected,Flinders Street,0,outbound\nroute-1,sun,2-return,Alamein,1,inbound\n',
    'stops.txt': scheduleFiles['stops.txt'] + '3000,Richmond Station,-37.824,144.990,\n4000,East Richmond,-37.827,144.997,\n',
    'stop_times.txt': 'trip_id,stop_id,stop_sequence,pickup_type,drop_off_type,arrival_time,departure_time\n' +
      '"2-selected",11212,20,1,0,15:48:00,15:49:00\n"2-return",4000,1,0,0,,\n' +
      '"2-selected",3000,10,0,0,15:40:00,15:41:00\n"2-selected",4000,5,1,1,15:37:00,15:37:00\n"2-return",11212,2,0,0,,\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
      '"outbound",-37.818,144.967,20\n"inbound",-37.827,144.997,2\n"outbound",-37.824,144.990,10\n"outbound",-37.82,144.98,15\n',
  });
  const get = await serve(t, {
    archive, positionModes: ['metro'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async url => {
      if (String(url).endsWith('/trip-updates')) return realtime([
        { id: 'wrong-run', tripUpdate: { trip: { tripId: '2-selected', startDate: '20261128', startTime: '15:33:00' },
          timestamp: seconds, stopTimeUpdate: [{ stopSequence: 10, arrival: { time: seconds + 30 } }] } },
        { id: 'train-1', tripUpdate: { trip: { tripId: '2-selected', startDate: '20261129', startTime: '15:33:00' },
          timestamp: seconds, stopTimeUpdate: [
            { stopId: '3000', arrival: { time: seconds + 480 } },
            { stopSequence: 20, scheduleRelationship: 2 },
          ] } },
      ]);
      return realtime([{ id: 'train-1', vehicle: { timestamp: seconds, position: { latitude: -37.824, longitude: 144.990 },
        trip: { tripId: '2-selected', routeId: 'route-1', directionId: 0, startDate: '20261129', startTime: '15:33:00' },
        currentStopSequence: 10, stopId: '3000', currentStatus: 1 } }]);
    },
  });
  const { collection } = await eventually(() => get('metro-trains'), result => result.collection.features.length === 1);
  const [{ properties }] = collection.features;
  const query = new URLSearchParams({ mode: 'metro', trip: properties.atlasTripId, route: properties.atlasRouteId,
    direction: properties.atlasTripDirection, date: properties.atlasTripDate, start: properties.atlasTripStart });
  assert.deepEqual([properties.atlasStopSequence, properties.atlasStopId, properties.atlasStopped], [10, '3000', true]);
  const result = await get(`trip?${query}`);
  assert.equal(result.status, 'available');
  assert.equal(result.route, 'Alamein');
  assert.equal(result.destination, 'Flinders Street');
  assert.equal(result.approximate, false);
  assert.deepEqual(result.geometry.coordinates, [[144.990, -37.824], [144.98, -37.82], [144.967, -37.818]]);
  assert.deepEqual(result.stops.map(stop => [stop.sequence, stop.name]), [[10, 'Richmond Station'], [20, 'Flinders Street Station']]);
  assert.deepEqual(result.stops.map(stop => [stop.scheduledTime, stop.time, stop.status]), [
    ['2026-11-29T04:40:00.000Z', '2026-11-29T04:43:00.000Z', 'predicted'],
    ['2026-11-29T04:48:00.000Z', '2026-11-29T04:48:00.000Z', 'scheduled'],
  ]);
  query.set('route', 'Alamein'); // Some feeds report the public route number or name.
  assert.deepEqual(await get(`trip?${query}`), result);
  query.set('direction', '1');
  assert.equal((await get(`trip?${query}`)).reason, 'unmatched-trip');
  const fallback = await get('trip?mode=metro&trip=2-return');
  assert.equal(fallback.approximate, true);
  assert.deepEqual(fallback.geometry.coordinates, [[144.997, -37.827], [144.967, -37.818]]);
});

test('rail movement follows the matched shape, caps projection and respects stops and reduced motion', () => {
  const origin = [144.96, -37.82];
  const bend = [144.96, -37.8198];
  const shape = [origin, bend, [144.966, bend[1]]];
  const feature = (coordinates, at, overrides = {}) => ({ geometry: { coordinates }, properties: {
    atlasObserved: new Date(at).toISOString(), atlasStatus: 'current', atlasTripId: '96',
    atlasRailPath: railPathNear(shape, coordinates, null), ...overrides,
  } });
  const before = updateRailMotion(null, feature(origin, now - 10_000), 'tram', now - 10_000);
  const motion = updateRailMotion(before, feature(bend, now), 'tram', now);
  const projected = railPose(motion, now + 10_000);
  assert.ok(projected.coordinates[0] > bend[0]);
  assert.equal(projected.coordinates[1], bend[1]);
  assert.equal(projected.moving, true);
  assert.deepEqual(railPose(motion, now + 10_000, true).coordinates, bend);
  const offTrack = [bend[0], bend[1] - .00005];
  const snapped = updateRailMotion(null, feature(offTrack, now, { atlasRailPath: [bend, shape[2]] }), 'tram', now);
  assert.deepEqual(railPose(snapped, now, true).coordinates, offTrack);
  assert.equal(railPose(motion, now + 60_000).moving, false);
  assert.deepEqual(railPose(motion, now + 120_000), railPose(motion, now + 60_000));
  assert.deepEqual(railPose(motion, now + 300_000).coordinates, bend);
  for (const overrides of [{ atlasStopped: true }, { atlasStatus: 'stale' }, { atlasTripId: 'other' }]) {
    const stopped = updateRailMotion(before, feature(bend, now, overrides), 'tram', now);
    assert.deepEqual(railPose(stopped, now + 10_000).coordinates, bend);
  }
  assert.equal(railPathNear(shape, [144.95, -37.83], null), null);
});

test('credible GPS movement overrides a contradictory route and a stopped fix holds its reported position', () => {
  const reported = [144.96, -37.82];
  const route = [[144.96, -37.81995], [144.963, -37.81995]];
  const feature = { id: '96', geometry: { coordinates: reported }, properties: {
    atlasTripId: 'trip-96', atlasObserved: new Date(now).toISOString(), atlasStatus: 'current',
    atlasRailPath: route, atlasSpeed: 8, atlasPreviousFix: { coordinates: [144.961, -37.82], observed: now - 10_000 },
  } };
  const moving = updateRailMotion(null, feature, 'tram', now);
  const projected = railPose(moving, now + 3_000);
  assert.equal(projected.heading, -Math.PI / 2);
  assert.ok(projected.coordinates[0] < reported[0]);
  assert.equal(projected.coordinates[1], reported[1]);
  assert.deepEqual(moving.feature.properties.atlasRailPath, route);
  assert.equal(railPose(moving, now + 12_000).moving, false);

  const aligned = updateRailMotion(null, { ...feature, properties: { ...feature.properties,
    atlasPreviousFix: { coordinates: [144.959, -37.82], observed: now - 10_000 } } }, 'tram', now);
  const at = now + 5_000;
  assert.ok(railPose(aligned, at).coordinates[0] > reported[0]);
  const stopped = { ...aligned.feature, properties: { ...aligned.feature.properties,
    atlasObserved: new Date(at).toISOString(), atlasStopped: true } };
  const stoppedMotion = updateRailMotion(aligned, stopped, 'tram', at);
  for (const time of [at, at + 200, at + 10_000]) {
    assert.deepEqual(railPose(stoppedMotion, time).coordinates, reported);
    assert.equal(railPose(stoppedMotion, time).moving, false);
  }
});

test('a vehicle gets a heading from a bearing, a matched route or a meaningful change in position', () => {
  const position = [144.96, -37.82];
  const feature = (at, coordinates = position, overrides = {}) => ({ geometry: { coordinates }, properties: {
    atlasTripId: 'test-trip', atlasObserved: new Date(at).toISOString(), atlasStatus: 'current', ...overrides,
  } });
  const cold = updateRailMotion(null, feature(now), 'tram', now);
  assert.equal(railPose(cold, now).heading, null);
  assert.equal(railPose(cold, now, true).heading, null);
  const routed = updateRailMotion(cold, feature(now, position, { atlasRailPath: [position, [144.961, position[1]]] }),
    'tram', now + 1_000);
  assert.equal(railPose(routed, now + 1_000).heading, Math.PI / 2);

  const bus = updateRailMotion(null, feature(now), 'bus', now);
  const stationary = updateRailMotion(bus, feature(now + 15_000, [144.96002, position[1]]), 'bus', now + 15_000);
  assert.equal(railPose(stationary, now + 15_000).heading, null);
  const moving = updateRailMotion(stationary, feature(now + 30_000, [144.961, position[1]]), 'bus', now + 30_000);
  assert.equal(railPose(moving, now + 30_000).heading, Math.PI / 2);
  const repeated = updateRailMotion(moving, feature(now + 30_000, [144.961, position[1]], { atlasStatus: 'stale' }),
    'bus', now + 45_000);
  assert.equal(railPose(repeated, now + 45_000).heading, Math.PI / 2);
  const changed = updateRailMotion(repeated, feature(now + 60_000, position, { atlasTripId: 'another-trip' }), 'bus', now + 60_000);
  assert.equal(railPose(changed, now + 60_000).heading, null);

  const northbound = updateRailMotion(null, feature(now, position, { atlasBearing: 0 }), 'metro', now);
  assert.equal(railPose(northbound, now).heading, 0);
});

test('a delayed rail fix still moves along its route after it reaches the map', () => {
  const feature = (latitude, observed) => ({
    geometry: { coordinates: [144.96, latitude] },
    properties: {
      atlasObserved: new Date(observed).toISOString(), atlasStatus: 'current', atlasTripId: '96',
      atlasRailPath: [[144.96, latitude], [144.96, latitude + .004]],
    },
  });
  const previous = updateRailMotion(null, feature(-37.8215, now - 55_000), 'tram', now - 10_000);
  const current = updateRailMotion(previous, feature(-37.82, now - 45_000), 'tram', now);
  const first = railPose(current, now + 6_000);
  const later = railPose(current, now + 7_000);
  assert.ok(later.coordinates[1] > first.coordinates[1]);
  assert.equal(later.moving, true);
  const repeated = updateRailMotion(current, current.feature, 'tram', now + 30_000);
  assert.equal(railPose(repeated, now + 30_000).moving, false);
});

test('successive bus fixes without a bearing or route shape yield an estimated speed and bounded movement', () => {
  const feature = (longitude, bearing, observed) => ({
    geometry: { coordinates: [longitude, -37.82] },
    properties: {
      atlasObserved: new Date(observed).toISOString(), atlasStatus: 'current',
      atlasTripId: 'bus-1', atlasBearing: bearing,
    },
  });
  const previous = updateRailMotion(null, feature(144.96, 0, now - 30_000), 'bus', now - 30_000);
  const current = updateRailMotion(previous, feature(144.961, null, now), 'bus', now);
  const midway = railPose(current, now + 1_000);
  assert.ok(midway.coordinates[0] > 144.96 && midway.coordinates[0] < 144.961);
  assert.equal(midway.heading, Math.PI / 2);
  assert.equal(midway.moving, true);
  assert.ok(Math.abs(current.estimatedSpeed - 2.92) < .02);
  const projected = railPose(current, now + 6_000);
  assert.ok(projected.coordinates[0] > 144.961);
  assert.equal(projected.coordinates[1], -37.82);
  assert.equal(projected.moving, true);
  const capped = railPose(current, now + 12_000);
  assert.equal(capped.moving, false);
  assert.deepEqual(railPose(current, now + 60_000), capped);
});

test('a new map can animate a bus from shared observations while its timetable is unavailable', async t => {
  let clock = now;
  const get = await serve(t, {
    positionModes: ['bus'], positionFeeds: { intervals: { bus: 40 } },
    now: () => clock,
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async () => {
      return realtime([{ id: 'bus', vehicle: {
        timestamp: clock / 1_000, trip: { tripId: '4-test' },
        position: { latitude: -37.82, longitude: clock === now ? 144.96 : 144.961, bearing: 270 },
      } }], clock / 1_000);
    },
  });
  const report = async () => (await get('buses')).collection.features[0];
  await eventually(report, Boolean);
  clock += 15_000;
  const firstOnNewMap = await eventually(report, feature => Boolean(feature?.properties.atlasPreviousFix));
  const motion = updateRailMotion(null, firstOnNewMap, 'bus', clock);
  const pose = railPose(motion, clock + 1_000);
  assert.equal(pose.heading, Math.PI / 2);
  assert.ok(pose.coordinates[0] > firstOnNewMap.geometry.coordinates[0]);
  assert.equal(pose.moving, true);
  assert.ok(motion.estimatedSpeed > 0);
  const stopped = { ...firstOnNewMap, properties: { ...firstOnNewMap.properties, atlasStopped: true } };
  assert.equal(railPose(updateRailMotion(null, stopped, 'bus', clock), clock + 1_000).moving, false);
});

test('a bus vehicle identifier can be shared by different active trips', async t => {
  const first = { id: 'entity-east', vehicle: { timestamp: seconds, vehicle: { id: 'shared-vehicle-id' },
    trip: { tripId: 'east', startDate: '20261129' }, position: { latitude: -37.81, longitude: 144.96 } } };
  const second = { id: 'entity-west', vehicle: { timestamp: seconds, vehicle: { id: 'shared-vehicle-id' },
    trip: { tripId: 'west', startDate: '20261129' }, position: { latitude: -37.82, longitude: 144.96 } } };
  const olderFix = { id: 'older-east', vehicle: { ...first.vehicle, timestamp: seconds - 10,
    position: { latitude: -37.81, longitude: 144.95 } } };
  const get = await serve(t, {
    positionModes: ['bus'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async () => realtime([olderFix, first, second]),
  });
  const { collection: { features } } = await eventually(() => get('buses'), result => result.collection.features.length === 2);
  assert.equal(features.length, 2);
  assert.equal(new Set(features.map(f => f.id)).size, 2);
  assert.equal(features.find(f => f.properties.atlasTripId === 'east').properties.atlasObserved, new Date(now).toISOString());
});

test('opposite bus trips face their own route even when GPS bearings agree', async t => {
  const archive = timetableArchive({
    ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n' +
      'route-1,sun,4-east,East,0,eastbound\nroute-1,sun,4-west,West,1,westbound\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\n4-east,11212,15:40:00,1\n4-west,11212,15:41:00,1\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
      'eastbound,-37.8158,144.95,1\neastbound,-37.8158,144.965,2\n' +
      'westbound,-37.8162,144.965,1\nwestbound,-37.8162,144.95,2\n',
  }, '4');
  const get = await serve(t, {
    archive, groups: ['4'], positionModes: ['bus'],
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async () => realtime([
      { id: 'east', vehicle: { timestamp: seconds, position: { latitude: -37.81572, longitude: 144.959, bearing: 337 },
        trip: { tripId: '4-east', routeId: 'route-1', directionId: 0 } } },
      { id: 'west', vehicle: { timestamp: seconds, position: { latitude: -37.81612, longitude: 144.959, bearing: 337 },
        trip: { tripId: '4-west', routeId: 'route-1', directionId: 1 } } },
    ]),
  });
  const vehicles = await eventually(async () => (await get('buses')).collection.features,
    features => features.length === 2 && features.every(feature => feature.properties.atlasBusPath));
  const [east, west] = vehicles.map(feature => railPose(updateRailMotion(null, feature, 'bus', now), now));
  assert.ok(Math.abs(east.heading - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(west.heading + Math.PI / 2) < 1e-6);
  assert.equal(east.coordinates[1], -37.8158);
  assert.equal(west.coordinates[1], -37.8162);
});

test('a bus reads legacy degree labels and keeps its unknown heading distinguishable', () => {
  const feature = {
    geometry: { coordinates: [144.96, -37.82] },
    properties: { atlasObserved: new Date(now).toISOString(), atlasStatus: 'current', direction: '337°' },
  };
  assert.ok(Number.isFinite(vehicleBearing(feature.properties)));
  const motion = updateRailMotion(null, feature, 'bus', now);
  assert.ok(Math.abs(railPose(motion, now).heading - 337 * Math.PI / 180) < 1e-6);
  assert.equal(vehicleBearing({ direction: null }), null);
});

test('a verified stop shows predictions, cancellations and scheduled departures separately', async t => {
  const archive = timetableArchive();
  const get = await serve(t, {
    archive,
    env: { TRANSPORT_VICTORIA_KEY: 'fixture-transport-key' },
    fetchImpl: async url => {
      if (String(url).endsWith('/service-alerts')) return realtime([{ id: 'alert1', alert: {
        informedEntity: [{ routeId: 'route-1' }], headerText: { translation: [{ text: 'Single track operation' }] },
      } }]);
      assert.match(String(url), /\/metro\/trip-updates$/);
      return realtime([
        { id: 't-1', tripUpdate: { trip: { tripId: 'prediction', startDate: '20261129' }, timestamp: seconds,
          stopTimeUpdate: [{ stopSequence: 3, departure: { delay: 120 } }] } },
        { id: 't-2', tripUpdate: { trip: { tripId: 'cancelled', startDate: '20261129', scheduleRelationship: 3 } } },
        { id: 't-3', tripUpdate: { trip: { tripId: 'scheduled', startDate: '20261130' },
          stopTimeUpdate: [{ stopId: '11212', departure: { time: seconds + 60 } }] } },
        { id: 't-4', tripUpdate: { trip: { tripId: 'extra', routeId: 'route-1', startDate: '20261129', scheduleRelationship: 1 },
          stopTimeUpdate: [{ stopId: '11212', departure: { time: seconds + 16 * 60 } }] } },
      ]);
    },
  });
  const result = await get('departures?stop=11212&mode=metro');
  assert.deepEqual(result.departures.map(item => [item.destination, item.status, item.time]), [
    ['Flinders Street', 'predicted', '2026-11-29T04:42:00.000Z'],
    ['Alamein', 'cancelled', '2026-11-29T04:45:00.000Z'],
    ['Camberwell', 'scheduled', '2026-11-29T04:50:00.000Z'],
    [null, 'predicted', '2026-11-29T04:51:00.000Z'],
  ]);
  assert.equal(result.departures.at(-1).route, 'Alamein');
  assert.deepEqual(result.alerts.map(alert => alert.title), ['Single track operation']);
});

test('freeway readings share a snapshot and use the published segment geometry', async t => {
  let clock = now;
  let geometryCalls = 0;
  let reportCalls = 0;
  const line = { type: 'LineString', coordinates: [[144.90, -37.82], [144.95, -37.83]] };
  const collection = features => Response.json({ type: 'FeatureCollection', features });
  const get = await serve(t, {
    now: () => clock,
    env: { TRANSPORT_VICTORIA_KEY: 'fixture-transport-key' },
    fetchImpl: async (url, options) => {
      assert.equal(new Headers(options.headers).get('Ocp-Apim-Subscription-Key'), 'fixture-transport-key');
      if (String(url).endsWith('/gis')) {
        geometryCalls += 1;
        return collection([{ type: 'Feature', geometry: line, properties: { id: 'west', freewayName: 'West Gate Freeway', direction: 'Inbound' } }]);
      }
      assert.match(String(url), /\/freeway-travel-time\/v1\/traffic$/);
      reportCalls += 1;
      if (reportCalls === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      if (reportCalls === 3) return collection([null]);
      return collection([{ type: 'Feature', geometry: null, properties: { id: 'west', averageSpeed: 42,
        actualTravelTime: 180, nominalTravelTime: 100, publishedTime: '2026-11-29T15:34:30+11:00' } }]);
    },
  });
  const [first, second] = await Promise.all([get('freeway-congestion'), get('freeway-congestion')]);
  assert.deepEqual(first, second);
  assert.deepEqual(first.collection.features[0].geometry, line);
  assert.equal(first.collection.features[0].properties.speed, 42);
  assert.equal(first.collection.features[0].properties.delay, 80);
  assert.equal(first.collection.features[0].properties.atlasObserved, null);
  assert.equal(first.publishedAt, '2026-11-29T04:34:30.000Z');
  assert.equal(first.status, 'published');
  clock += 30_000;
  const stale = await get('freeway-congestion');
  assert.equal(stale.status, 'unavailable');
  assert.equal(stale.collection.features[0].properties.atlasStatus, 'stale');
  assert.equal(stale.fetchedAt, first.fetchedAt);
  clock += 30_000;
  assert.equal((await get('freeway-congestion')).reason, 'rate-limited');
  clock += 30_000;
  const malformed = await get('freeway-congestion');
  assert.equal(malformed.reason, 'unavailable');
  assert.deepEqual(malformed.collection.features[0].geometry, line);
  assert.equal(geometryCalls, 1);
  assert.equal(reportCalls, 3);
});

test('ADSB.fi snapshots are shared across viewports for 30 seconds and preserve measured positions', async t => {
  let clock = now;
  const upstream = [];
  const get = await serve(t, { now: () => clock, fetchImpl: async (url, options) => {
    upstream.push({ url: String(url), apiKey: new Headers(options.headers).get('x-api-key') });
    return Response.json({ now: clock, ac: [
      { hex: '7c0000', flight: ' ABC123 ', lon: 144.95, lat: -37.80, alt_geom: 10000, alt_baro: 9800,
        track: 80, gs: 210, seen_pos: 5 },
      { hex: '7c0001', lat: -37.81, lon: 144.96, alt_baro: 'ground' },
      { hex: '7c0002', lat: -37.81, lon: 144.96 },
      { hex: '7c0003', alt_geom: 5000 },
    ] });
  } });
  const [result, outside] = await Promise.all([get('aircraft'), get('aircraft?bbox=145.1,-37.9,145.2,-37.7')]);
  assert.deepEqual(upstream, [
    { url: 'https://opendata.adsb.fi/api/v3/lat/-37.90/lon/145.225/dist/65', apiKey: null },
  ]);
  assert.equal(result.source.attribution, 'adsb.fi');
  assert.equal(result.source.url, 'https://adsb.fi/');
  assert.equal(result.source.refreshSeconds, 30);
  assert.deepEqual(result.collection.features.map(({ id, geometry, properties }) =>
    [id, geometry.coordinates, properties.name, properties.altitudeReference, properties.atlasObserved]), [
    ['7c0000', [144.95, -37.8, 3048], 'ABC123', 'Geometric', '2026-11-29T04:34:55.000Z'],
  ]);
  assert.equal(outside.status, 'empty');
  clock += 29_999;
  assert.equal((await get('aircraft')).fetchedAt, result.fetchedAt);
  assert.equal(upstream.length, 1);
  clock++;
  const [refreshed, shared] = await Promise.all([get('aircraft'), get('aircraft')]);
  assert.equal(upstream.length, 2);
  assert.equal(shared.fetchedAt, refreshed.fetchedAt);
  assert.notEqual(refreshed.fetchedAt, result.fetchedAt);
});

test('aircraft still move when a newly opened map receives a cached snapshot near its next refresh', async t => {
  let clock = now;
  let upstreamCalls = 0;
  const get = await serve(t, { now: () => clock, fetchImpl: async () => {
    upstreamCalls++;
    return Response.json({ now: clock, ac: [{ hex: 'abc', lon: 144.96, lat: -37.81, alt_baro: 2_000,
      seen_pos: 1, track: 80, gs: 210 }] });
  } });
  const first = await get('aircraft');
  clock += 26_000;
  const cached = await get('aircraft');
  assert.equal(cached.fetchedAt, first.fetchedAt);
  assert.equal(upstreamCalls, 1);
  const { properties } = cached.collection.features[0];
  assert.equal(aircraftMotionSeconds(properties, clock), 27);
  assert.equal(aircraftMotionSeconds(properties, clock + 1_000), 28);
  const refreshAt = aircraftRefreshAt(cached, clock);
  assert.equal(refreshAt, now + 30_000);
  clock = refreshAt;
  const refreshed = await get('aircraft');
  assert.equal(upstreamCalls, 2);
  assert.equal(aircraftMotionSeconds(refreshed.collection.features[0].properties, clock), 1);
});

test('aircraft motion is bounded by the observation age and freezes when reports are delayed', () => {
  const properties = { atlasStatus: 'current', atlasObserved: new Date(now - 12_000).toISOString(), track: 0, speed: 210 };
  assert.equal(aircraftMotionSeconds(properties, now), 12);
  assert.equal(aircraftMotionSeconds(properties, now + 35_000), 47);
  assert.equal(aircraftMotionSeconds(properties, now + 55_000), 60);
  assert.equal(aircraftMotionSeconds(properties, now - 30_000), 0);
  assert.equal(aircraftMotionSeconds({ ...properties, atlasStatus: 'stale' }, now), 0);
  assert.equal(aircraftMotionSeconds({ ...properties, track: null }, now), 0);
});

test('aircraft refreshes wait for the normal interval after a failure or an expired snapshot', () => {
  const requestedAt = now + 45_000;
  const expired = { fetchedAt: new Date(now).toISOString() };
  const unavailable = { ...expired, reason: 'rate-limited' };
  assert.equal(aircraftRefreshAt(expired, requestedAt), requestedAt + 30_000);
  assert.equal(aircraftRefreshAt(unavailable, requestedAt), requestedAt + 30_000);
  assert.equal(aircraftRefreshAt(null, requestedAt), requestedAt + 30_000);
});

test('EPA stations expose current hourly pollutant values with their units and observation times', async t => {
  const get = await serve(t, {
    env: { EPA_VICTORIA_KEY: 'fixture-epa-key' },
    fetchImpl: async (url, options) => {
      assert.equal(String(url), 'https://gateway.api.epa.vic.gov.au/environmentMonitoring/v1/sites/parameters?environmentalSegment=air');
      assert.equal(new Headers(options.headers).get('X-API-Key'), 'fixture-epa-key');
      return Response.json({ records: [{ siteID: 'epa-a', siteName: 'Alphington',
        geometry: { type: 'Point', coordinates: [-37.78, 145.03] }, parameters: [
          { name: 'PM2.5', timeSeriesReadings: [{ timeSeriesName: '1HR_AV', readings: [
            { averageValue: '3.8', unit: '&micro;g/m&sup3;', until: '2026-11-29T04:00:00Z' },
            { averageValue: 1, unit: 'ug/m3', until: '2026-11-29T03:00:00Z' },
          ] }] },
          { name: 'PM10', timeSeriesReadings: [{ timeSeriesName: '1HR_AV', readings: [
            { averageValue: 0, unit: 'ug/m3', until: '2026-11-29T04:00:00Z' },
          ] }] },
        ] }] });
    },
  });
  const result = await get('epa-air-quality');
  const [station] = result.collection.features;
  assert.equal(result.status, 'current');
  assert.deepEqual(station.geometry.coordinates, [145.03, -37.78]);
  assert.deepEqual(station.properties.readings.map(({ pollutant, value, unit, observedAt }) => [pollutant, value, unit, observedAt]), [
    ['PM2.5', 3.8, 'µg/m³', '2026-11-29T04:00:00.000Z'],
    ['PM10', 0, 'µg/m³', '2026-11-29T04:00:00.000Z'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-epa-key/);
});

test('a stop keeps the previous service date for overnight scheduled departures', async t => {
  const archive = timetableArchive({ ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nroute-1,sun,scheduled,Camberwell\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\nscheduled,11212,24:15:00,1\n',
  });
  const get = await serve(t, { archive, now: () => Date.parse('2026-11-29T13:10:00Z') });
  const result = await get('departures?stop=11212&mode=metro');
  assert.equal(result.predictionStatus, 'unconfigured');
  assert.deepEqual(result.departures.map(item => [item.time, item.status]), [['2026-11-29T13:15:00.000Z', 'scheduled']]);
  assert.equal((await get('departures?stop=10311&mode=metro')).reason, 'unverified-stop');
});

test('a timetable refresh replaces its stop-time index with the new archive', async t => {
  const archive = overnight => timetableArchive({ ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nroute-1,sun,prediction,Flinders Street\nroute-1,sun,scheduled,Camberwell\n',
    'stop_times.txt': `trip_id,stop_id,departure_time,stop_sequence\nprediction,11212,16:40:00,1\nscheduled,11212,${overnight},1\n` });
  let clock = now;
  let useNewTimetable = false;
  const get = await serve(t, { archive: () => archive(useNewTimetable ? '27:50:00' : '27:40:00'), now: () => clock,
    timetable: { checkIntervalMs: 50 } });
  clock += 3_600_000;
  assert.equal((await get('departures?stop=11212&mode=metro')).departures[0].time, '2026-11-29T05:40:00.000Z');
  clock = now + 12 * 3_600_000 + 60_000;
  useNewTimetable = true;
  await eventually(() => get('departures?stop=11212&mode=metro'), result => result.departures[0]?.time === '2026-11-29T16:50:00.000Z');
});

test('road disruptions retain distinct impacts, collapse duplicate pages and drop withdrawn events', async t => {
  let clock = now;
  let withdrawn = false;
  const point = { type: 'Point', coordinates: [144.91, -37.82] };
  const line = { type: 'LineString', coordinates: [[144.91, -37.82], [144.92, -37.83]] };
  const event = (geometry, impactId, status = 'Active') => ({ geometry, properties: { id: 'incident', eventId: null, impactId,
    endTime: '2026-11-29T04:30:00Z', nextUpdateDue: '2026-11-29T04:30:00Z',
    closedRoadName: 'Fixture Road', eventLocationStatus: status, impact: { direction: 'Inbound' }, numberLanesImpacted: '1' } });
  const get = await serve(t, { now: () => clock, env: { TRANSPORT_VICTORIA_KEY: 'fixture' }, fetchImpl: async url => {
    const uri = new URL(url);
    assert.match(uri.pathname, /unplanned\/v3$/);
    if (withdrawn) return Response.json({ data: { features: [] }, meta: { total_pages: 1 } });
    const features = [event(point, 'a'), event(point, 'inactive', 'Inactive')];
    if (uri.searchParams.get('page') === '2') features.push(event(line, 'b'));
    return Response.json({ data: { features }, meta: { total_pages: 2 } });
  } });
  const current = await get('unplanned-incidents');
  assert.deepEqual(current.collection.features.map(feature => feature.geometry), [point, line]);
  assert.equal(current.collection.features[1].properties.lanes, '1');
  clock += 60_000;
  withdrawn = true;
  assert.equal((await get('unplanned-incidents')).status, 'empty');
});

test('planned roadworks use Melbourne validity times independently of the server timezone', async t => {
  let clock = now;
  const line = { type: 'LineString', coordinates: [[144.91, -37.82], [144.92, -37.83]] };
  const get = await serve(t, { now: () => clock, env: { TRANSPORT_VICTORIA_KEY: 'fixture' }, fetchImpl: async url => {
    assert.match(String(url), /planned\/v1\/\?format=GeoJson$/);
    return Response.json({ features: [{ geometry: { type: 'GeometryCollection', geometries: [line] }, properties: {
      id: 'planned', status: 'Active', closedRoadName: 'Fixture Road', lastUpdated: '2026-11-29T15:15:00',
      duration: { start: '2026-11-29T15:20:00', end: '2026-11-29T15:40:00' },
    } }] });
  } });
  const first = await get('planned-roadworks');
  assert.equal(first.collection.features[0].properties.startsAt, '2026-11-29T04:20:00.000Z');
  assert.equal(first.publishedAt, '2026-11-29T04:15:00.000Z');
  clock += 10 * 60_000;
  assert.equal((await get('planned-roadworks')).status, 'empty');
});

test('planned roadworks follow continuation tokens beyond fifteen pages', async t => {
  const get = await serve(t, { env: { TRANSPORT_VICTORIA_KEY: 'fixture' }, fetchImpl: async (_url, options) => {
    const page = Number(new Headers(options.headers).get('NextPageToken') ?? '1');
    assert.ok(page >= 1 && page <= 16);
    const features = page === 16 ? [{ geometry: { type: 'Point', coordinates: [144.91, -37.82] },
      properties: { id: 'sixteenth-page', closedRoadName: 'Fixture Road', status: 'Active' } }] : [];
    const nextPageDetails = page === 16 ? { hasMoreRecords: false } : { hasMoreRecords: true, nextPageToken: String(page + 1) };
    return Response.json({ features, nextPageDetails });
  } });
  const data = await get('planned-roadworks');
  assert.equal(data.reason, null);
  assert.deepEqual(data.collection.features.map(feature => feature.id), ['sixteenth-page']);
});

test('stop predictions carry a reported delay downstream until a no-data update', async t => {
  const archive = timetableArchive({ ...scheduleFiles,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nroute-1,sun,prediction,Flinders Street\n',
    'stops.txt': scheduleFiles['stops.txt'] + 'upstream,Upstream,-37.82,144.97,\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\nprediction,upstream,15:30:00,1\nprediction,11212,15:40:00,3\n',
  });
  let clock = now;
  let noData = false;
  const get = await serve(t, {
    archive,
    now: () => clock, env: { TRANSPORT_VICTORIA_KEY: 'fixture' },
    fetchImpl: async url => {
      if (String(url).endsWith('/service-alerts')) return realtime([], clock / 1_000);
      const updates = [{ stopSequence: 1, departure: { time: Date.parse('2026-11-29T04:32:00Z') / 1_000 } }];
      if (noData) updates.push({ stopSequence: 2, scheduleRelationship: 2 });
      return realtime([{ id: 't', tripUpdate: { trip: { tripId: 'prediction', startDate: '20261129' },
        timestamp: clock / 1_000, stopTimeUpdate: updates } }], clock / 1_000);
    },
  });
  assert.deepEqual((await get('departures?stop=11212&mode=metro')).departures.map(item => [item.time, item.status]),
    [['2026-11-29T04:42:00.000Z', 'predicted']]);
  clock += 31_000;
  noData = true;
  assert.deepEqual((await get('departures?stop=11212&mode=metro')).departures.map(item => [item.time, item.status]),
    [['2026-11-29T04:40:00.000Z', 'scheduled']]);
});

test('an unavailable provider recovers without treating a malformed snapshot as an empty map', async t => {
  let clock = now;
  let failed = true;
  const get = await serve(t, { now: () => clock, fetchImpl: async () => {
    if (failed) return Response.json({ unexpected: [] });
    return Response.json({ now: clock, ac: [{ hex: 'abc', lon: 144.96, lat: -37.81, alt_baro: 200,
      seen_pos: null }] });
  } });
  assert.equal((await get('metro-trains')).reason, 'unconfigured');
  assert.equal((await get('aircraft')).status, 'unavailable');
  clock += 30_000;
  failed = false;
  const report = await get('aircraft');
  assert.equal(report.status, 'unknown');
  assert.equal(report.collection.features[0].properties.atlasObserved, null);
});

test('airport weather uses the latest station observation and distinguishes stale, empty and failed feeds', async t => {
  let clock = now;
  let reply = 'valid';
  const station = { icaoId: 'YMML', lat: -37.666, lon: 144.832, temp: 16, wdir: 'VRB', wspd: 0, visib: '6+',
    wxString: '-SHRA', metarType: 'SPECI' };
  const get = await serve(t, { now: () => clock, fetchImpl: async raw => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://aviationweather.gov');
    assert.equal(url.searchParams.get('ids'), 'YMML,YMAV');
    if (reply === 'empty') return new Response(null, { status: 204 });
    if (reply === 'failed') return new Response(null, { status: 503 });
    return Response.json([{ ...station, obsTime: seconds - 60 }, { ...station, obsTime: seconds - 3_600, temp: 8 },
      { ...station, icaoId: 'YMAV', obsTime: seconds + 86_400 }]);
  } });
  const report = await get('airport-weather');
  assert.equal(report.status, 'current');
  assert.equal(report.latest, '2026-11-29T04:34:00.000Z');
  assert.deepEqual(report.collection.features.map(({ id, properties }) =>
    [id, properties.temperature, properties.windDirection, properties.windSpeed, properties.visibility]),
    [['YMML', '16 °C', 'Variable', '0 kt', '6+ mi']]);
  assert.equal(report.collection.features[0].properties.presentWeather, '-SHRA');
  assert.equal(report.collection.features[0].properties.reportType, 'Special report (SPECI)');
  clock += 91 * 60_000;
  assert.equal((await get('airport-weather')).status, 'stale');
  assert.equal((await get('airport-weather?bbox=144.3,-38.2,144.5,-38.0')).status, 'empty');
  clock += 300_000;
  reply = 'failed';
  const failed = await get('airport-weather');
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.collection.features[0].properties.atlasStatus, 'stale');
  assert.equal(failed.latest, report.latest);
  clock += 300_000;
  reply = 'empty';
  assert.equal((await get('airport-weather')).status, 'empty');
});

test('a selected-location forecast preserves validity times separately from observations and recovers from outage', async t => {
  let clock = now;
  let response = 'valid';
  let requests = 0;
  const get = await serve(t, { now: () => clock, fetchImpl: async raw => {
    requests += 1;
    const url = new URL(raw);
    assert.equal(url.origin, 'https://api.open-meteo.com');
    assert.equal(url.searchParams.get('timeformat'), 'unixtime');
    if (response === 'failed') return new Response(null, { status: 503 });
    const time = response === 'valid' ? [seconds - 2_100, seconds + 1_500, seconds + 5_100] : [];
    return Response.json({ hourly_units: { temperature_2m: '°C', precipitation_probability: '%', wind_speed_10m: 'km/h' },
      hourly: { time, temperature_2m: time.map(() => 14), precipitation_probability: time.map(() => 0), wind_speed_10m: time.map(() => null) } });
  } });
  const path = 'weather-forecast?lon=144.963&lat=-37.814';
  const [report] = await Promise.all([get(path), get(path)]);
  assert.equal(requests, 1);
  assert.equal(report.latest, null);
  assert.equal(report.status, 'current');
  const [marker] = report.collection.features;
  assert.deepEqual(marker.geometry.coordinates, [144.963, -37.814]);
  assert.equal(marker.properties.atlasObserved, undefined);
  assert.deepEqual(marker.properties.forecast[0], { validAt: '2026-11-29T05:00:00.000Z', temperature: '14 °C', precipitation: '0 %', wind: null });
  clock += 900_000;
  response = 'failed';
  const failed = await get(path);
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.collection.features[0].properties.atlasStatus, 'stale');
  clock += 300_000;
  response = 'empty';
  assert.equal((await get(path)).status, 'empty');
});

test('Port Phillip waves preserve units and observation time and skip disqualified samples', async t => {
  let clock = now;
  let response = 'valid';
  const feature = (TIME, WSSH, quality = '1') => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [145.001, -38.1] },
    properties: { site_name: 'Mt Eliza', institution: 'Deakin University', TIME, WSSH, WPPE: 4.2, WPDI: 205, WAVE_quality_control: quality } });
  const get = await serve(t, { now: () => clock, fetchImpl: async raw => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://geoserver-123.aodn.org.au');
    assert.match(url.searchParams.get('CQL_FILTER'), /BBOX\(geom,.+,'CRS:84'\) AND TIME DURING/);
    if (response === 'failed') return Response.json({ error: 'unexpected contract' });
    return Response.json({ type: 'FeatureCollection', features: response === 'empty' ? [] : [
      feature('2026-11-29T04:32:00Z', 999, '4'), feature('2026-11-29T04:30:00Z', 0.65), feature('2026-11-29T04:00:00Z', 0.5),
    ] });
  } });
  const report = await get('bay-waves');
  assert.equal(report.source.license, 'CC BY 4.0');
  assert.equal(report.status, 'current');
  assert.deepEqual(report.collection.features.map(({ properties }) => [properties.name, properties.height, properties.period,
    properties.direction, properties.atlasObserved]), [['Mt Eliza', '0.65 m', '4.2 s', '205 °', '2026-11-29T04:30:00.000Z']]);
  clock += 151 * 60_000;
  assert.equal((await get('bay-waves')).status, 'stale');
  clock += 900_000;
  response = 'failed';
  assert.equal((await get('bay-waves')).status, 'unavailable');
  clock += 300_000;
  response = 'empty';
  assert.equal((await get('bay-waves')).status, 'empty');
});

test('western gauges preserve per-measurement timestamps in fixed AEST and skip suspended flow ratings', async t => {
  let clock = now;
  let reply = 'valid';
  const get = await serve(t, { now: () => clock, fetchImpl: async raw => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://data.water.vic.gov.au');
    const query = JSON.parse(decodeURIComponent(url.search.slice(1)));
    assert.equal(query.function, 'get_latest_ts_values');
    assert.match(query.params.site_list, /230200/);
    if (reply === 'failed') return Response.json({ error_num: 1, error_msg: 'Rate limit exceeded', return: {} });
    return Response.json({ return: reply === 'empty' ? {} : {
      ...(reply === 'partial' ? { 231200: { error: 'malformed station series' } } : {}),
      230200: [
        { varfrom: '10.00', varto: '10.00', values: [{ v: '0', q: 3, time: '20261129143000' }] },
        { varfrom: '100.00', varto: '100.00', values: [{ v: '1.24', q: '3', time: '20261129140000' }] },
        { varfrom: '100.00', varto: '140.00', values: [{ v: '0', q: 250, time: '20261129140000' }] },
      ],
    } });
  } });
  const report = await get('western-river-gauges');
  assert.equal(report.status, 'current');
  const [station] = report.collection.features;
  assert.equal(station.properties.catchment, 'Maribyrnong');
  assert.deepEqual(station.properties.readings.map(({ label, value, unit, observedAt, provisional }) =>
    [label, value, unit, observedAt, provisional]), [
    ['Rain gauge reading', 0, 'mm', '2026-11-29T04:30:00.000Z', true],
    ['River height', 1.24, 'm', '2026-11-29T04:00:00.000Z', true],
  ]);
  clock += 900_000;
  reply = 'partial';
  assert.equal((await get('western-river-gauges')).status, 'current');
  clock += 121 * 60_000;
  assert.equal((await get('western-river-gauges')).status, 'stale');
  clock += 900_000;
  reply = 'failed';
  const failed = await get('western-river-gauges');
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.reason, 'rate-limited');
  clock += 300_000;
  reply = 'empty';
  assert.equal((await get('western-river-gauges')).status, 'empty');
});

test('the Yarra gauge distinguishes delayed WaterML observations, missing values and an upstream outage', async t => {
  let clock = now;
  let reply = 'valid';
  const get = await serve(t, { now: () => clock, fetchImpl: async raw => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://www.bom.gov.au');
    assert.match(url.searchParams.get('featureOfInterest'), /stations\/229200B$/);
    const property = url.searchParams.get('observedProperty').split('/').at(-1);
    const value = { Rainfall: 2.2, 'Water Course Level': 0.59, 'Water Course Discharge': 427.96 }[property];
    assert.ok(value);
    if (reply === 'failed' || (reply === 'partial' && property === 'Rainfall')) {
      return new Response('<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1"/>');
    }
    const time = ['current', 'partial'].includes(reply) ? '2026-11-29T14:00:00+10:00' : '2026-11-24T00:00:00+10:00';
    const points = reply === 'empty' ? '' : `<wml2:MeasurementTVP><wml2:time>${time}</wml2:time><wml2:value>${value}</wml2:value></wml2:MeasurementTVP>` +
      '<wml2:MeasurementTVP><wml2:time>2026-11-29T14:15:00+10:00</wml2:time><wml2:value xsi:nil="true"/></wml2:MeasurementTVP>';
    return new Response(`<sos:GetObservationResponse xmlns:sos="http://www.opengis.net/sos/2.0" ` +
      'xmlns:wml2="http://www.opengis.net/waterml/2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<wml2:MeasurementTimeseries>${points}</wml2:MeasurementTimeseries></sos:GetObservationResponse>`);
  } });
  const report = await get('yarra-river-gauge');
  assert.equal(report.status, 'stale');
  assert.equal(report.latest, '2026-11-23T14:00:00.000Z');
  assert.deepEqual(report.collection.features[0].properties.readings.map(({ value, unit, status }) => [value, unit, status]),
    [[2.2, 'mm', 'stale'], [0.59, 'm', 'stale'], [427.96, 'ML/day', 'stale']]);
  clock += 3_600_000;
  reply = 'current';
  assert.equal((await get('yarra-river-gauge')).status, 'current');
  clock += 3_600_000;
  reply = 'partial';
  const partial = await get('yarra-river-gauge');
  assert.equal(partial.status, 'current');
  assert.deepEqual(partial.collection.features[0].properties.readings.map(({ value, status, observedAt }) => [value, status, observedAt]),
    [[2.2, 'stale', '2026-11-29T04:00:00.000Z'], [0.59, 'current', '2026-11-29T04:00:00.000Z'],
      [427.96, 'current', '2026-11-29T04:00:00.000Z']]);
  clock += 3_600_000;
  reply = 'failed';
  assert.equal((await get('yarra-river-gauge')).status, 'unavailable');
  clock += 300_000;
  reply = 'current';
  assert.equal((await get('yarra-river-gauge')).status, 'current');
  clock += 3_600_000;
  reply = 'empty';
  assert.equal((await get('yarra-river-gauge')).status, 'empty');
});
