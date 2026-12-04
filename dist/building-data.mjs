export const BUILDING_SOURCE = '2023-building-footprints';

export const buildingSources = {
  'metro-buildings': {
    id: 'metro-buildings', title: 'Building', topic: 'Planning & property',
    attribution: 'Overture Maps Foundation and contributors', sourceUrl: 'https://docs.overturemaps.org/attribution/#buildings',
    relatedLink: { label: '3D-GloBFP predicted heights (CC BY 4.0)', url: 'https://doi.org/10.6084/m9.figshare.28906499' },
    license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', fields: [],
  },
  'osm-buildings': {
    id: 'osm-buildings', title: 'Building', topic: 'Planning & property',
    attribution: 'OpenStreetMap contributors via OpenFreeMap', sourceUrl: 'https://www.openstreetmap.org/copyright',
    license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', fields: [],
  },
  'recent-city-buildings': {
    id: 'recent-city-buildings', title: 'Completed development', topic: 'Planning & property',
    attribution: 'City of Melbourne Development Activity Monitor', sourceUrl: 'https://data.melbourne.vic.gov.au/explore/dataset/development-activity-monitor/',
    relatedLink: { label: 'Development Activity Model footprints', url: 'https://data.melbourne.vic.gov.au/explore/dataset/development-activity-model-footprints/' },
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', fields: [],
  },
};

export function cityBuildingFeature([structure_id, footprint_type, date_captured, base, top, polygons]) {
  const coordinates = polygons.map(polygon => polygon.map(ring => [...ring, ring[0]].map(([x, y]) => [x / 1e6, y / 1e6])));
  return { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates },
    properties: { structure_id, footprint_type, date_captured, base, top } };
}

export function metroBuildingHeight(height, floors, minimum, minFloor, type = '') {
  const positive = value => Number.isFinite(value) && value > 0;
  const base = positive(minimum) ? minimum : positive(minFloor) ? minFloor * 3 : 0;
  const reported = positive(height) && height > base;
  const stories = positive(floors) && floors * 3 > base;
  const typical = ['shed', 'garage', 'garages', 'hut'].includes(type) ? 3 : 5;
  return {
    base, top: reported ? height : stories ? floors * 3 : base + typical,
    method: reported ? 'Source height' : stories ? 'Estimated from storeys' : 'Indicative height',
  };
}

export function buildingTier(properties) {
  const ground = properties.structure_min_elevation;
  const bottom = properties.footprint_min_elevation;
  const roof = properties.footprint_max_elevation;
  if (![ground, bottom, roof].every(Number.isFinite)) return null;
  const base = Math.max(0, bottom - ground);
  const top = roof - ground;
  return top > base ? { base, top } : null;
}

function addressKey(value) {
  return typeof value === 'string' ? (value.toUpperCase().match(/[A-Z0-9]+/g) ?? []).join(' ') : '';
}

export function addressIndex(properties) {
  const addresses = new Map();
  for (const { address, geo_point_2d: point } of properties) {
    const key = addressKey(address);
    if (!key || !Number.isFinite(point?.lon) || !Number.isFinite(point?.lat)) continue;
    const coordinates = [point.lon, point.lat];
    const previous = addresses.get(key);
    if (!addresses.has(key)) addresses.set(key, coordinates);
    else if (previous && (previous[0] !== point.lon || previous[1] !== point.lat)) addresses.set(key, null);
  }
  return addresses;
}

export function matchPermits(permits, addresses) {
  const features = [];
  const coverage = { total: permits.length, matched: 0, ambiguous: 0, unmatched: 0 };
  for (const permit of permits) {
    const coordinates = addresses.get(addressKey(permit.address));
    if (coordinates === undefined) coverage.unmatched += 1;
    else if (coordinates === null) coverage.ambiguous += 1;
    else {
      coverage.matched += 1;
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: permit });
    }
  }
  return { features, coverage };
}
