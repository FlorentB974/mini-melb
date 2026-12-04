import { addressIndex, matchPermits } from './building-data.mjs';
import { liveFreshness, liveViews, melbourneReadingTime, standardLiveFeed, weightSensorReadings } from './live-data.mjs';

const API = 'https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets';
const PARKING = 'on-street-parking-bay-sensors';
const PEDESTRIANS = 'pedestrian-counting-system-past-hour-counts-per-minute';
const SENSOR_LOCATIONS = 'pedestrian-counting-system-sensor-locations';
const HOURLY_PEDESTRIANS = 'pedestrian-counting-system-monthly-counts-per-hour';
const TRANSPORT_COUNTS = 'transport-activity-counts';
const TRANSPORT_ARCHIVE = 'transport-activity-counts-copy';
const TREE_DENSITY = 'trees-with-species-and-dimensions-urban-forest';
const PERMITS = 'building-permits';
const PERMIT_SAMPLE = 3000;
export const DATASET_PAGE_SIZE = 12;
const RECORD_LIMIT = 3000;
const BLOCKS = 'blocks-for-census-of-land-use-and-employment-clue';
const AREAS = 'small-areas-for-census-of-land-use-and-employment-clue';
const ROADS = 'road-corridors';
const sourceOnlyDatasets = new Set([
  'city-of-melbourne-3d-point-cloud-2018',
  'city-of-melbourne-3d-textured-mesh-photomesh-2018',
  'city-of-melbourne-3d-textured-mesh-photomesh-2020',
]);
const attachmentLayers = {
  'renewals-for-nature-city-of-melbourne-garden-bed-inventory-2024': { file: 'garden-beds', title: 'Garden bed polygons', period: '2024', count: 4345 },
  'digital-surface-model': { file: 'surface-model-tiles', title: 'Digital surface model coverage', count: 63 },
};

const rasterLayers = {
  'thermal-image-2012': [{ title: 'Thermal imagery · 2012', period: '2012', rasters: ['thermal-west', 'thermal-east'] }],
  'rooftops-with-environmental-retrofitting-opportunities-rooftop-project': [
    { title: 'Rooftop potential · solar', rasters: ['roof-solar'] },
    { title: 'Rooftop potential · cool roofs', rasters: ['roof-cool'] },
    { title: 'Rooftop potential · extensive green roofs', rasters: ['roof-extensive'] },
    { title: 'Rooftop potential · intensive green roofs', rasters: ['roof-intensive'] },
  ],
};

const pilotLayers = {
  '2018-aerial-imagery-true-ortho': { id: 'pilot-aerial', title: '2018 aerial imagery · CBD sample' },
  'digital-surface-model': { id: 'pilot-dsm', title: '2018 surface elevation · CBD sample' },
};

const aerialTiles = {
  tiles: ['https://tiles.arcgis.com/tiles/KGdHCCUjGBpOPPac/arcgis/rest/services/Imagery_2018/MapServer/tile/{z}/{y}/{x}'],
  bounds: [144.8953934562, -37.8520619756, 144.9933630721, -37.7738189786],
  opacity: .9,
};

const heatLayers = {
  [PEDESTRIANS]: { title: 'Pedestrian activity', measure: 'Count in the last published hour', maxWeight: 1800 },
  [PARKING]: { title: 'Occupied parking bays', measure: 'Density of recently reporting occupied bays', maxWeight: 1 },
  [TRANSPORT_COUNTS]: { title: 'Transport activity', measure: 'Count of road users in the latest local hour', maxWeight: 1800 },
  [TREE_DENSITY]: { title: 'Tree density', measure: 'Density of mapped trees', maxWeight: 1 },
};

const blockMetrics = {
  'floor-space-by-use-by-block': 'total_floor_space_in_block',
  'floor-space-by-block-by-clue-industry': 'total_floor_space_in_block',
  'floor-space-by-block-by-anzsic': 'total_floor_space_in_block',
  'employment-by-block-by-anzsic': 'total_jobs_in_block',
  'employment-by-block-by-space-use': 'total_jobs_in_block',
  'employment-by-block-by-clue-industry': 'total_jobs_in_block',
  'business-establishments-per-block-by-clue-industry': 'total_establishments_in_block',
  'business-establishments-per-block-by-anzsic': 'total_establishments_in_block',
};

