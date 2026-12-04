import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { strToU8, zipSync } from 'fflate';
import gtfs from 'gtfs-realtime-bindings';
import { createBackendServer } from '../backend.mjs';
import { createWebServer } from '../web.mjs';

const now = Date.parse('2026-11-29T13:10:00Z'); // Monday 00:10 in Melbourne
const trip = 'trip?mode=metro&trip=overnight&direction=1&date=20261129';
const run = promisify(execFile);

function archive(destination, routeId = 'r1', padding = 0) {
  const tables = {
    'routes.txt': 'route_id,route_short_name\nr1,Alamein\n',
    'trips.txt': `route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n${routeId},sunday,overnight,${destination},1,track\n`,
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,parent_station\n11212,Flinders Street,-37.818,144.967,\np1,Platform 1,-37.818,144.967,11212\n',
    'stop_times.txt': 'trip_id,stop_id,departure_time,stop_sequence\novernight,p1,24:15:00,1\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\ntrack,-37.82,144.99,2\ntrack,-37.818,144.967,1\n',
    'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nsunday,0,0,0,0,0,0,1,20261101,20261210\n',
  };
  const nested = zipSync(Object.fromEntries(Object.entries(tables).map(([file, data]) => [file, strToU8(data)])));
  return zipSync({ '2/google_transit.zip': nested, ...(padding ? { 'padding.bin': [new Uint8Array(padding), { level: 0 }] } : {}) });
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function preparedApi(t, directory, url, options = {}, backendOptions = {}) {
  const backend = createBackendServer({ env: {}, now: () => now, ...backendOptions,
    timetable: { directory, url, groups: ['2'], ...options } });
  const backendUrl = await listen(backend);
  const server = createWebServer({ backendUrl });
  const base = await listen(server);
  let closing;
  const closeServer = instance => new Promise((resolve, reject) => instance.close(error => error ? reject(error) : resolve()));
  const close = () => closing ??= closeServer(server).then(() => closeServer(backend));
  t.after(close);
  return { close, get: async path => (await fetch(`${base}/api/live/${path}`)).json(), ready: () => fetch(`${base}/api/ready`) };
}

async function eventually(read, accept) {
  let value;
  for (let i = 0; i < 120; i++) {
    value = await read();
    if (accept(value)) return value;
    await delay(25);
  }
  assert.fail(`Unexpected API response: ${JSON.stringify(value)}`);
}

test('a restart serves the approved trip and overnight departures while its version check waits', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-restart-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let hold = false;
  const provider = createServer((request, response) => {
    if (hold) return;
    response.writeHead(200, { ETag: '"first"' }).end(archive('Citybound'));
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const original = await preparedApi(t, directory, source);
  const result = await eventually(() => original.get(trip), value => value.status === 'available');
  assert.equal(result.destination, 'Citybound');
  assert.deepEqual(result.geometry.coordinates, [[144.967, -37.818], [144.99, -37.82]]);
  await original.close();

  hold = true;
  const restarted = await preparedApi(t, directory, source);
  assert.equal((await restarted.get(trip)).stops[0].scheduledTime, '2026-11-29T13:15:00.000Z');
  const departures = await restarted.get('departures?mode=metro&stop=11212');
  assert.deepEqual(departures.departures.map(({ time, status }) => [time, status]), [['2026-11-29T13:15:00.000Z', 'scheduled']]);
});

test('the alternate publisher archive restores readiness when the primary timetable is unavailable', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-fallback-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let primaryUnavailable = false;
  let finishDownload;
  const provider = createServer((request, response) => {
    if (request.url === '/primary') {
      if (primaryUnavailable) return response.writeHead(503).end();
      return response.writeHead(200, { ETag: '"primary"' }).end(archive('Citybound'));
    }
    response.writeHead(200, { ETag: '"alternate"' });
    if (request.method === 'HEAD') return response.end();
    finishDownload = () => response.end(archive('Alamein'));
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const options = { fallbackUrl: `${source}/alternate`, maxCheckAgeMs: 10 };
  const original = await preparedApi(t, directory, `${source}/primary`, options, { now: () => now - 1000 });
  await eventually(() => original.get(trip), value => value.destination === 'Citybound');
  await original.close();

  primaryUnavailable = true;
  const positions = gtfs.transit_realtime.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0', timestamp: now / 1000 },
  }).finish();
  const api = await preparedApi(t, directory, `${source}/primary`, options, {
    env: { TRANSPORT_VICTORIA_KEY: 'fixture', ATLAS_DATA_DIR: directory },
    fetchImpl: async () => new Response(positions),
  });
  const waiting = await api.ready();
  assert.equal(waiting.status, 503);
  assert.equal((await waiting.json()).reason, 'timetable');
  assert.equal((await api.get(trip)).destination, 'Citybound');
  await eventually(() => api.get('diagnostics'), () => Boolean(finishDownload));
  finishDownload();

  await eventually(() => api.ready(), response => response.status === 200);
  assert.equal((await api.get(trip)).destination, 'Alamein');
});

test('offline rollback restores the previous timetable while readiness still requires the latest release', async t => {
  const data = await mkdtemp(join(tmpdir(), 'melb-timetable-rollback-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const directory = join(data, 'timetable');
  let release = 'Citybound';
  let offline = false;
  const provider = createServer((request, response) => {
    if (offline) return response.writeHead(503).end();
    response.writeHead(200, { ETag: `"${release}"` }).end(request.method === 'HEAD' ? undefined : archive(release));
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const original = await preparedApi(t, directory, source, { checkIntervalMs: 50 });
  await eventually(() => original.get(trip), value => value.destination === 'Citybound');
  const first = (await original.get('diagnostics')).timetable;
  release = 'Alamein';
  await eventually(() => original.get(trip), value => value.destination === 'Alamein');
  const latest = (await original.get('diagnostics')).timetable;
  await original.close();

  offline = true;
  await run(process.execPath, ['scripts/rollback-timetable.mjs'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, ATLAS_DATA_DIR: data },
  });
  const restored = await preparedApi(t, directory, source, {}, {
    env: { TRANSPORT_VICTORIA_KEY: 'fixture', ATLAS_DATA_DIR: data }, fetchImpl: async () => new Response(null, { status: 503 }),
  });
  assert.equal((await restored.get(trip)).destination, 'Citybound');
  const status = (await restored.get('diagnostics')).timetable;
  assert.equal(status.activeVersion, first.activeVersion);
  assert.equal(status.latestVersion, latest.activeVersion);
  assert.equal(status.checkedAt, latest.checkedAt);
  assert.equal(status.state, 'newer-release');
  const ready = await restored.ready();
  assert.equal(ready.status, 503);
  assert.equal((await ready.json()).reason, 'timetable');
});

test('a rejected release leaves trips available until a valid replacement is approved', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-rejected-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let release = 'first';
  let badBodySent = false;
  let rejected;
  const retried = new Promise(resolve => { rejected = resolve; });
  const provider = createServer((request, response) => {
    response.writeHead(200, { ETag: `"${release}"` });
    if (request.method === 'HEAD') {
      if (release === 'bad' && badBodySent) rejected();
      response.end();
    } else if (release === 'bad') {
      badBodySent = true;
      response.end(archive('Broken', 'missing-route'));
    } else response.end(archive(release === 'first' ? 'Citybound' : 'Alamein'));
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const api = await preparedApi(t, directory, source, { checkIntervalMs: 50, retryIntervalMs: 50 });
  await eventually(() => api.get(trip), value => value.destination === 'Citybound');
  release = 'bad';
  await Promise.race([retried, delay(3000, null, { ref: false }).then(() => assert.fail('The rejected release was not retried'))]);
  assert.equal((await api.get(trip)).destination, 'Citybound');

  release = 'fixed';
  await eventually(() => api.get(trip), value => value.destination === 'Alamein');
  assert.equal((await api.get(trip)).destination, 'Alamein');
  await api.close();

  const restarted = await preparedApi(t, directory, source);
  assert.equal((await restarted.get(trip)).destination, 'Alamein');
});

test('stopping during a download leaves the approved generation available after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-interrupted-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let release = 'first';
  let started;
  const streaming = new Promise(resolve => { started = resolve; });
  const provider = createServer((request, response) => {
    response.writeHead(200, { ETag: `"${release}"` });
    if (request.method === 'HEAD') response.end();
    else if (release === 'first') response.end(archive('Citybound'));
    else {
      response.write(archive('New destination').subarray(0, 100));
      started();
    }
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const api = await preparedApi(t, directory, source, { checkIntervalMs: 50 });
  await eventually(() => api.get(trip), value => value.destination === 'Citybound');
  release = 'incomplete';
  await Promise.race([streaming, delay(3000, null, { ref: false }).then(() => assert.fail('The new release did not start'))]);
  assert.equal((await api.get(trip)).destination, 'Citybound');
  await api.close();

  const restarted = await preparedApi(t, directory, source);
  assert.equal((await restarted.get(trip)).destination, 'Citybound');
});

function interrupt(response, bytes) {
  response.write(bytes, () => setTimeout(() => response.destroy(), 25).unref());
}

test('a large timetable downloads concurrent ranges and reports progress before the index is ready', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-parallel-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const release = Buffer.from(archive('Parallel trip', 'r1', 16 * 1024 ** 2));
  const etag = '"parallel-release"';
  const ranges = [];
  const provider = createServer((request, response) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (!range) {
      response.writeHead(200, { ETag: etag, 'Accept-Ranges': 'bytes', 'Content-Length': release.length });
      response.flushHeaders();
      return;
    }
    if (request.headers['if-range'] !== etag) return response.writeHead(412).end();
    const [, start, end] = range.map(Number);
    ranges.push({ start, end, response });
    response.writeHead(206, { ETag: etag, 'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${release.length}` });
    response.flushHeaders();
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const api = await preparedApi(t, directory, source, {}, {
    env: { TRANSPORT_VICTORIA_KEY: 'fixture' }, fetchImpl: async () => new Response(null, { status: 503 }),
  });
  const progress = await eventually(async () => (await (await api.ready()).json()).progress, value => value?.phase === 'downloading');
  assert.equal(progress.totalBytes, release.length);
  // The provider withholds every response body until all requests are in flight.
  await eventually(() => ranges.length, count => count === 5);
  ranges.sort((a, b) => a.start - b.start);
  assert.equal(ranges[0].start, 0);
  assert.equal(ranges.at(-1).end, release.length - 1);
  for (const [index, { start, end, response }] of ranges.entries()) {
    if (index) assert.equal(start, ranges[index - 1].end + 1);
    response.end(release.subarray(start, end + 1));
  }
  const result = await eventually(() => api.get(trip), value => value.status === 'available');
  assert.equal(result.destination, 'Parallel trip');
});

test('an interrupted schedule download resumes the same release before its trip becomes available', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-resumed-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const release = Buffer.from(archive('Resumed trip'));
  const etag = '"resumable-release"';
  const partial = Math.floor(release.length / 3);
  let initial = true;
  const provider = createServer((request, response) => {
    if (initial && !request.headers.range) {
      initial = false;
      response.writeHead(200, { ETag: etag, 'Content-Length': release.length });
      interrupt(response, release.subarray(0, partial));
      return;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const offset = Number(range?.[1]);
    if (request.headers['if-range'] !== etag || ![partial, partial * 2].includes(offset) ||
        (range[2] && Number(range[2]) !== release.length - 1)) {
      response.writeHead(412).end();
      return;
    }
    response.writeHead(206, { ETag: etag, 'Content-Length': release.length - offset,
      'Content-Range': `bytes ${offset}-${release.length - 1}/${release.length}` });
    if (offset === partial) interrupt(response, release.subarray(offset, partial * 2));
    else response.end(release.subarray(offset));
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const api = await preparedApi(t, directory, source);
  const result = await eventually(() => api.get(trip), value => value.status === 'available');
  assert.equal(result.destination, 'Resumed trip');
});

test('a resumed download with a changed validator leaves the approved timetable in service', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'melb-timetable-changed-validator-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const active = Buffer.from(archive('Citybound'));
  const candidate = Buffer.from(archive('Unapproved trip'));
  const partial = Math.floor(candidate.length / 2);
  let requestNewRelease = false;
  let resumed = false;
  let retry;
  const nextCheck = new Promise(resolve => { retry = resolve; });
  const provider = createServer((request, response) => {
    if (resumed && request.method === 'HEAD') {
      retry();
      return;
    }
    if (!requestNewRelease) {
      response.writeHead(200, { ETag: '"active"', 'Content-Length': active.length }).end(active);
    } else if (request.method === 'HEAD') {
      response.writeHead(200, { ETag: '"candidate"', 'Content-Length': candidate.length }).end();
    } else if (request.headers.range) {
      resumed = true;
      response.writeHead(206, { ETag: '"unexpected-release"', 'Content-Length': candidate.length - partial,
        'Content-Range': `bytes ${partial}-${candidate.length - 1}/${candidate.length}` });
      response.end(candidate.subarray(partial));
    } else {
      response.writeHead(200, { ETag: '"candidate"', 'Content-Length': candidate.length });
      interrupt(response, candidate.subarray(0, partial));
    }
  });
  const source = await listen(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const api = await preparedApi(t, directory, source, { checkIntervalMs: 50, retryIntervalMs: 50 });
  await eventually(() => api.get(trip), value => value.destination === 'Citybound');
  requestNewRelease = true;
  await Promise.race([nextCheck, delay(3000, null, { ref: false }).then(() => assert.fail('The resumed download was not checked again'))]);
  assert.equal((await api.get(trip)).destination, 'Citybound');
});
