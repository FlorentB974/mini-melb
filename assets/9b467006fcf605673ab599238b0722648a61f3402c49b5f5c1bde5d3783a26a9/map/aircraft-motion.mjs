import { MathUtils, Vector3 } from 'three';
import { aircraftMotionLimitSeconds, aircraftMotionSeconds, metroRefreshTickMs } from './metro-live.mjs';

export function aircraftPose(motion, now, pose, reduced = false) {
  const { position, velocity, heading, properties, observed, heldPosition, correction } = motion;
  const seconds = reduced ? 0 : aircraftMotionSeconds(properties, now);
  pose.position.copy(reduced ? position : heldPosition ?? position).addScaledVector(velocity, seconds);
  pose.heading = heading;
  pose.moving = !reduced && properties.atlasStatus === 'current' && velocity.lengthSq() > 0 &&
    now >= observed - metroRefreshTickMs && seconds < aircraftMotionLimitSeconds;
  if (!reduced && correction && now < correction.end) {
    // Decay the correction while the new estimate continues along its track.
    const weight = 1 - MathUtils.smoothstep(now, correction.start, correction.end);
    pose.position.addScaledVector(correction.offset, weight);
    pose.heading += correction.turn * weight;
    pose.moving = true;
  }
  return pose;
}

export function updateAircraftMotion(previous, properties, position, scale, now) {
  const { atlasObserved, atlasStatus, speed, track } = properties;
  const observed = Date.parse(atlasObserved);
  const heading = Number.isFinite(track) ? MathUtils.degToRad(track) : 0;
  const metresPerSecond = Number.isFinite(track) && Number.isFinite(speed) && speed > 0 ? speed * .514444 : 0;
  const velocity = new Vector3(Math.sin(heading), Math.cos(heading), 0).multiplyScalar(metresPerSecond * scale);
  const motion = { properties: { ...properties }, position, velocity, heading, observed };
  if (!previous) return motion;

  const sameFix = atlasObserved === previous.properties.atlasObserved && position.equals(previous.position);
  if (atlasStatus !== 'current') {
    // A failed refresh can mark the same fix stale. Hold the displayed position until a fix arrives.
    if (sameFix) motion.heldPosition = aircraftPose(previous, now, { position: new Vector3() }).position;
    return motion;
  }
  if (sameFix && previous.properties.atlasStatus === 'current' && heading === previous.heading && velocity.equals(previous.velocity)) {
    motion.correction = previous.correction;
    return motion;
  }
  if (Math.abs(now - previous.observed) > 2 * aircraftMotionLimitSeconds * 1_000 || !Number.isFinite(previous.observed)) return motion;

  const from = aircraftPose(previous, now, { position: new Vector3() });
  const to = aircraftPose(motion, now, { position: new Vector3() });
  const offset = from.position.sub(to.position);
  const turn = Math.atan2(Math.sin(from.heading - to.heading), Math.cos(from.heading - to.heading));
  const gap = offset.length();
  if (gap >= 1 || Math.abs(turn) >= .005) {
    const duration = MathUtils.clamp(gap / Math.max(40, velocity.length()) * 1_500, 4_000, 12_000);
    motion.correction = { offset, turn, start: now, end: now + duration };
  }
  return motion;
}