const labels = {
  [PEDESTRIANS]: 'Recent pedestrian activity',
  [HOURLY_PEDESTRIANS]: 'Hourly pedestrian counts',
  [SENSOR_LOCATIONS]: 'Pedestrian sensor locations',
  [PARKING]: 'Parking bay occupancy',
  [TRANSPORT_COUNTS]: 'Hourly transport activity',
  [TRANSPORT_ARCHIVE]: 'Five-minute transport activity',
  [PERMITS]: 'Building permits · recent mapped addresses',
  'trees-with-species-and-dimensions-urban-forest': 'Urban forest trees',
  'bicycle-routes-including-informal-on-road-and-off-road-routes': 'Bicycle routes',
};

const topicOrder = ['Movement', 'Places & services', 'Environment', 'Planning & property', 'City infrastructure', 'Sensors & research'];
export const cityTopics = topicOrder;

function topicFor(themes, id) {
  const theme = (themes ?? []).join(' ').toLowerCase();
  if (id === 'public-toilets') return 'Places & services';
  if (theme.includes('transport')) return 'Movement';
  if (theme.includes('environment')) return 'Environment';
  if (theme.includes('property')) return 'Planning & property';
  if (theme.includes('city council')) return 'City infrastructure';
  if (/people|business|events/.test(theme)) return 'Places & services';
  return 'Sensors & research';
}

const areaJoin = (key, time, metric, annual = false) => ({ base: AREAS, baseKey: 'featurenam', key, time, metric, annual });

function joinsFor(id) {
  if (id in blockMetrics) return { base: BLOCKS, baseKey: 'block_id', key: 'block_id', time: 'census_year', metric: blockMetrics[id], annual: true };
  if (/^.*forecasts?-by-(clue-)?small-area-/.test(id) || /^clue-.*forecasts?-/.test(id)) return areaJoin('geography', 'year');
  if (id === 'residents-profiles-by-clue-small-area') return areaJoin('geography', 'year');
  if (id === 'house-prices-by-small-area-sale-year') return areaJoin('small_area', 'sale_year');
  if (id === 'house-prices-by-small-area-transfer-year') return areaJoin('small_area', 'transfer_year');
  if (/^business-establishments-and-jobs-data-by-business-size-and-(anzsic|clue-industry)$/.test(id)) return areaJoin('clue_small_area', 'census_year', null, true);
  if (id === 'microclimate-sensor-readings') return { base: 'microclimate-sensor-locations', baseKey: 'site_id', key: 'site_id', time: 'local_time', onlyCount: true };
  if (id === 'soil-sensor-readings-historical-data') return { base: 'soil-sensor-locations', baseKey: 'site_id', key: 'site_id', time: 'local_time', onlyCount: true };
  if (id === 'parking-zones-linked-to-street-segments') return { base: ROADS, baseKey: 'seg_id', key: 'segment_id' };
  if (id === 'sign-plates-located-in-each-parking-zone') return { base: ROADS, baseKey: 'seg_id', key: 'parkingzone', bridge: { dataset: 'parking-zones-linked-to-street-segments', baseKey: 'segment_id', key: 'parkingzone' } };
  if (id === 'traffic-count-vehicle-classification-2014-2017') return { base: ROADS, baseKey: 'seg_id', key: 'road_segment' };
  if (id === 'pay-stay-zones-linked-to-street-segments') return { base: ROADS, baseKey: 'seg_id', key: 'street_segment_id' };
  if (['sign-plates-located-in-each-pay-stay-zone', 'pay-stay-parking-restrictions'].includes(id)) return { base: ROADS, baseKey: 'seg_id', key: 'pay_stay_zone', bridge: { dataset: 'pay-stay-zones-linked-to-street-segments', baseKey: 'street_segment_id', key: 'pay_stay_zone' } };
  return null;
}

function plain(text) {
  if (Array.isArray(text)) return text.map(plain).filter(Boolean).join(', ');
  return typeof text === 'string' ? text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() : '';
}

