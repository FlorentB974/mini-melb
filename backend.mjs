import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import { runServer } from './http-server.mjs';
import { createMetroLive } from './live/service.mjs';

function getPublicOrigin(value) {
  if (!value) return null;
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== value) {
    throw new Error('ATLAS_PUBLIC_ORIGIN must be an HTTPS origin without a path');
  }
  return url.origin;
}

export function createBackendServer({ env = process.env, ...options } = {}) {
  const publicOrigin = getPublicOrigin(env.ATLAS_PUBLIC_ORIGIN);
  const metroLive = createMetroLive({ ...options, env });
  const timings = { responses: 0, totalMs: 0, latestMs: null };
  const server = createServer((request, response) => {
    void serve(request, response, metroLive, timings, publicOrigin).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end('Source unavailable');
    });
  });
  let stopped = Promise.resolve();
  server.once('listening', metroLive.start);
  server.once('close', () => { stopped = metroLive.stop(); });
  // Include the timetable worker and checkpoint writes in the close callback.
  const close = server.close.bind(server);
  server.close = callback => close(error => {
    void stopped.then(() => callback?.(error), error => callback?.(error));
  });
  return server;
}

async function serve(request, response, metroLive, timings, publicOrigin) {
  let url, pathname;
  try {
    url = new URL(request.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end('Invalid request');
    return;
  }
  const apiRoute = pathname === '/api/ready' || pathname.startsWith('/api/live/');
  const diagnostics = pathname === '/api/live/diagnostics';
  if (publicOrigin && apiRoute) {
    response.setHeader('Cache-Control', 'no-store');
    if (diagnostics) {
      response.writeHead(404).end('API route unavailable');
      return;
    }
    response.setHeader('Vary', 'Origin');
    if (request.headers.origin !== publicOrigin) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    response.setHeader('Access-Control-Allow-Origin', publicOrigin);
    response.setHeader('Access-Control-Expose-Headers', 'Retry-After');
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (pathname === '/_health') {
    response.writeHead(200, { 'Cache-Control': 'no-store' }).end('OK');
    return;
  }
  if (apiRoute) {
    if (!diagnostics) {
      const started = performance.now();
      response.once('finish', () => {
        timings.latestMs = performance.now() - started;
        timings.totalMs += timings.latestMs;
        timings.responses++;
      });
    }
    const result = pathname === '/api/ready' ? metroLive.readiness()
      : await metroLive.handle(pathname.slice('/api/live/'.length), url.searchParams);
    if (diagnostics) result.body.api = {
      responses: timings.responses,
      latestResponseMs: timings.latestMs == null ? null : Math.round(timings.latestMs),
      meanResponseMs: timings.responses ? Math.round(timings.totalMs / timings.responses) : null,
    };
    response.writeHead(result.code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', ...(result.headers ?? {}) }).end(request.method === 'HEAD' ? undefined : JSON.stringify(result.body));
    return;
  }
  response.writeHead(404).end('API route unavailable');
}

if (import.meta.main) {
  try {
    const localEnv = await readFile(new URL('./.env', import.meta.url));
    dotenv.populate(process.env, dotenv.parse(localEnv));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const port = Number(process.env.ATLAS_BACKEND_PORT ?? 4174);
  const host = process.env.ATLAS_BACKEND_HOST ?? '127.0.0.1';
  const server = createBackendServer();
  runServer(server, { host, port }, 'Mini Melb API');
}
