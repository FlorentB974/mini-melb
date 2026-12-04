import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildWeb } from './build-web.mjs';
import { createWebServer } from '../web.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function capture(page, name) {
  const directory = process.env.LOADING_REPLAY_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name) });
}

const waiting = reason => [503, { status: 'waiting', reason, retryAfterSeconds: 1 }];
const preparing = progress => [503, { ...waiting('timetable')[1], progress }];
const transitSwitches = /^Toggle Live (buses|metro trains|trams|V\/Line trains)$/;
const busesRow = '[data-layer="buses"]';

function json(response, [status, body]) {
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...(status === 503 ? { 'retry-after': '1' } : {}),
  });
  response.end(JSON.stringify(body));
}

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function replay(t, backend, browserOptions) {
  const root = await mkdtemp(join(tmpdir(), 'melb-loading-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await buildWeb(root);
  const backendUrl = await listen(t, createServer(backend));
  const origin = await listen(t, createWebServer({ root, backendUrl }));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage(browserOptions);
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(12_000);
  await page.route('https://data.melbourne.vic.gov.au/**', route => route.fulfill({ status: 503 }));
  await page.route('https://tiles.openfreemap.org/**', route => {
    if (new URL(route.request().url()).pathname === '/planet') {
      return route.fulfill({ json: { tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf'] } });
    }
    return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' });
  });
  return { page, origin };
}

test('the map opens before readiness and each public transport switch shows timetable download progress', async t => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  t.after(() => release(waiting('timetable')));
  let result = blocked;
  const { page, origin } = await replay(t, async (request, response) => {
    if (request.url === '/api/ready') json(response, await result);
    else json(response, [404, {}]);
  }, { viewport: { width: 1440, height: 900 } });
  const readiness = page.waitForRequest('**/api/ready');
  await page.goto(origin);
  await readiness;
  const zoom = page.getByRole('button', { name: 'Zoom in' });
  await zoom.click();
  const map = await page.locator('.maplibregl-canvas').elementHandle();
  const paint = await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime);
  t.diagnostic(`Map page first contentful paint: ${Math.round(await paint.jsonValue())} ms`);
  await paint.dispose();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  const switches = page.getByRole('button', { name: transitSwitches });
  await switches.first().waitFor();
  assert.equal(await switches.count(), 4);
  assert.ok((await Promise.all((await switches.all()).map(toggle => toggle.isDisabled()))).every(Boolean));
  const weather = page.getByRole('button', { name: 'Toggle Weather forecast', exact: true });
  await weather.click();
  assert.equal(await weather.getAttribute('aria-pressed'), 'true');

  result = preparing({ phase: 'downloading', receivedBytes: 92_000_000, totalBytes: 294_000_000 });
  release(result);
  const buses = page.locator(busesRow);
  await buses.locator('.timetable-status').filter({ hasText: 'Downloading timetable · 92 of 294 MB' }).waitFor();
  const indicator = buses.getByRole('progressbar');
  assert.equal(await indicator.getAttribute('aria-valuenow'), '31');
  assert.match(await indicator.getAttribute('aria-valuetext'), /92 of 294 MB/);
  assert.ok(await indicator.evaluate(element => element.nextElementSibling?.matches('.switch')));
  assert.equal(await page.getByRole('progressbar').count(), 4);
  await switches.first().scrollIntoViewIfNeeded();
  await capture(page, 'timetable-download-desktop.png');
  await zoom.click();

  result = waiting('transport');
  await indicator.waitFor({ state: 'hidden' });
  assert.ok((await Promise.all((await switches.all()).map(toggle => toggle.isEnabled()))).every(Boolean));
  assert.equal(await weather.getAttribute('aria-pressed'), 'true');
  assert.ok(await map.evaluate(element => element.isConnected));
});

const ready = [200, { status: 'ready', validForMs: 1600 }];
const noVehicles = [200, { status: 'empty', collection: { type: 'FeatureCollection', features: [] } }];

test('a timetable retry pauses active transit while the map and saved toggle stay available', async t => {
  let holdVehicles = true;
  let pendingVehicle;
  let result = ready;
  const { page, origin } = await replay(t, async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/api/ready') json(response, await result);
    else if (path === '/api/live/buses') {
      if (!holdVehicles) json(response, noVehicles);
      else pendingVehicle = response;
    } else json(response, [404, {}]);
  });
  t.after(() => pendingVehicle?.destroy());
  await page.goto(origin);
  await page.locator('#scene-toggle:enabled').waitFor();
  const map = await page.locator('.maplibregl-canvas').elementHandle();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  await page.getByRole('searchbox').fill('Live buses');
  const buses = page.getByRole('button', { name: 'Toggle Live buses' });
  const vehicleRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/live/buses');
  await buses.click();
  await vehicleRequest;
  const aborted = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === '/api/live/buses');
  result = preparing({ phase: 'retrying' });
  await page.locator(busesRow).locator('.timetable-status').filter({ hasText: 'Timetable paused · retrying' }).waitFor();
  await aborted;
  assert.ok(await buses.isDisabled());
  assert.equal(await buses.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  assert.ok(await map.evaluate(element => element.isConnected));

  holdVehicles = false;
  result = ready;
  await page.locator(`${busesRow} .switch:enabled`).waitFor();
  assert.equal(await buses.getAttribute('aria-pressed'), 'true');
  assert.ok(await map.evaluate(element => element.isConnected));
  const resumed = page.getByRole('button', { name: 'Source status for Live buses' });
  await resumed.hover();
  await page.getByRole('tooltip').filter({ hasText: 'No reports in view' }).waitFor();
});

const cityCentre = [144.9675, -37.813];
const secondFix = [144.96763, -37.813];

function bus(observed, prior = false) {
  return [200, {
    status: 'current', latest: new Date(observed).toISOString(),
    collection: { type: 'FeatureCollection', features: [{
      type: 'Feature', id: 'replay-bus', geometry: { type: 'Point', coordinates: prior ? secondFix : cityCentre },
      properties: {
        route: '905', destination: 'Doncaster', atlasTripId: 'replay-trip',
        atlasStatus: 'current', atlasObserved: new Date(observed).toISOString(),
        atlasStopped: true, atlasBearing: 270,
        ...(prior ? { atlasPreviousFix: { coordinates: cityCentre, observed: observed - 5000 } } : {}),
      },
    }] },
  }];
}

function trip() {
  const now = Date.now();
  return [200, {
    status: 'available', route: '905', destination: 'Doncaster',
    observationTime: new Date(now).toISOString(),
    stops: [{
      id: 'next-stop', sequence: 1, name: 'Parliament Station',
      time: new Date(now + 60_000).toISOString(), status: 'scheduled',
    }],
  }];
}

async function drag(page, from, to) {
  await page.mouse.move(from, 300);
  await page.mouse.down();
  await page.mouse.move(to, 300, { steps: 10 });
  // Let the drag settle so click coordinates remain deterministic without fling inertia.
  await new Promise(resolve => setTimeout(resolve, 180));
  await page.mouse.up();
}

async function iconCentre(page, painted = true) {
  const handle = await page.waitForFunction(wantsIcon => {
    const canvas = document.querySelector('.vehicle-icons');
    if (!canvas) return false;
    const y = Math.round(canvas.height / 2);
    const { data } = canvas.getContext('2d').getImageData(0, y, canvas.width, 1);
    const left = data.findIndex((alpha, index) => index % 4 === 3 && alpha > 64);
    if (left === -1) return !wantsIcon;
    if (!wantsIcon) return false;
    const right = data.findLastIndex((alpha, index) => index % 4 === 3 && alpha > 64);
    return (left + right - 6) / 8 * canvas.clientWidth / canvas.width;
  }, painted);
  const x = await handle.jsonValue();
  await handle.dispose();
  return x;
}

test('the padded vehicle view retains markers during a pan and preserves the selected trip outside the view', async t => {
  let mode = 'icon';
  let readiness = ready;
  let held;
  const fixes = Date.now() - 6000;
  const { page, origin } = await replay(t, (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/ready') json(response, readiness);
    else if (url.pathname === '/api/live/trip') json(response, trip());
    else if (url.pathname === '/api/live/buses') {
      if (mode === 'hold') held = response;
      else if (mode === 'empty') json(response, noVehicles);
      else json(response, bus(fixes + (mode === 'model' ? 5000 : 0), mode === 'model'));
    } else json(response, [404, {}]);
  }, { viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  const busesRequested = () => page.waitForRequest(request => new URL(request.url()).pathname === '/api/live/buses');
  let firstReadyAt;
  page.on('response', response => {
    if (response.status() === 200 && new URL(response.url()).pathname === '/api/ready') firstReadyAt ??= performance.now();
  });
  await page.goto(origin);
  await page.locator('#scene-toggle:enabled').waitFor();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  await page.getByRole('searchbox').fill('Live buses');
  const firstRequest = busesRequested();
  await page.getByRole('button', { name: 'Toggle Live buses' }).click();
  const firstSnapshot = await firstRequest;
  const bbox = new URL(firstSnapshot.url()).searchParams.get('bbox');
  assert.ok(bbox, 'the transport API request includes a bounding box');
  const [west, south, east, north] = bbox.split(',').map(Number);
  const halfVisibleWidth = 600 * 360 / (512 * 2 ** 17.55);
  assert.ok(west < cityCentre[0] - halfVisibleWidth && east > cityCentre[0] + halfVisibleWidth);
  assert.ok(south < cityCentre[1] && north > cityCentre[1]);
  await firstSnapshot.response();
  const firstSnapshotAt = performance.now();
  const firstIcon = await iconCentre(page);
  const firstIconAt = performance.now();
  t.diagnostic(`Readiness to the first vehicle icon including zoom and layer selection: ${Math.round(firstIconAt - firstReadyAt)} ms`);
  t.diagnostic(`First vehicle snapshot to the first icon: ${Math.round(firstIconAt - firstSnapshotAt)} ms`);
  await page.mouse.click(firstIcon, 450);
  await page.getByText('Towards Doncaster').waitFor();
  const stop = page.getByText('Parliament Station', { exact: true });
  await stop.first().waitFor();

  mode = 'hold';
  const pan = busesRequested();
  await drag(page, 750, 600);
  await pan;
  const pannedIcon = await iconCentre(page);
  assert.ok(pannedIcon > 400 && pannedIcon < 500, 'the previous marker remains visible at its panned position');
  mode = 'icon';
  json(held, bus(fixes));

  mode = 'model';
  const modelRequest = busesRequested();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const modelSnapshot = await modelRequest;
  await modelSnapshot.response();
  const modelSnapshotAt = performance.now();
  await iconCentre(page, false);
  t.diagnostic(`Second vehicle snapshot to the icon-to-model transition: ${Math.round(performance.now() - modelSnapshotAt)} ms`);
  await stop.first().waitFor();
  await page.getByRole('button', { name: 'Close details' }).click();
  const eastwards = (secondFix[0] - cityCentre[0]) * 600 / halfVisibleWidth;
  await page.mouse.click(pannedIcon + eastwards, 450);
  await page.getByText('Towards Doncaster').waitFor();
  const panelTimetable = page.getByText('Full timetable (1 stops)', { exact: true });
  await panelTimetable.click();

  readiness = waiting('timetable');
  await page.locator(`${busesRow} .switch:disabled`).waitFor();
  const reloaded = busesRequested();
  readiness = ready;
  const reloadedRequest = await reloaded;
  assert.equal(new URL(reloadedRequest.url()).searchParams.get('bbox'), new URL(modelSnapshot.url()).searchParams.get('bbox'));
  await page.getByText('Towards Doncaster').waitFor();
  assert.equal(await panelTimetable.evaluate(summary => summary.parentElement.open), true);

  mode = 'empty';
  const awayRequest = busesRequested();
  await drag(page, 1060, 410);
  await (await awayRequest).response();
  await page.getByRole('button', { name: 'Source status for Live buses' }).hover();
  await page.getByRole('tooltip').filter({ hasText: 'No reports in view' }).waitFor();
  await page.getByText('Towards Doncaster').waitFor();
  await stop.first().waitFor();
  assert.equal(await page.getByText('No current report for this feature').count(), 0);
});

test('the mobile map remains available while a reduced-motion row shows timetable indexing', async t => {
  let result = preparing({ phase: 'indexing' });
  const { page, origin } = await replay(t, (request, response) => {
    if (request.url === '/api/ready') json(response, result);
    else json(response, [404, {}]);
  },
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await page.goto(origin);
  await page.getByRole('button', { name: 'Zoom in' }).waitFor();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  await page.getByRole('searchbox').fill('Live buses');
  const row = page.locator(busesRow);
  const visibleStatus = row.locator('.timetable-status').filter({ hasText: 'Indexing timetable' });
  await visibleStatus.waitFor();
  const spinner = row.getByRole('progressbar');
  assert.equal(await spinner.getAttribute('data-indeterminate'), 'true');
  assert.equal(await spinner.getAttribute('aria-valuenow'), null);
  assert.equal(await spinner.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
  assert.ok(await row.getByRole('button', { name: 'Toggle Live buses' }).isDisabled());
  const box = await visibleStatus.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390);
  await capture(page, 'timetable-indexing-mobile.png');

  result = [503, { status: 'unavailable', reason: 'backend-unavailable', retryAfterSeconds: 1 }];
  await row.locator('.timetable-status').filter({ hasText: /unavailable|reconnecting/i }).waitFor();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
});

test('a delayed bus report keeps its settled position when panning out and back', async t => {
  let reportInView = true;
  const observed = Date.now() - 60_000;
  const snapshot = bus(observed, true);
  const properties = snapshot[1].collection.features[0].properties;
  properties.atlasStopped = false;
  properties.atlasSpeed = 8;
  const { page, origin } = await replay(t, (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/api/ready') json(response, [200, { status: 'ready', validForMs: 120_000 }]);
    else if (path === '/api/live/buses') json(response, reportInView ? snapshot : noVehicles);
    else json(response, [404, {}]);
  }, { viewport: { width: 1200, height: 900 }, reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.goto(origin);
  await page.locator('#scene-toggle:enabled').waitFor();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Live view', exact: true }).click();
  await page.getByRole('searchbox').fill('Live buses');
  await page.getByRole('button', { name: 'Toggle Live buses' }).click();
  const first = await iconCentre(page);
  await page.clock.fastForward(12_000);
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/live/buses');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await refreshed;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const settled = await iconCentre(page);
  assert.ok(settled > first + 12, `first projection at ${first}, settled at ${settled}`);

  const busesRequested = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/live/buses');
  reportInView = false;
  const away = busesRequested();
  await drag(page, 1070, 400);
  await away;
  await iconCentre(page, false);

  reportInView = true;
  const back = busesRequested();
  await drag(page, 400, 1070);
  await back;
  const returned = await iconCentre(page);
  assert.ok(Math.abs(returned - settled) < 8, `settled at ${settled}, returned at ${returned}`);
});
