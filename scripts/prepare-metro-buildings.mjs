import { open } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { fromVectorTileJs } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { metroBuildingHeight } from '../dist/building-data.mjs';

const [input, matchFile, output] = process.argv.slice(2);
if (!input || !matchFile || !output) throw new Error('Usage: node scripts/prepare-metro-buildings.mjs overture.pmtiles matches.sqlite new-output.mbtiles');

const matchDb = new DatabaseSync(matchFile, { readOnly: true });
const matches = new Map(matchDb.prepare('SELECT id, omit, height FROM matches').iterate().map(row => [row.id, row]));
matchDb.close();
const zoom = 14;
const width = 2 ** zoom;
const tileX = lon => Math.floor((lon + 180) / 360 * width);
const tileY = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * width);
const layerNames = ['building', 'building_part'];
const round = value => Math.round(value * 10) / 10;

function prepareTile(data) {
  const tile = new VectorTile(new PbfReader(new Uint8Array(data)));
  for (const name of Object.keys(tile.layers)) {
    const layer = tile.layers[name];
    const features = [];
    if (layerNames.includes(name)) for (let i = 0; i < layer.length; i += 1) {
      const feature = layer.feature(i);
      const properties = feature.properties;
      const match = matches.get(properties.id);
      if (match?.omit || properties.is_underground || (name === 'building' && properties.has_parts)) continue;
      const { base, top, method } = metroBuildingHeight(properties.height, properties.num_floors,
        properties.min_height, properties.min_floor, properties.class ?? properties.subtype);
      const source = properties['@height_source'];
      const estimate = method === 'Indicative height' && match?.height > base;
      const heightMethod = method === 'Source height' && source === 'Microsoft ML Buildings' ? 'Estimated from imagery'
        : method === 'Source height' && source ? `${source} height` : estimate ? '3D-GloBFP model estimate' : method;
      const bottom = round(base);
      feature.id = undefined;
      feature.properties = { base: bottom, top: Math.max(round(bottom + .1), round(estimate ? match.height : top)), method: heightMethod,
        name: properties['@name'], origin: properties['@geometry_source'] };
      features.push(feature);
    }
    if (features.length) tile.layers[name] = { name, extent: layer.extent, version: layer.version,
      length: features.length, feature: index => features[index] };
    else delete tile.layers[name];
  }
  return Object.keys(tile.layers).length ? gzipSync(fromVectorTileJs(tile)) : null;
}

const archive = await open(input);
try {
  const pmtiles = new PMTiles({ getKey: () => input, async getBytes(offset, length) {
    const data = new ArrayBuffer(length);
    const { bytesRead } = await archive.read(new Uint8Array(data), 0, length, offset);
    return { data: data.slice(0, bytesRead) };
  } });
  const header = await pmtiles.getHeader();
  if (header.minZoom !== zoom || header.maxZoom !== zoom) throw new Error('Expected a regional zoom 14 extract');
  const db = new DatabaseSync(output);
  try {
    db.exec(`CREATE TABLE metadata (name TEXT, value TEXT);
      CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
      CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);
      BEGIN;`);
    const metadata = db.prepare('INSERT INTO metadata VALUES (?, ?)');
    const bounds = [header.minLon, header.minLat, header.maxLon, header.maxLat];
    const vector_layers = layerNames.map(id => ({ id, minzoom: zoom, maxzoom: zoom,
      fields: { base: 'Number', top: 'Number', method: 'String', name: 'String', origin: 'String' } }));
    for (const [key, value] of Object.entries({ name: 'Greater Melbourne buildings', format: 'pbf', type: 'overlay',
      minzoom: zoom, maxzoom: zoom, bounds: bounds.join(','), json: JSON.stringify({ vector_layers }),
      attribution: 'Overture Maps Foundation and contributors, ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/). Contains data from OpenStreetMap contributors and Microsoft Global ML Building Footprints. Supplementary heights: Che et al., 3D-GloBFP v3, CC BY 4.0 (https://doi.org/10.6084/m9.figshare.28906499), spatially matched.' })) metadata.run(key, String(value));
    const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
    let count = 0;
    for (let x = tileX(bounds[0]); x <= tileX(bounds[2]); x += 1) for (let y = tileY(bounds[3]); y <= tileY(bounds[1]); y += 1) {
      const tile = await pmtiles.getZxy(zoom, x, y);
      if (!tile) continue;
      const data = prepareTile(tile.data);
      if (!data) continue;
      insert.run(zoom, x, width - y - 1, data);
      count += 1;
    }
    if (!count) throw new Error('No Melbourne buildings in the supplied archive');
    db.exec('COMMIT');
    console.log(`Prepared ${count} Melbourne building tiles`);
  } finally {
    db.close();
  }
} finally {
  await archive.close();
}
