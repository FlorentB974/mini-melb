import assert from 'node:assert/strict';
import test from 'node:test';
import { buildingTier, cityBuildingFeature, metroBuildingHeight, addressIndex, matchPermits } from '../dist/building-data.mjs';

test('a building keeps the upper tier above its podium using the shared ground height', () => {
  assert.deepEqual(buildingTier({
    structure_min_elevation: 14, footprint_min_elevation: 35, footprint_max_elevation: 76,
  }), { base: 21, top: 62 });
  assert.equal(buildingTier({ footprint_min_elevation: null, footprint_max_elevation: 76 }), null);
});

test('prepared City tiers keep their heights and close every polygon ring for native extrusion', () => {
  const ring = [[144950000, -37810000], [144960000, -37810000], [144960000, -37800000]];
  const feature = cityBuildingFeature(['100', 'Tower', '2023-05-11', 13, 78, [[ring]]]);
  assert.deepEqual(feature.geometry.coordinates[0][0], [[144.95, -37.81], [144.96, -37.81], [144.96, -37.8], [144.95, -37.81]]);
  assert.deepEqual(feature.properties, { structure_id: '100', footprint_type: 'Tower', date_captured: '2023-05-11', base: 13, top: 78 });
});

test('regional heights use source metres, then storeys, then an indicative height above the base', () => {
  assert.deepEqual(metroBuildingHeight(18.4, 7, 4, 0), { base: 4, top: 18.4, method: 'Source height' });
  assert.deepEqual(metroBuildingHeight(0, 4, null, 1), { base: 3, top: 12, method: 'Estimated from storeys' });
  assert.deepEqual(metroBuildingHeight(2, 1, 5, null, 'garage'), { base: 5, top: 8, method: 'Indicative height' });
});

test('permit matching keeps verified locations and reports ambiguous or missing addresses', () => {
  const properties = [
    { address: '10 River Street', geo_point_2d: { lon: 144.95, lat: -37.81 } },
    { address: '20 River Street', geo_point_2d: { lon: 144.95, lat: -37.81 } },
    { address: '20 River Street', geo_point_2d: { lon: 144.97, lat: -37.81 } },
  ];
  const permits = [
    { address: '10 river street.', permit_number: 'A' },
    { address: '20 River Street', permit_number: 'B' },
    { address: '31 River Street', permit_number: 'C' },
  ];
  const result = matchPermits(permits, addressIndex(properties));
  assert.deepEqual(result.coverage, { total: 3, matched: 1, ambiguous: 1, unmatched: 1 });
  assert.deepEqual(result.features.map(feature => [feature.properties.permit_number, feature.geometry.coordinates]), [['A', [144.95, -37.81]]]);
});
