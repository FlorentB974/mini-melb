import assert from 'node:assert/strict';
import test from 'node:test';
import { createCityLoader, formatCatalog, heatWeight } from '../dist/city-data.mjs';

test('parking features show an unknown current status when a sensor is stale', async () => {
  const fetchImpl = async () => Response.json({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [144.96, -37.81] },
      properties: { kerbsideid: 106, lastupdated: '2026-11-29T00:00:00Z', status_description: 'Unoccupied' },
    }],
  });
  const loader = createCityLoader({ fetchImpl, now: () => new Date('2026-11-29T00:30:00Z') });
  const layer = { id: 'on-street-parking-bay-sensors', spatialField: 'location' };
  const result = await loader.loadLayer(layer, { bounds: [144.9, -37.9, 145, -37.75] });
  const properties = result.collection.features[0].properties;
  assert.equal(properties.atlasStatus, 'Unknown');
  assert.equal(heatWeight(layer, properties), 0);
});

test('a Layer omits point features outside the City of Melbourne', async () => {
  const inside = { type: 'Feature', geometry: { type: 'Point', coordinates: [144.96, -37.81] }, properties: { name: 'Inside' } };
  const outside = { type: 'Feature', geometry: { type: 'Point', coordinates: [144.91, -37.81] }, properties: { name: 'Outside' } };
  const fetchImpl = async () => Response.json({ type: 'FeatureCollection', features: [inside, outside] });
  const loader = createCityLoader({ fetchImpl });
  const layer = { id: 'public-toilets', spatialField: 'location' };
  const result = await loader.loadLayer(layer, {
    bounds: [144.9, -37.9, 145, -37.75],
    intersectsCity: feature => feature.geometry.coordinates[0] > 144.94,
  });
  assert.deepEqual(result.collection.features.map(feature => feature.properties.name), ['Inside']);
});

test('microclimate heat readings carry the selected value, units and observation time', async () => {
  const observed = '2026-11-29T00:00:00Z';
  const fetchImpl = async url => {
    if (url.pathname.endsWith('/records')) return Response.json({ results: [{ received_at: observed }] });
    return Response.json({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [144.96, -37.81] },
        properties: { device_id: 'station', received_at: observed, atmosphericpressure: 1016.7, airtemperature: 12.4 },
      }],
    });
  };
  const layers = formatCatalog([{
    dataset_id: 'microclimate-sensors-data', has_records: true,
    fields: [{ name: 'latlong', type: 'geo_point_2d' }],
    metas: { default: { theme: ['Sensors', 'Environment'], license: 'CC BY' } },
  }]);
  const loader = createCityLoader({ fetchImpl, now: () => new Date('2026-11-29T01:00:00Z') });
  const layer = layers.find(({ id }) => id === 'live-atmosphericpressure');
  const result = await loader.loadLayer(layer, { bounds: [144.9, -37.9, 145, -37.75] });
  const { atlasValue, atlasValueLabel, atlasObserved, atlasStale } = result.collection.features[0].properties;
  assert.deepEqual({ atlasValue, atlasValueLabel, atlasObserved, atlasStale }, {
    atlasValue: 1016.7, atlasValueLabel: 'hPa', atlasObserved: observed, atlasStale: true,
  });
});

test('Planning & property records stay in the map catalog without live heat views', () => {
  const ids = ['property-boundaries', 'public-open-space-contribution-register'];
  const entries = ids.map(id => ({
    dataset_id: id, has_records: true,
    fields: [{ name: 'geometry', type: 'geo_shape' }],
    metas: { default: { theme: ['Property'], license: 'CC BY' }, 'data-management': { 'source-data-update-frequency': 'Daily' } },
  }));
  assert.deepEqual(formatCatalog(entries).map(({ id, topic, live, heat }) => [id, topic, live, heat]),
    ids.map(id => [id, 'Planning & property', false, undefined]));
});

test('the catalog includes tabular sources and entries with unspecified reuse terms', async () => {
  const entries = [
    { dataset_id: 'permit-table', has_records: true, fields: [{ name: 'address', type: 'text' }], metas: { default: { title: 'Permit table', license: 'CC BY' } } },
    { dataset_id: 'restricted', has_records: true, fields: [{ name: 'point', type: 'geo_point_2d' }], metas: { default: { title: 'Restricted licence', license: 'CC BY-ND 4.0' } } },
    { dataset_id: 'licence-unconfirmed', has_records: true, fields: [{ name: 'point', type: 'geo_point_2d' }], metas: { default: { title: 'Unconfirmed licence' } } },
  ];
  const fetchImpl = async () => Response.json({ total_count: entries.length, results: entries });
  const catalog = await createCityLoader({ fetchImpl }).loadCatalog();
  assert.deepEqual(catalog.layers, []);
  assert.deepEqual(catalog.datasets.map(({ id, reusable }) => [id, reusable]), [['permit-table', true], ['restricted', false], ['licence-unconfirmed', false]]);
});

test('retired survey viewers leave the original City datasets discoverable', async () => {
  const dataset_id = 'city-of-melbourne-3d-point-cloud-2018';
  const entry = { dataset_id, metas: { default: { title: 'City point cloud', license: 'CC BY' } },
    attachments: [{ url: 'https://data.melbourne.vic.gov.au/survey.zip', title: 'Survey archive' }] };
  const fetchImpl = async () => Response.json({ total_count: 1, results: [entry] });
  const { datasets, layers } = await createCityLoader({ fetchImpl }).loadCatalog();
  assert.deepEqual(layers, []);
  assert.deepEqual(datasets.map(({ id, files }) => [id, files.map(file => file.title)]),
    [[dataset_id, ['Survey archive']]]);
});

test('dataset search can reach the last four records allowed by the City paging window', async () => {
  const fetchImpl = async url => {
    assert.equal(url.searchParams.get('offset'), '9996');
    assert.equal(url.searchParams.get('limit'), '4');
    assert.equal(url.searchParams.get('where'), 'search("Federation Square")');
    return Response.json({ total_count: 10_000, results: [] });
  };
  const city = createCityLoader({ fetchImpl });
  await city.loadDatasetPage({ id: 'example', hasRecords: true, reusable: true }, { offset: 9_996, search: ' Federation Square ' });
});
