import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBackendServer } from '../backend.mjs';
import { readJsonAttachment } from '../dist/attachments.mjs';
import { buildWeb } from '../scripts/build-web.mjs';
import { createWebServer } from '../web.mjs';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('the built map revalidates HTML and serves its modules, worker, font and map data', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mini-melb-web-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'web-dist');
  await buildWeb(root);
  const origin = await listen(t, createWebServer({ root }));
  const index = await fetch(origin);
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  const etag = index.headers.get('etag');
  assert.ok(etag);
  const html = await index.text();
  const unchanged = await fetch(origin, { headers: { 'If-None-Match': etag } });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  const app = html.match(/\bsrc="([^"\s]+\/atlas\.mjs)"/)?.[1];
  assert.match(app, /^\.\/assets\/[a-f0-9]{64}\//);
  const map = new URL('./', new URL(app, origin));
  for (const [path, mime] of [
    ['atlas.mjs', 'text/javascript'], ['styles.css', 'text/css'], ['vendor/maplibre-gl.mjs', 'text/javascript'],
    ['vendor/maplibre-gl-worker.mjs?v=6.20.0', 'text/javascript'], ['fonts/barlow-condensed-latin-800-italic.woff2', 'font/woff2'],
    ['vendor/pmtiles.mjs', 'text/javascript'],
  ]) {
    const asset = await fetch(new URL(path, map));
    assert.equal(asset.status, 200, path);
    assert.ok(asset.headers.get('content-type').startsWith(mime), path);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable', path);
    assert.ok((await asset.arrayBuffer()).byteLength > 0, path);
  }
  const transport = await fetch(`${origin}/attachments/metro/transport.json.gz`);
  assert.equal(transport.status, 200);
  assert.equal(transport.headers.get('content-encoding'), 'gzip');
  assert.equal(transport.headers.get('cache-control'), 'no-cache');
  assert.equal((await readJsonAttachment(transport)).type, 'FeatureCollection');
  const archive = `${origin}/attachments/buildings/melbourne-2026-11-18.pmtiles`;
  const header = await fetch(archive, { headers: { Range: 'bytes=0-6' } });
  assert.equal(header.status, 206);
  assert.equal(header.headers.get('accept-ranges'), 'bytes');
  assert.match(header.headers.get('content-range'), /^bytes 0-6\/\d+$/);
  assert.equal(await header.text(), 'PMTiles');
  const missing = await fetch(archive, { headers: { Range: 'bytes=999999999999-' } });
  assert.equal(missing.status, 416);
  assert.match(missing.headers.get('content-range'), /^bytes \*\/\d+$/);
  const recent = await fetch(`${origin}/attachments/buildings/recent-completions.json.gz`);
  assert.equal(recent.status, 200);
  const { features } = await readJsonAttachment(recent);
  assert.ok(features.some(({ properties }) => properties.development_key === 'X0015601' && properties.completion_year === 2026));
});

test('the Pages artifact uses project-relative assets and can decode a gzip attachment served as a file', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-melb-pages-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(buildWeb(root, { apiOrigin: 'http://api.example.test' }), /must be an HTTPS origin/);
  await buildWeb(root, { apiOrigin: 'https://api.example.test/' });

  const html = await readFile(join(root, 'index.html'), 'utf8');
  assert.match(html, /name="mini-melb-api-origin" content="https:\/\/api\.example\.test"/);
  const project = new URL('https://example.github.io/mini-melb/');
  for (const path of [
    html.match(/\bsrc="([^"\s]+\/atlas\.mjs)"/)?.[1],
    html.match(/"fflate":"([^"\s]+\/fflate\.mjs)"/)?.[1],
  ]) {
    const asset = new URL(path, project);
    assert.match(asset.pathname, /^\/mini-melb\/assets\/[a-f0-9]{64}\//);
    assert.ok((await readFile(join(root, asset.pathname.slice(project.pathname.length)))).length > 0);
  }
  const bytes = await readFile(join(root, 'attachments', 'metro', 'transport.json.gz'));
  const response = new Response(bytes, { headers: { 'Content-Type': 'application/gzip' } });
  assert.equal((await readJsonAttachment(response)).type, 'FeatureCollection');
});

test('the web entry point stays live and gives same-origin API clients retry guidance when the backend is down', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-melb-fallback-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Mini Melb</title>');
  const unavailable = createServer();
  unavailable.listen(0, '127.0.0.1');
  await once(unavailable, 'listening');
  const backendUrl = `http://127.0.0.1:${unavailable.address().port}`;
  await new Promise(resolve => unavailable.close(resolve));
  const origin = await listen(t, createWebServer({ backendUrl, root }));

  const map = await fetch(origin);
  assert.equal(map.status, 200);
  assert.match(await map.text(), /<title>Mini Melb<\/title>/);
  const health = await fetch(`${origin}/_health`);
  assert.equal(health.status, 200);
  await health.text();
  for (const path of ['/api/ready', '/api/live/trams']) {
    const failure = await fetch(`${origin}${path}`);
    assert.equal(failure.status, 503);
    assert.equal(failure.headers.get('cache-control'), 'no-store');
    assert.equal(failure.headers.get('retry-after'), '2');
    assert.deepEqual(await failure.json(), { status: 'unavailable', reason: 'backend-unavailable', retryAfterSeconds: 2 });
  }
});

test('a rebuild keeps readiness and previously published assets reachable through the same web server', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mini-melb-rebuild-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'web-dist');
  const source = join(directory, 'source');
  await cp(fileURLToPath(new URL('../dist', import.meta.url)), source, { recursive: true });
  await buildWeb(root, { source });
  const backendUrl = await listen(t, createBackendServer({ env: {}, timetable: { directory: join(directory, 'timetable'),
    url: 'http://127.0.0.1:1' } }));
  const origin = await listen(t, createWebServer({ backendUrl, root }));
  const app = html => html.match(/\bsrc="([^"\s]+\/atlas\.mjs)"/)?.[1];
  const previous = app(await (await fetch(origin)).text());
  const previousAsset = await (await fetch(new URL(previous, origin))).text();
  await appendFile(join(source, 'atlas.mjs'), '\n// Second release\n');
  let finished = false;
  const rebuilding = buildWeb(root, { source }).finally(() => { finished = true; });
  try {
    do {
      const [page, ready, oldAsset] = await Promise.all([fetch(origin), fetch(`${origin}/api/ready`), fetch(new URL(previous, origin))]);
      assert.equal(page.status, 200);
      assert.equal(ready.status, 503);
      assert.equal((await ready.json()).reason, 'configuration');
      assert.equal(await oldAsset.text(), previousAsset);
      const currentAsset = await fetch(new URL(app(await page.text()), origin));
      assert.equal(currentAsset.status, 200);
      await currentAsset.text();
    } while (!finished);
  } finally { await rebuilding; }
  const current = app(await (await fetch(origin)).text());
  assert.notEqual(current, previous);
  assert.match(await (await fetch(new URL(current, origin))).text(), /Second release/);
  assert.equal(await (await fetch(new URL(previous, origin))).text(), previousAsset);
});
