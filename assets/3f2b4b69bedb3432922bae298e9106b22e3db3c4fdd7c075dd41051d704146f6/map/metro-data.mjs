import { readJsonAttachment } from './attachments.mjs';
import { emptyCollection } from './city-data.mjs';

export { metroBounds } from '../shared/metro-coordinates.mjs';
export const suburbLayerId = 'metro-suburbs';
const ccBy4 = 'https://creativecommons.org/licenses/by/4.0/';

export const metroLayers = [
  {
    id: suburbLayerId, title: 'Suburb boundaries', topic: 'Planning & property', metro: 'suburbs',
    boundariesOnly: true, keywords: 'suburb locality boundaries metropolitan melbourne point cook wyndham',
    description: 'Vicmap locality boundaries for inner and outer Melbourne. Find a suburb by name to go to its boundary.',
    attribution: 'Vicmap Admin',
    sourceUrl: 'https://discover.data.vic.gov.au/dataset/vicmap-admin-locality-polygon-aligned-to-topographic-features',
  },
  {
    id: 'metro-parks', title: 'Metro parks and reserves', topic: 'Environment', metro: 'parks', viewport: true,
    keywords: 'parks gardens reserves open space coastal metropolitan melbourne point cook wyndham',
    description: 'Named parks and reserves recorded by Vicmap. Select a feature to see its name and reserve category.',
    attribution: 'Vicmap Features of Interest',
    sourceUrl: 'https://discover.data.vic.gov.au/dataset/vicmap-features-of-interest-rest-api',
    fields: [{ name: 'category', label: 'Reserve category' }],
  },
  {
    id: 'metro-schools', title: 'Metro schools', topic: 'Places & services', metro: 'schools', period: '2026',
    keywords: 'schools primary secondary colleges education metropolitan melbourne point cook wyndham',
    description: 'Open school and campus locations from the Victorian Department of Education’s 2026 release.',
    attribution: 'Victorian Department of Education',
    sourceUrl: 'https://discover.data.vic.gov.au/dataset/school-locations-2026',
    fields: [{ name: 'category', label: 'School type' }, { name: 'sector', label: 'Sector' }],
  },
  {
    id: 'metro-transport', title: 'Metro train, tram and bus stops', topic: 'Movement', metro: 'transport', viewport: true,
    keywords: 'train tram bus stop station public transport metropolitan melbourne point cook wyndham',
    description: 'Published stop and station locations for metropolitan trains, trams and buses.',
    attribution: 'Transport Victoria', attributionUrl: 'https://opendata.transport.vic.gov.au/',
    sourceUrl: 'https://opendata.transport.vic.gov.au/dataset/public-transport-lines-and-stops',
    fields: [{ name: 'mode', label: 'Service mode' }, { name: 'stop_id', label: 'Stop ID' }],
  },
  {
    id: 'wyndham-playgrounds', title: 'Wyndham playgrounds', topic: 'Places & services', metro: 'wyndham-playgrounds',
    keywords: 'playground play equipment suburbs point cook wyndham werribee tarneit hoppers crossing',
    description: 'Playgrounds listed by Wyndham City Council, with surface and fencing information where recorded.',
    attribution: 'Wyndham City Council',
    sourceUrl: 'https://data.gov.au/data/dataset/94aacccb-f3f0-42fa-be76-874b6b6908ca',
    license: 'CC BY 2.5 Australia', licenseUrl: 'https://creativecommons.org/licenses/by/2.5/au/',
    fields: [{ name: 'location_type', label: 'Location type' }],
  },
].map(layer => ({ fields: [], license: 'CC BY 4.0', licenseUrl: ccBy4, ...layer }));

const featureLimit = 3500;

export function createMetroLoader({ fetchImpl = fetch, bbox = feature => globalThis.turf.bbox(feature) } = {}) {
  const cache = new Map();

  return async function loadMetroLayer(layer, { bounds, signal, force } = {}) {
    let features = cache.get(layer.id);
    if (!features || force) {
      const response = await fetchImpl(`./attachments/metro/${layer.metro}.json.gz`, { signal });
      if (!response.ok) throw new Error(`Metro dataset unavailable (HTTP ${response.status})`);
      const collection = await readJsonAttachment(response);
      if (collection.type !== 'FeatureCollection') throw new Error('Metro dataset is not a feature collection');
      features = collection.features.map(feature => ({ feature, bounds: layer.viewport ? bbox(feature) : null }));
      cache.set(layer.id, features);
    }
    if (layer.viewport && bounds) {
      const [west, south, east, north] = bounds;
      features = features.filter(({ bounds: [left, bottom, right, top] }) => left <= east && right >= west && bottom <= north && top >= south);
    }
    const partial = layer.viewport && features.length > featureLimit;
    return { collection: emptyCollection((partial ? features.slice(0, featureLimit) : features).map(({ feature }) => feature)), partial };
  };
}