export function formatCatalog(entries) {
  return entries.flatMap(entry => {
    const id = entry.dataset_id;
    if (sourceOnlyDatasets.has(id)) return [];
    const meta = entry.metas?.default ?? {};
    const fields = entry.fields ?? [];
    const shape = fields.find(field => field.type === 'geo_shape');
    const point = fields.find(field => field.type === 'geo_point_2d');
    const spatial = shape ?? point;
    const join = joinsFor(id);
    const attachment = attachmentLayers[id];
    const imagery = rasterLayers[id];
    const pilot = pilotLayers[id];
    const permits = id === PERMITS;
    const coordinates = id === 'super-sunday-bike-count';
    const license = meta.license || '';
    if (!hasReuseTerms(license)) return [];
    if (!attachment && !imagery && !pilot && (!entry.has_records || !(spatial || join || coordinates || permits || id === PEDESTRIANS))) return [];
    const sourceTitle = meta.title || id;
    const cadence = entry.metas?.['data-management']?.['source-data-update-frequency'] || entry.metas?.quality?.['update-frequency'];
    const dated = !/forecast/i.test(sourceTitle) && /\b(?:19\d{2}|20[012]\d)\b/.test(sourceTitle);
    const archive = dated || Boolean(attachment?.period) || /historical|\b(archive|deprecated|decommissioned|retired)\b/i.test(sourceTitle) || id === 'microclimate-sensor-readings' || id === TRANSPORT_ARCHIVE || id.startsWith('house-prices-by-') || id.startsWith('sign-plates-located-in-each-pay-stay') || id.startsWith('pay-stay-');
    const layer = {
      id, title: attachment?.title ?? labels[id] ?? sourceTitle, sourceTitle, topic: topicFor(meta.theme, id),
      description: plain(meta.description).slice(0, 850), license, licenseUrl: meta.license_url,
      attribution: plain(meta.attributions) || 'City of Melbourne', keywords: (meta.keyword ?? []).join(' '),
      processed: meta.data_processed, modified: meta.modified,
      period: attachment?.period ?? (plain(entry.metas?.['melbourne-metadata']?.['time-period-covered']) || (dated ? [...sourceTitle.matchAll(/\b(?:19\d{2}|20[012]\d)\b/g)].map(match => match[0]).join('–') : '')),
      cadence: plain(cadence), archive, count: attachment?.count ?? meta.records_count ?? 0,
      spatialField: spatial?.name, spatialType: spatial?.type, fields, join, attachment, coordinates, permits,
      live: Boolean(standardLiveFeed(id)), liveFeed: standardLiveFeed(id), heat: heatLayers[id],
    };
    if (imagery) return imagery.map(variant => ({
      ...layer, ...variant, id: `${id}--${variant.rasters[0]}`, sourceId: id,
      topic: 'Environment', archive: Boolean(variant.period) || layer.archive,
    }));
    if (!pilot) return [layer, ...liveViews(layer)];
    const derived = { ...layer, ...pilot, pilot: pilot.id, sourceId: id, topic: 'Environment', archive: true, period: 'May 2018', attachment: null };
    if (pilot.id === 'pilot-aerial') return [derived, {
      ...derived, id: 'citywide-aerial-2018', title: '2018 aerial imagery · City coverage',
      pilot: null, rasterTiles: aerialTiles, description: 'The City’s May 2018 true-colour aerial mosaic as published in its tiled imagery service.',
    }];
    return attachment ? [layer, derived] : [derived];
  }).sort((a, b) => a.title.localeCompare(b.title));
}

function hasReuseTerms(license) {
  return /^(?:CC BY(?: \d(?:\.\d)?(?: International| Australia)?)?|CC0(?: 1\.0(?: Universal)?)?|Public Domain(?: Mark)?(?: 1\.0)?)$/i.test(license.trim());
}

