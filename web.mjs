import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { createServer, request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { runServer } from './http-server.mjs';

const defaultRoot = new URL('./web-dist/', import.meta.url);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'], ['.geojson', 'application/geo+json'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.woff2', 'font/woff2'], ['.txt', 'text/plain; charset=utf-8'], ['.pmtiles', 'application/vnd.pmtiles'],
]);
const apiHeaders = ['content-type', 'cache-control', 'retry-after', 'content-length', 'content-encoding', 'x-content-type-options'];

function archiveRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

function proxyApi(request, response, url, backend) {
  const transport = backend.protocol === 'https:' ? requestHttps : requestHttp;
  const upstream = transport(backend, { method: request.method, path: `${url.pathname}${url.search}` }, upstreamResponse => {
    const headers = Object.fromEntries(apiHeaders.filter(name => upstreamResponse.headers[name] !== undefined)
      .map(name => [name, upstreamResponse.headers[name]]));
    response.writeHead(upstreamResponse.statusCode, headers);
    void pipeline(upstreamResponse, response).catch(() => {});
  });
  response.once('close', () => {
    if (!response.writableFinished) upstream.destroy();
  });
  upstream.setTimeout(30_000, () => upstream.destroy());
  upstream.on('error', () => {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Retry-After': '2', 'X-Content-Type-Options': 'nosniff' }).end(request.method === 'HEAD' ? undefined :
      JSON.stringify({ status: 'unavailable', reason: 'backend-unavailable', retryAfterSeconds: 2 }));
  });
  upstream.end();
}

async function serve(request, response, root, backend) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let url, pathname;
  try {
    url = new URL(request.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end('Invalid request');
    return;
  }
  if (pathname === '/_health') {
    response.writeHead(200, { 'Cache-Control': 'no-store' }).end('OK');
    return;
  }
  if (pathname === '/api/ready' || pathname.startsWith('/api/live/')) {
    proxyApi(request, response, url, backend);
    return;
  }
  const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  const opened = file.startsWith(root + sep) ? await open(file).catch(() => null) : null;
  if (!opened) {
    response.writeHead(404).end('File unavailable');
    return;
  }
  try {
    const info = await opened.stat();
    if (!info.isFile()) {
      response.writeHead(404).end('File unavailable');
      return;
    }
    const html = file.endsWith('.html') ? await opened.readFile() : null;
    const archive = file.endsWith('.pmtiles');
    const etag = html ? `"${createHash('sha256').update(html).digest('hex')}"`
      : archive ? `"${info.ino}-${info.size}-${info.mtimeMs}"` : null;
    if (etag && request.headers['if-none-match']?.split(',').some(value => {
      const tag = value.trim().replace(/^W\//, '');
      return tag === etag || tag === '*';
    })) {
      response.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }).end();
      return;
    }
    const range = archive && request.method === 'GET' &&
      (!request.headers['if-range'] || request.headers['if-range'] === etag)
      ? archiveRange(request.headers.range, info.size) : undefined;
    if (range === null) {
      response.writeHead(416, { 'Content-Range': `bytes */${info.size}`, 'Accept-Ranges': 'bytes', ETag: etag }).end();
      return;
    }
    const compressed = file.endsWith('.json.gz');
    const immutable = /^\/assets\/[a-f0-9]{64}\//.test(pathname);
    response.writeHead(range ? 206 : 200, {
      'Content-Type': compressed ? 'application/json' : contentTypes.get(extname(file)) ?? 'application/octet-stream',
      'Content-Length': range ? range.end - range.start + 1 : (html?.length ?? info.size),
      ...(archive ? { 'Accept-Ranges': 'bytes' } : {}),
      ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${info.size}` } : {}),
      ...(etag ? { ETag: etag } : {}),
      ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else if (html) response.end(html);
    else await pipeline(opened.createReadStream(range), response);
  } finally {
    await opened.close();
  }
}

export function createWebServer({ backendUrl = 'http://127.0.0.1:4174', root = defaultRoot } = {}) {
  const path = resolve(root instanceof URL ? fileURLToPath(root) : root);
  const backend = new URL(backendUrl);
  if (!['http:', 'https:'].includes(backend.protocol)) throw new Error('ATLAS_BACKEND_URL must be an HTTP URL');
  return createServer((request, response) => {
    void serve(request, response, path, backend).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end('Source unavailable');
    });
  });
}

if (import.meta.main) {
  const server = createWebServer({ backendUrl: process.env.ATLAS_BACKEND_URL, root: process.env.ATLAS_WEB_ROOT });
  const port = Number(process.env.ATLAS_PORT ?? 4173);
  const host = process.env.ATLAS_HOST ?? '127.0.0.1';
  runServer(server, { host, port }, 'Mini Melb');
}
