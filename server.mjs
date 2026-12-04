import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildWeb } from './scripts/build-web.mjs';

await buildWeb();

const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 5_000).unref();
}

function launch(module, env) {
  const child = fork(fileURLToPath(new URL(module, import.meta.url)), [], { env });
  children.add(child);
  child.once('error', error => {
    console.error(error.message);
    stop(1);
  });
  child.once('exit', code => {
    children.delete(child);
    if (!stopping) stop(code || 1);
  });
  return child;
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

const backend = launch('./backend.mjs', {
  ...process.env,
  ATLAS_BACKEND_HOST: '127.0.0.1',
  ATLAS_BACKEND_PORT: process.env.ATLAS_BACKEND_PORT ?? '0',
});
backend.once('message', ({ port }) => {
  if (stopping) return;
  const webEnv = { ...process.env, ATLAS_BACKEND_URL: `http://127.0.0.1:${port}` };
  for (const key of ['TRANSPORT_VICTORIA_KEY', 'EPA_VICTORIA_KEY', 'ADSB_LOL_KEY']) delete webEnv[key];
  launch('./web.mjs', webEnv);
});
