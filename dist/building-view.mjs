import { readJsonAttachment } from './attachments.mjs';
import { cityBuildingFeature } from './building-data.mjs';
import { addProtocol } from './vendor/maplibre-gl.mjs';
import { Protocol } from './vendor/pmtiles.mjs';

const buildingLayerIds = ['mini-melb-osm-3d', 'mini-melb-metro-3d', 'mini-melb-metro-parts-3d',
  'mini-melb-city-3d', 'mini-melb-recent-city-3d'];

const citySource = 'city-buildings';
const recentSource = 'recent-city-buildings';
const metroSource = 'metro-buildings';
const terrainSource = 'mini-melb-terrain';
const cityTiles = new URL('./attachments/buildings/', document.baseURI);
const metroTiles = new URL('melbourne-2026-11-18.pmtiles', cityTiles);
const metroZoom = 14;
const number = name => ['number', ['get', name], 0];
const fill = features => ({ type: 'FeatureCollection', features });
let protocolAdded = false;

function intersects(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

async function readCity(file, signal) {
  const response = await fetch(new URL(file, cityTiles), { signal });
  if (!response.ok) throw new Error(`City building request returned HTTP ${response.status}`);
  return readJsonAttachment(response);
}

function extrusion(id, source, base, top, options = {}) {
  return { id, source, type: 'fill-extrusion', minzoom: 13, ...options,
    paint: { 'fill-extrusion-base': base, 'fill-extrusion-height': top,
      'fill-extrusion-color': ['interpolate', ['linear'], top, 3, '#875d7d', 20, '#a37296', 180, '#ba88a0'],
      'fill-extrusion-vertical-gradient': true } };
}

export function createBuildingView(map, boundary, onTileError) {
  const [osmLayer, metroLayer, partLayer, cityLayer, recentLayer] = buildingLayerIds;
  const outsideCity = ['!', ['within', boundary]];
  const loaded = new Map();
  const pending = new Map();
  const failed = new Set();
  let manifest;
  let manifestRequest;
  let recent;
  let recentRequest;
  let recentFailed = false;
  let enabled = false;
  let paused = false;
  let metroFailed = false;
  let terrainFailed = false;
  let frame;

  function updateStatus() {
    onTileError(enabled && (metroFailed || terrainFailed || recentFailed || failed.size > 0));
  }

  function commitCity() {
    if (frame != null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (enabled) {
        const features = [...loaded.values()].flatMap(tile => tile.features);
        map.getSource(citySource).setData(fill(features.filter(({ properties: { structure_id, base, top } }) =>
          !recent?.displaced.has(JSON.stringify([structure_id, base, top])))));
      }
    });
  }

  function refreshRecent() {
    if (!enabled || paused) return;
    if (recent) {
      map.getSource(recentSource).setData(fill(recent.features));
      return;
    }
    if (recentRequest) return;
    const request = new AbortController();
    recentRequest = request;
    void readCity('recent-completions.json.gz', request.signal).then(result => {
      if (request.signal.aborted) return;
      recent = { features: result.features, displaced: new Set(result.displaced.map(row => JSON.stringify(row))) };
      recentFailed = false;
      map.getSource(recentSource).setData(fill(recent.features));
      commitCity();
    }).catch(() => {
      if (!request.signal.aborted) recentFailed = true;
    }).finally(() => {
      if (recentRequest === request) recentRequest = null;
      if (!request.signal.aborted) updateStatus();
    });
  }

  function refreshCity() {
    if (!enabled || paused) return;
    if (!manifest) {
      if (manifestRequest) return;
      const request = new AbortController();
      manifestRequest = request;
      void readCity('manifest.json', request.signal).then(result => {
        if (!Array.isArray(result?.tiles)) throw new Error('Invalid City building tile index');
        if (request.signal.aborted) return;
        manifest = result;
        failed.delete('manifest');
        refreshCity();
      }).catch(() => {
        if (request.signal.aborted) return;
        failed.add('manifest');
        updateStatus();
      }).finally(() => {
        if (manifestRequest === request) manifestRequest = null;
      });
      return;
    }

    const bounds = map.getBounds();
    const width = (bounds.getEast() - bounds.getWest()) * .14;
    const height = (bounds.getNorth() - bounds.getSouth()) * .14;
    const extent = [bounds.getWest() - width, bounds.getSouth() - height, bounds.getEast() + width, bounds.getNorth() + height];
    const detail = map.getZoom() >= 14.65;
    const desired = new Map(manifest.tiles.filter(tile => intersects(tile.bounds, extent) && (detail || tile.overview))
      .map(tile => [tile.file, detail ? tile.file : tile.overview]));
    for (const key of loaded.keys()) if (!desired.has(key)) {
      loaded.delete(key);
      commitCity();
    }
    for (const [key, request] of pending) if (desired.get(key) !== request.file) {
      request.controller.abort();
      pending.delete(key);
    }
    failed.clear();
    for (const [key, file] of desired) {
      if (loaded.get(key)?.file === file || pending.has(key)) continue;
      const controller = new AbortController();
      const request = { file, controller };
      pending.set(key, request);
      void readCity(file, controller.signal).then(records => {
        if (controller.signal.aborted) return;
        loaded.set(key, { file, features: records.map(cityBuildingFeature) });
        commitCity();
      }).catch(() => {
        if (!controller.signal.aborted) failed.add(key);
      }).finally(() => {
        if (pending.get(key) === request) pending.delete(key);
        if (!controller.signal.aborted) updateStatus();
      });
    }
    updateStatus();
  }

  function onError({ sourceId }) {
    if (sourceId === metroSource && !metroFailed) {
      metroFailed = true;
      map.setLayoutProperty(metroLayer, 'visibility', 'none');
      map.setLayoutProperty(partLayer, 'visibility', 'none');
      map.setLayerZoomRange(osmLayer, 13, 24);
    } else if (sourceId === terrainSource && !terrainFailed) {
      terrainFailed = true;
      map.setTerrain(null);
    } else return;
    updateStatus();
  }

  function show() {
    if (enabled) return;
    enabled = true;
    if (!protocolAdded) {
      addProtocol('pmtiles', new Protocol().tile);
      protocolAdded = true;
    }
    const before = 'water-labels';
    map.addSource(citySource, { type: 'geojson', data: fill([]), maxzoom: 16 });
    map.addSource(recentSource, { type: 'geojson', data: fill([]), maxzoom: 16,
      attribution: 'City of Melbourne <a href="https://data.melbourne.vic.gov.au/explore/dataset/development-activity-monitor/">Development Monitor</a> · <a href="https://data.melbourne.vic.gov.au/explore/dataset/development-activity-model-footprints/">3D model</a>' });
    map.addSource(metroSource, { type: 'vector', url: `pmtiles://${metroTiles.href}`, minzoom: metroZoom, maxzoom: metroZoom,
      attribution: '<a href="https://docs.overturemaps.org/attribution/#buildings">© Overture Maps Foundation and contributors</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>) · <a href="https://doi.org/10.6084/m9.figshare.28906499">3D-GloBFP v3, Che et al. (CC BY 4.0)</a>' });
    map.addSource(terrainSource, { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      encoding: 'terrarium', tileSize: 256, maxzoom: 15,
      attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen · © Commonwealth of Australia (Geoscience Australia) 2017 · USGS · NOAA</a>' });
    const osmBase = ['max', 0, number('render_min_height')];
    const osmTop = ['case', ['>', number('render_height'), osmBase], number('render_height'), ['+', osmBase, 5]];
    map.addLayer(extrusion(osmLayer, 'streets', osmBase, osmTop, {
      'source-layer': 'building', maxzoom: metroZoom,
      filter: ['all', outsideCity, ['!=', ['get', 'hide_3d'], true]],
    }), before);
    for (const [id, layer] of [[metroLayer, 'building'], [partLayer, 'building_part']]) {
      map.addLayer(extrusion(id, metroSource, number('base'), number('top'), {
        'source-layer': layer, minzoom: metroZoom,
      }), before);
    }
    map.addLayer(extrusion(cityLayer, citySource, number('base'), number('top'), { minzoom: 11 }), before);
    map.addLayer(extrusion(recentLayer, recentSource, number('base'), number('top'), { minzoom: 11 }), before);
    map.setLayoutProperty('buildings', 'visibility', 'none');
    map.on('error', onError);
    map.on('moveend', refreshCity);
    map.setTerrain({ source: terrainSource, exaggeration: 1 });
    refreshRecent();
    refreshCity();
  }

  function pause() {
    paused = true;
    manifestRequest?.abort();
    manifestRequest = null;
    recentRequest?.abort();
    recentRequest = null;
    for (const { controller } of pending.values()) controller.abort();
    pending.clear();
  }

  function hide() {
    if (!enabled) return;
    enabled = false;
    pause();
    paused = false;
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
    loaded.clear();
    failed.clear();
    metroFailed = terrainFailed = recentFailed = false;
    map.off('moveend', refreshCity);
    map.off('error', onError);
    map.setTerrain(null);
    for (const id of buildingLayerIds) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [citySource, recentSource, metroSource, terrainSource]) if (map.getSource(id)) map.removeSource(id);
    map.setLayoutProperty('buildings', 'visibility', 'visible');
    updateStatus();
  }

  function pick(point) {
    if (!enabled) return null;
    const [feature] = map.queryRenderedFeatures(point, { layers: buildingLayerIds });
    if (!feature) return null;
    const { base, top, method, name, origin, structure_id, footprint_type, date_captured,
      completion_year, development_key } = feature.properties;
    const osm = feature.layer.id === osmLayer;
    const osmBase = Math.max(0, feature.properties.render_min_height ?? 0);
    const osmTop = feature.properties.render_height;
    return { source: osm ? 'osm-buildings' : feature.source, atlasBuilding: true,
      properties: { name, structure_id, footprint_type, date_captured, atlasBaseHeight: osm ? osmBase : base,
        atlasRoofHeight: osm ? (osmTop > osmBase ? osmTop : osmBase + 5) : top,
        atlasHeightMethod: osm ? 'OpenMapTiles height (may be estimated)' : method, atlasBuildingProvider: origin,
        atlasCompletionYear: completion_year, atlasDevelopmentKey: development_key } };
  }

  return { show, hide, pick, pause, resume() { paused = false; refreshRecent(); refreshCity(); } };
}
