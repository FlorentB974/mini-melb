import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { aircraftPose, updateAircraftMotion } from '../dist/aircraft-motion.mjs';

const start = Date.parse('2026-12-04T04:00:00Z');
const refresh = start + 30_000;
const propertiesAt = (time, track, atlasStatus = 'current') =>
  ({ atlasObserved: new Date(time).toISOString(), atlasStatus, speed: 200, track });
const poseAt = (motion, time, reduced) => aircraftPose(motion, time, { position: new Vector3() }, reduced);

test('aircraft keep moving through a new fix and ease into its position, altitude and track', () => {
  const previous = updateAircraftMotion(null, propertiesAt(start, 359), new Vector3(0, 0, 1_000), 1, start);
  const before = poseAt(previous, refresh);
  const fix = new Vector3(200, 3_050, 1_300);
  const properties = propertiesAt(refresh - 1_000, 1);
  const updated = updateAircraftMotion(previous, properties, fix, 1, refresh);
  const after = poseAt(updated, refresh);
  assert.ok(before.position.distanceTo(after.position) < 1e-9);
  assert.ok(Math.cos(before.heading - after.heading) > .99999);

  const later = poseAt(updated, refresh + 2_000);
  assert.ok(later.position.y > before.position.y);
  assert.ok(later.position.z > 1_000 && later.position.z < 1_300);
  assert.ok(Math.cos(later.heading) > .999, '359° to 1° crosses north');
  const cached = updateAircraftMotion(updated, properties, fix.clone(), 1, refresh + 2_000);
  assert.deepEqual(poseAt(cached, refresh + 3_000), poseAt(updated, refresh + 3_000));

  const unblended = updateAircraftMotion(null, properties, fix, 1, refresh);
  assert.deepEqual(poseAt(updated, refresh + 15_000), poseAt(unblended, refresh + 15_000));
  const reduced = poseAt(updated, refresh + 2_000, true);
  assert.deepEqual(reduced.position, fix);
  assert.equal(reduced.moving, false);
});

test('aircraft hold their displayed position through a failed refresh and ease into a recovered fix', () => {
  const fix = new Vector3(0, 0, 1_000);
  const properties = propertiesAt(start, 90);
  const previous = updateAircraftMotion(null, properties, fix, 1, start);
  const before = poseAt(previous, refresh);
  properties.atlasStatus = 'stale';
  const stale = updateAircraftMotion(previous, properties, fix.clone(), 1, refresh);
  const held = poseAt(stale, refresh + 30_000);
  assert.deepEqual(held.position, before.position);
  assert.equal(held.moving, false);
  assert.deepEqual(poseAt(stale, refresh, true).position, fix);
  assert.deepEqual(poseAt(updateAircraftMotion(null, properties, fix, 1, refresh), refresh).position, fix);

  const recoveredAt = refresh + 30_000;
  const recovered = updateAircraftMotion(stale, propertiesAt(recoveredAt, 90), new Vector3(6_000, 50, 1_000), 1, recoveredAt);
  assert.ok(poseAt(recovered, recoveredAt).position.distanceTo(held.position) < 1e-9);
  assert.ok(poseAt(recovered, recoveredAt + 1_000).position.x > held.position.x);
});