function directoryFiles(entry, meta) {
  const files = new Map();
  function add(raw, title, archiveOnly = false) {
    if (typeof raw !== 'string') return;
    try {
      const url = new URL(raw.replaceAll('&amp;', '&'), 'https://data.melbourne.vic.gov.au');
      if (url.protocol !== 'https:' || url.username || url.password) return;
      const archive = /\.(zip|gz|7z|las|laz|jp2|ecw|tif|tiff|slpk|skp|gpkg|geojson|csv|xlsx)$/i.test(url.pathname);
      const cityViewer = url.hostname === 'cityofmelbourne.maps.arcgis.com' && url.pathname.startsWith('/apps/');
      if (!archiveOnly || archive || cityViewer) files.set(url.href, { url: url.href, title: plain(title) || 'Source download' });
    } catch { /* Skip invalid catalog links. */ }
  }
  for (const file of entry.attachments ?? []) add(file.url ?? file.href, file.title);
  for (const match of String(meta.description ?? '').matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    add(match[1] ?? match[2], match[3], true);
  }
  return [...files.values()];
}

export function formatDatasetDirectory(entries, layers) {
  const mapped = new Map();
  for (const layer of layers) {
    const id = layer.sourceId ?? layer.id;
    const views = mapped.get(id) ?? [];
    views.push(layer);
    mapped.set(id, views);
  }
  return entries.map(entry => {
    const meta = entry.metas?.default ?? {};
    const id = entry.dataset_id;
    const files = directoryFiles(entry, meta);
    return {
      id, title: meta.title || id, description: plain(meta.description).slice(0, 1000),
      theme: (meta.theme ?? []).join(', '), keywords: (meta.keyword ?? []).join(' '),
      license: meta.license || '', licenseUrl: meta.license_url, reusable: hasReuseTerms(meta.license || ''),
      hasRecords: Boolean(entry.has_records), count: meta.records_count ?? 0,
      fields: entry.fields ?? [], period: plain(entry.metas?.['melbourne-metadata']?.['time-period-covered']),
      modified: meta.modified, files, layers: mapped.get(id) ?? [],
    };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export function emptyCollection(features = []) {
  return { type: 'FeatureCollection', features };
}

export function heatWeight(layer, properties) {
  if (Number.isFinite(properties.atlasHeatWeight)) return properties.atlasHeatWeight;
  if (layer.id === PEDESTRIANS) return Math.max(0, Number(properties.pedestrians) || 0);
  if (layer.id === PARKING) return !properties.atlasStale && properties.atlasStatus === 'Present' ? 1 : 0;
  if (layer.id === TRANSPORT_COUNTS) {
    return Object.entries(properties).filter(([name]) => name.startsWith('classcounts_'))
      .reduce((sum, [, value]) => sum + Math.max(0, Number(value) || 0), 0);
  }
  return 1;
}

function flattened(feature) {
  const geometry = feature.geometry;
  if (!geometry) return [];
  if (geometry.type !== 'GeometryCollection') return [feature];
  return geometry.geometries.flatMap(child => flattened({ ...feature, geometry: child }));
}

function spatialFilter(layer, bounds) {
  if (!bounds || !layer.spatialField) return null;
  const [west, south, east, north] = bounds.map(value => +value.toFixed(6));
  if (layer.spatialType !== 'geo_shape') return `in_bbox(${layer.spatialField},${south},${west},${north},${east})`;
  const polygon = JSON.stringify({ type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] });
  return `geometry(${layer.spatialField}, GEOM'${polygon}', intersects)`;
}

function asDateLiteral(date) {
  return `date'${new Date(date).toISOString()}'`;
}

function keyOf(value) {
  return value == null ? '' : String(value).trim().toLowerCase();
}

function combine(...where) {
  return where.filter(Boolean).join(' AND ') || undefined;
}

function periodFilter(field, type, value, annual) {
  if (!field || value == null) return null;
  const year = /^(\d{4})/.exec(String(value))?.[1];
  if (year && (annual || type === 'date')) return `year(${field}) = ${year}`;
  if (type === 'text') return `${field} = ${JSON.stringify(String(value))}`;
  return Number.isFinite(Number(value)) ? `${field} = ${Number(value)}` : null;
}

export function createCityLoader({ fetchImpl = fetch, now = () => new Date() } = {}) {
  async function request(path, params = {}, signal) {
    const url = new URL(`${API}${path}`);
    url.search = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== ''));
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`City API responded with HTTP ${response.status}`);
    return response.json();
  }

  async function loadCatalog(signal) {
    try {
      const page = { limit: 100, order_by: 'dataset_id asc' };
      const first = await request('', { ...page, offset: 0 }, signal);
      const offsets = Array.from({ length: Math.ceil(first.total_count / 100) - 1 }, (_, index) => 100 * (index + 1));
      const pages = await Promise.all(offsets.map(offset => request('', { ...page, offset }, signal)));
      const entries = new Map([first, ...pages].flatMap(result => result.results).map(entry => [entry.dataset_id, entry]));
      if (entries.size !== first.total_count || pages.some(result => result.total_count !== first.total_count)) {
        throw new Error('City catalog changed during refresh');
      }
      return buildCatalog([...entries.values()], 'api');
    } catch (error) {
      if (signal?.aborted) throw error;
      const response = await fetchImpl('./catalog.json', { signal });
      if (!response.ok) throw error;
      return buildCatalog(await response.json(), 'snapshot');
    }
  }

  function buildCatalog(entries, source) {
    const layers = formatCatalog(entries);
    return { layers, datasets: formatDatasetDirectory(entries, layers), source };
  }

  function loadDatasetPage(dataset, { offset = 0, search = '', signal } = {}) {
    if (!dataset.reusable || !dataset.hasRecords || !/^[a-z0-9][a-z0-9_-]*$/i.test(dataset.id)) throw new Error('Records are available from the City source');
    const start = Math.max(0, Math.min(Math.floor(Number(offset) || 0), 9_999));
    const term = search.trim().slice(0, 120);
    return request(`/${dataset.id}/records`, {
      limit: Math.min(DATASET_PAGE_SIZE, 10_000 - start), offset: start,
      where: term ? `search(${JSON.stringify(term)})` : undefined,
    }, signal);
  }

  function geojson(id, params, signal) {
    return request(`/${id}/exports/geojson`, params, signal);
  }

  function rows(id, params, signal) {
    return request(`/${id}/exports/json`, params, signal);
  }

  async function recentPermits(signal) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
    const [properties, permits] = await Promise.all([
      rows('property-boundaries', { select: 'address,geo_point_2d' }, signal),
      rows(PERMITS, {
        select: 'recordid,permit_number,council_ref,issue_date,address,desc_of_works,permit_certificate_type,commence_by_date,completed_by_date',
        where: `issue_date <= date'${today}'`, order_by: 'issue_date desc, permit_number asc', limit: PERMIT_SAMPLE,
      }, signal),
    ]);
    const { features, coverage } = matchPermits(permits, addressIndex(properties));
    return { collection: emptyCollection(features), coverage, latest: permits[0]?.issue_date, partial: false };
  }

  function top(id, field, signal, where) {
    return request(`/${id}/records`, { select: field, where: combine(`${field} is not null`, where), order_by: `${field} desc`, limit: 1 }, signal)
      .then(response => response.results[0]?.[field] ?? null);
  }

  async function latestHour(id, signal) {
    const data = await request(`/${id}/records`, { select: 'sensing_date,hourday', where: 'sensing_date is not null AND hourday is not null',
      order_by: 'sensing_date desc,hourday desc', limit: 1 }, signal);
    const row = data.results[0];
    return row ? { date: row.sensing_date, hour: row.hourday, observed: melbourneReadingTime(row.sensing_date, row.hourday) } : null;
  }

  async function inspectLive(layer, signal) {
    const id = layer.sourceId ?? layer.id;
    const feed = layer.liveFeed;
    const latest = feed.type === 'pedestrian-hour' ? (await latestHour(id, signal))?.observed : await top(id, feed.field, signal);
    return { latest };
  }

  function markLive(feature, observed, feed, properties = {}) {
    const state = liveFreshness(observed, feed.staleMinutes, now());
    return { ...feature, properties: { ...feature.properties, ...properties, atlasObserved: observed,
      atlasStale: state !== 'recent', atlasStatus: state === 'recent' ? 'Recent reading' : state === 'delayed' ? 'Delayed' : 'Time unavailable' } };
  }

  async function publishedPedestrianHour(layer, bounds, signal) {
    const id = layer.sourceId;
    const feed = layer.liveFeed;
    const geography = spatialFilter(layer, bounds);
    const hour = await latestHour(id, signal);
    if (!hour) return { collection: emptyCollection(), partial: false };
    const latest = hour.observed;
    const where = combine(geography, `${feed.field} = date'${hour.date}'`, `hourday = ${hour.hour}`);
    const collection = await geojson(id, { where, limit: RECORD_LIMIT + 1 }, signal);
    const features = collection.features.map(feature => markLive(feature, latest, feed,
      { atlasHeatWeight: Math.max(0, Number(feature.properties.pedestriancount) || 0) }));
    return { collection: emptyCollection(features), partial: collection.features.length > RECORD_LIMIT, latest };
  }

  async function recentClimate(layer, bounds, signal) {
    const id = layer.sourceId;
    const feed = layer.liveFeed;
    const geography = spatialFilter(layer, bounds);
    const measurable = `${feed.metric} is not null`;
    const latest = await top(id, feed.field, signal, combine(geography, measurable));
    if (!latest) return { collection: emptyCollection(), partial: false };
    const from = asDateLiteral(Date.parse(latest) - 60 * 60_000);
    const collection = await geojson(id, { where: combine(geography, measurable, `${feed.field} > ${from}`), order_by: `${feed.field} desc`, limit: RECORD_LIMIT + 1 }, signal);
    const stations = new Map();
    for (const feature of collection.features) {
      const p = feature.properties;
      const station = p.device_id || p.sensorlocation || JSON.stringify(feature.geometry);
      if (!stations.has(station)) stations.set(station, markLive(feature, p[feed.field], feed, {
        atlasValue: p[feed.metric], atlasValueLabel: feed.label,
      }));
    }
    return { collection: emptyCollection(weightSensorReadings([...stations.values()])), partial: collection.features.length > RECORD_LIMIT, latest };
  }

  async function recentSoil(layer, signal) {
    const id = layer.sourceId;
    const feed = layer.liveFeed;
    const probes = feed.probes.map(probe => `probe_measure = ${JSON.stringify(probe)}`).join(' OR ');
    const measurable = `(${probes}) AND unit = ${JSON.stringify(feed.unit)} AND soil_value is not null`;
    const [latest, locations] = await Promise.all([top(id, feed.field, signal, measurable), geojson('soil-sensor-locations', {}, signal)]);
    if (!latest) return { collection: emptyCollection(), partial: false };
    const from = asDateLiteral(Date.parse(latest) - 60 * 60_000);
    const readings = await rows(id, { select: 'site_id, avg(soil_value) as reading, max(local_time) as observation',
      where: `${measurable} AND local_time > ${from}`, group_by: 'site_id' }, signal);
    const stations = new Map(readings.map(row => [keyOf(row.site_id), row]));
    const features = locations.features.flatMap(feature => {
      const reading = stations.get(keyOf(feature.properties.site_id));
      return reading ? [markLive(feature, reading.observation, feed, { atlasValue: reading.reading, atlasValueLabel: feed.label })] : [];
    });
    return { collection: emptyCollection(weightSensorReadings(features)), partial: false, latest };
  }

  async function recentPedestrians(signal) {
    const [latest, locations] = await Promise.all([
      top(PEDESTRIANS, 'sensing_datetime', signal), geojson(SENSOR_LOCATIONS, {}, signal),
    ]);
    if (!latest) return { collection: emptyCollection(), partial: false };
    const cutoff = new Date(Date.parse(latest) - 59 * 60_000);
    const reports = await rows(PEDESTRIANS, {
      select: 'location_id, sum(total_of_directions) as pedestrians, count(*) as minute_readings, max(sensing_datetime) as observation',
      group_by: 'location_id', where: `sensing_datetime >= ${asDateLiteral(cutoff)}`,
    }, signal);
    const byLocation = new Map(reports.map(report => [keyOf(report.location_id), report]));
    const features = locations.features.flatMap(feature => {
      const report = byLocation.get(keyOf(feature.properties.location_id));
      if (!report) return [];
      return [markLive(feature, report.observation, standardLiveFeed(PEDESTRIANS), report)];
    });
    return { collection: emptyCollection(features), partial: false, latest };
  }

  async function joinedLayer(layer, signal) {
    const { base, baseKey, key, time, metric, annual, bridge, onlyCount } = layer.join;
    const [shape, latest, links] = await Promise.all([
      geojson(base, {}, signal),
      time && !onlyCount ? top(layer.id, time, signal) : null,
      bridge ? rows(bridge.dataset, { select: `${bridge.baseKey}, ${bridge.key}` }, signal) : null,
    ]);
    const year = latest && /^(\d{4})/.exec(String(latest))?.[1];
    const timeField = layer.fields.find(field => field.name === time);
    const where = periodFilter(time, timeField?.type, latest, annual);
    const value = metric ? `, max(${metric}) as atlas_value` : '';
    const observation = time && onlyCount ? `, max(${time}) as observation, min(${time}) as start_period` : '';
    const data = await rows(layer.id, { select: `${key}, count(*) as source_records${value}${observation}`, group_by: key, where }, signal);
    const reports = new Map(data.map(row => [keyOf(row[key]), row]));
    const byRoad = new Map();
    for (const link of links ?? []) {
      const report = reports.get(keyOf(link[bridge.key]));
      if (!report) continue;
      const road = keyOf(link[bridge.baseKey]);
      const matches = byRoad.get(road) ?? [];
      matches.push(report);
      byRoad.set(road, matches);
    }
    const features = shape.features.flatMap(feature => {
      const id = keyOf(feature.properties[baseKey]);
      const matches = bridge ? byRoad.get(id) : [reports.get(id)].filter(Boolean);
      if (!id || !matches?.length) return [];
      return [{ ...feature, properties: {
        ...feature.properties, atlasValue: matches[0].atlas_value,
        atlasValueLabel: metric?.replaceAll('_', ' '), atlasMatch: JSON.stringify(matches.map(report => report[key])),
        atlasRecordCount: matches.reduce((sum, report) => sum + report.source_records, 0),
        atlasPeriod: year || null, atlasTimeValue: latest ?? null, atlasObserved: matches[0].observation ?? null, atlasPeriodStart: matches[0].start_period ?? null,
      } }];
    });
    return { collection: emptyCollection(features), partial: false, latest: year || null };
  }

  async function directLayer(layer, bounds, signal) {
    let latest;
    let timeWhere;
    const geography = spatialFilter(layer, bounds);
    if (layer.id === HOURLY_PEDESTRIANS) {
      latest = await top(layer.id, 'sensing_date', signal, geography);
      if (latest) timeWhere = `sensing_date = date'${latest}'`;
    }
    if ([TRANSPORT_COUNTS, TRANSPORT_ARCHIVE].includes(layer.id)) {
      const field = layer.id === TRANSPORT_COUNTS ? 'datetime' : 'from';
      latest = await top(layer.id, field, signal, geography);
      if (latest) timeWhere = `${field} = ${asDateLiteral(latest)}`;
    }
    const collection = await geojson(layer.id, { limit: RECORD_LIMIT + 1, where: combine(geography, timeWhere) }, signal);
    if (layer.id === PARKING) {
      for (const feature of collection.features) {
        const properties = feature.properties;
        const stale = liveFreshness(properties.lastupdated, standardLiveFeed(PARKING).staleMinutes, now()) !== 'recent';
        properties.atlasObserved = properties.lastupdated || null;
        properties.atlasStale = stale;
        properties.atlasStatus = stale ? 'Unknown' : properties.status_description ?? 'Unknown';
        if (properties.lastupdated && (!latest || Date.parse(properties.lastupdated) > Date.parse(latest))) latest = properties.lastupdated;
      }
    }
    if (layer.id === TRANSPORT_COUNTS) {
      collection.features = collection.features.map(feature =>
        markLive(feature, feature.properties.datetime || latest, standardLiveFeed(TRANSPORT_COUNTS)));
    }
    if (layer.id === TRANSPORT_ARCHIVE) {
      for (const feature of collection.features) feature.properties.atlasObserved = feature.properties.from || latest;
    }
    return { collection, partial: collection.features.length > RECORD_LIMIT, latest };
  }

  async function loadLayer(layer, { bounds, intersectsCity = () => true, signal } = {}) {
    let result;
    if (layer.rasterTiles) return { collection: emptyCollection(), partial: false, rasters: [layer.rasterTiles] };
    if (layer.pilot) {
      const response = await fetchImpl('./attachments/city-raster-pilots.json', { signal });
      if (!response.ok) throw new Error('Local survey images unavailable');
      const manifest = await response.json();
      const pilot = manifest.layers.find(item => item.id === layer.pilot);
      if (!pilot) throw new Error('The City survey sample is unavailable');
      return { collection: emptyCollection(), partial: false, rasters: [{ file: pilot.image, coordinates: pilot.coordinates, opacity: pilot.opacity }], pilot };
    }
    if (layer.rasters) {
      const rasters = await Promise.all(layer.rasters.map(async name => {
        const response = await fetchImpl(`./attachments/${name}.json`, { signal });
        if (!response.ok) throw new Error('Local imagery unavailable');
        return response.json();
      }));
      return { collection: emptyCollection(), partial: false, rasters };
    }
    const source = layer.liveFeed?.type;
    if (source === 'pedestrian-hour') result = await publishedPedestrianHour(layer, bounds, signal);
    else if (source === 'climate') result = await recentClimate(layer, bounds, signal);
    else if (source === 'soil') result = await recentSoil(layer, signal);
    else if (layer.id === PEDESTRIANS) result = await recentPedestrians(signal);
    else if (layer.permits) result = await recentPermits(signal);
    else if (layer.join) result = await joinedLayer(layer, signal);
    else if (layer.attachment) {
      const response = await fetchImpl(`./attachments/${layer.attachment.file}.geojson`, { signal });
      if (!response.ok) throw new Error('Local source attachment unavailable');
      const collection = await response.json();
      return { collection: emptyCollection(collection.features.flatMap(flattened).filter(intersectsCity)), partial: false };
    } else if (layer.coordinates) {
      const data = await rows(layer.id, {}, signal);
      const features = data.flatMap(record => {
        const { longitude, latitude, ...properties } = record;
        return Number.isFinite(longitude) && Number.isFinite(latitude)
          ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [longitude, latitude] }, properties }]
          : [];
      });
      result = { collection: emptyCollection(features), partial: false };
    }
    else result = await directLayer(layer, bounds, signal);
    const scoped = result.collection.features.flatMap(flattened).filter(intersectsCity);
    return { ...result, partial: result.partial || scoped.length > RECORD_LIMIT, collection: emptyCollection(scoped.slice(0, RECORD_LIMIT)) };
  }

  function loadBoundary(signal) {
    return geojson('municipal-boundary', { limit: 1 }, signal).catch(async error => {
      if (signal?.aborted) throw error;
      const response = await fetchImpl('./municipal-boundary.geojson', { signal });
      if (!response.ok) throw error;
      return response.json();
    });
  }

  async function loadFeatureRecords(layer, feature, signal) {
    if (!layer.join || !feature.properties.atlasMatch) return [];
    const { key, time, annual, onlyCount } = layer.join;
    const sourceKeys = JSON.parse(feature.properties.atlasMatch);
    const keyType = layer.fields.find(field => field.name === key)?.type;
    const encoded = sourceKeys.map(value => keyType === 'int' || keyType === 'double' ? String(Number(value)) : JSON.stringify(String(value)));
    const fieldType = layer.fields.find(field => field.name === time)?.type;
    const period = periodFilter(time, fieldType, feature.properties.atlasTimeValue, annual);
    const match = `(${encoded.map(value => `${key} = ${value}`).join(' OR ')})`;
    const response = await request(`/${layer.id}/records`, {
      where: combine(match, period), order_by: onlyCount && time ? `${time} desc` : null, limit: 8,
    }, signal);
    return response.results;
  }

  return { loadCatalog, loadLayer, loadBoundary, loadFeatureRecords, loadDatasetPage, inspectLive };
}
