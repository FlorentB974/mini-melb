import assert from 'node:assert/strict';
import test from 'node:test';
import { liveFreshness, liveViews, melbourneReadingTime, weightSensorReadings } from '../dist/live-data.mjs';

test('live feeds use observation age and treat future observations as unknown', () => {
  const now = new Date('2026-11-29T01:00:00Z');
  assert.equal(liveFreshness('2026-11-29T00:50:00Z', 30, now), 'recent');
  assert.equal(liveFreshness('2026-11-28T00:50:00Z', 30, now), 'delayed');
  assert.equal(liveFreshness('2026-11-29T01:30:00Z', 30, now), 'unknown');
});

test('City hourly observations retain Melbourne time across seasonal offsets', () => {
  assert.equal(melbourneReadingTime('2026-11-28', 13), '2026-11-28T02:00:00.000Z');
  assert.equal(melbourneReadingTime('2026-07-28', 13), '2026-07-28T03:00:00.000Z');
});

test('climate heat views keep different measures apart and preserve source values', () => {
  const views = liveViews({ id: 'microclimate-sensors-data' });
  assert.equal(new Set(views.map(layer => layer.liveFeed.metric)).size, 9);
  const features = [-8, 4, null].map(atlasValue => ({ properties: { atlasValue } }));
  assert.deepEqual(weightSensorReadings(features).map(feature => feature.properties), [
    { atlasValue: -8, atlasHeatWeight: .25 }, { atlasValue: 4, atlasHeatWeight: 1 },
  ]);
});

test('soil moisture heat views use separate raw probes for each depth', () => {
  const views = liveViews({ id: 'soil-sensor-readings-historical-data' });
  const moisture = views.filter(layer => layer.liveFeed.unit === '%VWC');
  assert.deepEqual(moisture.map(layer => layer.id), [10, 20, 30, 40, 50, 60, 70, 80].map(depth => `live-soil-moisture-${depth}`));
  assert.ok(moisture.every(layer => layer.liveFeed.probes.every(probe => !probe.includes('Adjusted'))));
});
