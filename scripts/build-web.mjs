import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configurePublicApiOrigin } from './configure-public-api.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const shared = join(root, 'shared');
const dependencies = join(root, 'node_modules');
const artifact = join(root, 'web-dist');

const vendor = [
  ['maplibre-gl/dist/maplibre-gl.mjs', 'maplibre-gl.mjs'],
  ['maplibre-gl/dist/maplibre-gl-worker.mjs', 'maplibre-gl-worker.mjs'],
  ['maplibre-gl/dist/maplibre-gl.css', 'maplibre-gl.css'],
  ['maplibre-gl/LICENSE.txt', 'maplibre-gl-LICENSE.txt'],
  ['@turf/turf/turf.min.js', 'turf.min.js'],
  ['@turf/turf/LICENSE', 'turf-LICENSE.txt'],
  ['three/build/three.core.js', 'three/build/three.core.js'],
  ['three/build/three.module.js', 'three/build/three.module.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/examples/jsm/utils/BufferGeometryUtils.js'],
  ['three/LICENSE', 'three/LICENSE.txt'],
  ['pmtiles/dist/esm/index.js', 'pmtiles.mjs'],
  ['fflate/esm/browser.js', 'fflate.mjs'],
  ['fflate/LICENSE', 'fflate-LICENSE.txt'],
];

async function filenames(directory, extension) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries.filter(entry => entry.isFile() && extension.test(entry.name)).map(entry => entry.name).sort();
}

async function write(path, operation) {
  await mkdir(dirname(path), { recursive: true });
  await operation(path);
}

async function copyAttachments(source, destination) {
  const directory = join(source, 'attachments');
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  const files = entries.filter(entry => entry.isFile() && /\.(?:geojson|json(?:\.gz)?|png|pmtiles)$/.test(entry.name));
  await Promise.all(files.map(entry => {
    const input = join(entry.parentPath, entry.name);
    const path = join(destination, relative(source, input));
    return write(path, output => copyFile(input, output));
  }));
  await copyFile(join(shared, 'transport-stops.json.gz'), join(destination, 'attachments', 'metro', 'transport.json.gz'));
}

export async function buildWeb(output = artifact, { source = join(root, 'dist'), apiOrigin = '' } = {}) {
  const template = await readFile(join(source, 'index.html'), 'utf8');
  const page = configurePublicApiOrigin(template, apiOrigin);
  const files = new Map();
  for (const name of await filenames(source, /\.(?:mjs|css)$/)) files.set(`map/${name}`, join(source, name));
  for (const name of await filenames(join(source, 'fonts'), /\.(?:woff2|txt)$/)) files.set(`map/fonts/${name}`, join(source, 'fonts', name));
  for (const name of await filenames(shared, /\.mjs$/)) files.set(`shared/${name}`, join(shared, name));
  for (const [input, path] of vendor) files.set(`map/vendor/${path}`, join(dependencies, input));
  files.set('map/vendor/pmtiles-LICENSE.txt', join(root, 'licenses', 'pmtiles.txt'));

  const paths = [...files.keys()].sort();
  const contents = await Promise.all(paths.map(path => readFile(files.get(path))));
  const hash = createHash('sha256');
  for (const [index, path] of paths.entries()) hash.update(JSON.stringify([path, contents[index].length])).update(contents[index]);
  const fingerprint = hash.digest('hex');
  const assets = `assets/${fingerprint}`;
  const html = page.replace(/"\.\/([\w./-]+)"/g, (match, path) =>
      files.has(`map/${path}`) ? `"./${assets}/map/${path}"` : match);

  await mkdir(dirname(output), { recursive: true });
  const staging = await mkdtemp(`${output}-`);
  try {
    await Promise.all(paths.map((path, index) => write(join(staging, assets, path), file => writeFile(file, contents[index]))));
    await copyAttachments(source, staging);
    await Promise.all(['catalog.json', 'municipal-boundary.geojson'].map(name => copyFile(join(source, name), join(staging, name))));
    await writeFile(join(staging, 'index.html'), html);
    await mkdir(join(output, 'assets'), { recursive: true });
    await rename(join(staging, assets), join(output, assets)).catch(error => {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
    });
    const attachments = await readdir(join(staging, 'attachments'), { withFileTypes: true, recursive: true });
    const publicFiles = attachments.filter(entry => entry.isFile()).map(entry =>
      relative(staging, join(entry.parentPath, entry.name)));
    await Promise.all([...publicFiles, 'catalog.json', 'municipal-boundary.geojson'].map(path =>
      write(join(output, path), destination => rename(join(staging, path), destination))));
    await rename(join(staging, 'index.html'), join(output, 'index.html'));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) await buildWeb(undefined, { apiOrigin: process.env.ATLAS_PUBLIC_API_ORIGIN });
