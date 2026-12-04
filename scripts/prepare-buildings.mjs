import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { BUILDING_SOURCE, buildingTier } from '../dist/building-data.mjs';

const fieldNames = ['geo_shape', 'structure_id', 'footprint_type', 'footprint_min_elevation', 'footprint_max_elevation', 'structure_min_elevation', 'date_captured'];
const source = new URL(`https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/${BUILDING_SOURCE}/exports/geojson`);
source.searchParams.set('select', fieldNames.join(','));
const output = new URL('../dist/attachments/buildings/', import.meta.url);

async function readSource() {
  if (process.argv[2]) return JSON.parse(await readFile(process.argv[2], 'utf8'));
  const response = await fetch(source, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`City export returned HTTP ${response.status}`);
  return response.json();
}

function ringsFor(geometry) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polygons.map(polygon => polygon.map(ring => {
    const points = [];
    for (const [lon, lat] of ring.slice(0, -1)) {
      const point = [Math.round(lon * 1e6), Math.round(lat * 1e6)];
      const previous = points.at(-1);
      if (!previous || point[0] !== previous[0] || point[1] !== previous[1]) points.push(point);
    }
    if (points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) points.pop();
    return points;
  }).filter(ring => ring.length >= 3)).filter(polygon => polygon.length);
}

function boundsOf(polygons) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) for (const ring of polygon) for (const [x, y] of ring) {
    bounds[0] = Math.min(bounds[0], x / 1e6);
    bounds[1] = Math.min(bounds[1], y / 1e6);
    bounds[2] = Math.max(bounds[2], x / 1e6);
    bounds[3] = Math.max(bounds[3], y / 1e6);
  }
  return bounds;
}

function union(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

const collection = await readSource();
if (collection.type !== 'FeatureCollection' || !collection.features.length) throw new Error('Building footprints are unavailable');
const tiles = new Map();
let rendered = 0;
for (const { geometry, properties } of collection.features) {
  const height = buildingTier(properties);
  if (!height) continue;
  const polygons = ringsFor(geometry);
  if (!polygons.length) continue;
  const bounds = boundsOf(polygons);
  const cell = [Math.floor((bounds[0] + bounds[2]) * 50), Math.floor((bounds[1] + bounds[3]) * 50)].join('_');
  const tile = tiles.get(cell) ?? { bounds, records: [], overview: [] };
  tile.bounds = union(tile.bounds, bounds);
  const record = [String(properties.structure_id ?? ''), properties.footprint_type, properties.date_captured, height.base, height.top, polygons];
  tile.records.push(record);
  if (height.top >= 14) tile.overview.push(record);
  tiles.set(cell, tile);
  rendered += 1;
}

await mkdir(output, { recursive: true });
const metadata = [];
for (const [id, { bounds, records, overview }] of tiles) {
  const file = `${id}.json.gz`;
  const overviewFile = `${id}-overview.json.gz`;
  await writeFile(new URL(file, output), gzipSync(JSON.stringify(records)));
  if (overview.length) await writeFile(new URL(overviewFile, output), gzipSync(JSON.stringify(overview)));
  metadata.push({ bounds, file, count: records.length, overview: overview.length ? overviewFile : null });
}
const manifest = {
  datasetId: BUILDING_SOURCE,
  attribution: 'City of Melbourne, CC BY 4.0',
  modified: 'Coordinates rounded and heights expressed above each structure’s ground reference.',
  sourceCount: collection.features.length,
  renderedCount: rendered,
  tiles: metadata,
};
await writeFile(new URL('manifest.json', output), JSON.stringify(manifest) + '\n');
console.log(`${rendered} of ${collection.features.length} footprint tiers in ${metadata.length} tiles`);
