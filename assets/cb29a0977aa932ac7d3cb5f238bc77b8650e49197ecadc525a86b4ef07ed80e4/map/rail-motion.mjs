import { between, distance, metresPerLatitude, metresPerLongitude } from '../shared/metro-coordinates.mjs';
import { sameVehicleTrip } from '../shared/vehicle-trip.mjs';

const heading = (a, b) => Math.atan2((b[0] - a[0]) * metresPerLongitude, (b[1] - a[1]) * metresPerLatitude);
const radians = Math.PI / 180;
const routeContradictionDistance = 18;
export const maxRailMotionAge = 180_000;

const motionLimits = {
  tram: { seconds: 55, distance: 400, speed: 24 },
  metro: { seconds: 25, distance: 600, speed: 45 },
  bus: { seconds: 22, distance: 250, speed: 32 },
};

export function vehicleBearing(properties) {
  const { atlasBearing, direction } = properties;
  const degrees = Number.isFinite(atlasBearing) ? atlasBearing : Number(/^(\d{1,3})°$/.exec(direction)?.[1]);
  return degrees >= 0 && degrees <= 360 ? degrees * radians : null;
}

function pathPose(path, metres) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const step = distance(a, b);
    if (metres <= step || i === path.length - 1) {
      return { coordinates: between(a, b, Math.min(1, metres / step)), heading: heading(a, b),
        finished: i === path.length - 1 && metres >= step };
    }
    metres -= step;
  }
}

export function railPose(motion, now, reduced = false) {
  const { feature, path, observed, received, speed, angle, correction, limits, course } = motion;
  const properties = feature.properties;
  const coordinates = path?.[0] ?? feature.geometry.coordinates;
  if (reduced || properties.atlasStopped || properties.atlasStatus !== 'current' || now - observed > maxRailMotionAge) {
    return { coordinates: feature.geometry.coordinates, heading: angle, moving: false };
  }
  // Reporting latency can exceed the entire look-ahead window. Start the
  // display estimate from a newly received observation with a small head start.
  const age = Math.max(0, (now - Math.max(observed, received - 2_000)) / 1_000);
  const cap = path ? Math.min(limits.distance, speed * limits.seconds) : Math.min(55, speed * 10);
  const metres = speed > 0 ? Math.min(age * speed, cap) : 0;
  const projected = path ? pathPose(path, metres) : course == null || !metres ? null : {
    coordinates: [
      coordinates[0] + Math.sin(course) * metres / metresPerLongitude,
      coordinates[1] + Math.cos(course) * metres / metresPerLatitude,
    ],
    heading: course,
  };
  const pose = { coordinates: projected?.coordinates ?? coordinates, heading: projected?.heading ?? angle,
    moving: Boolean(projected && metres < cap && !projected.finished) };
  if (!correction || now >= correction.end) return pose;
  const ratio = Math.max(0, (now - correction.start) / (correction.end - correction.start));
  const eased = ratio * (2 - ratio);
  pose.coordinates = between(correction.coordinates, pose.coordinates, eased);
  if (Number.isFinite(correction.heading) && Number.isFinite(pose.heading)) {
    const turn = Math.atan2(Math.sin(pose.heading - correction.heading), Math.cos(pose.heading - correction.heading));
    pose.heading = correction.heading + turn * eased;
  }
  pose.moving = true;
  return pose;
}

export function updateRailMotion(previous, feature, mode, now) {
  const properties = feature.properties;
  const before = previous?.feature;
  const observed = Date.parse(properties.atlasObserved);
  const limits = motionLimits[mode];
  const reportedAngle = vehicleBearing(properties);
  const path = properties.atlasRailPath ?? properties.atlasBusPath;
  const routeAngle = path ? heading(path[0], path[1]) : null;
  const sameTrip = before && sameVehicleTrip(before.properties, properties);
  const repeated = sameTrip && observed === previous.observed;
  const lastAngle = sameTrip ? previous.angle : null;
  const lastOriented = Boolean(sameTrip && previous.oriented);
  const fallbackAngle = lastOriented && mode !== 'metro' ? lastAngle : reportedAngle ?? lastAngle;
  const motion = {
    feature, path, observed, received: repeated ? previous.received : now, speed: 0, estimatedSpeed: null, course: null, limits,
    priorFix: repeated ? previous.priorFix : null,
    angle: routeAngle ?? fallbackAngle,
    oriented: routeAngle != null || lastOriented || mode === 'metro' && reportedAngle != null,
  };
  if (properties.atlasStatus !== 'current' || !Number.isFinite(observed)) return motion;
  if (sameTrip && observed < previous.observed) return previous;
  const localFix = repeated ? previous.priorFix : sameTrip && before.properties.atlasStatus === 'current'
    ? { coordinates: before.geometry.coordinates, observed: previous.observed } : null;
  const priorFix = [localFix, properties.atlasPreviousFix].filter(fix =>
    fix && observed - fix.observed >= 2_000 && observed - fix.observed <= 130_000)
    .sort((a, b) => b.observed - a.observed)[0];
  const position = feature.geometry.coordinates;
  const delta = priorFix ? distance(priorFix.coordinates, position) : null;
  const sampleSpeed = priorFix ? delta * 1_000 / (observed - priorFix.observed) : null;
  const measuredSpeed = sampleSpeed != null && sampleSpeed <= limits.speed ? (delta < 6 ? 0 : sampleSpeed) : null;
  const track = measuredSpeed > 0 ? heading(priorFix.coordinates, position) : null;
  // Require more than the small displacement used to filter stationary GPS jitter.
  const contradictory = path && track != null && delta >= routeContradictionDistance && Math.cos(routeAngle - track) <= -.25;
  motion.priorFix = priorFix;
  if (contradictory) motion.path = null;
  motion.angle = (motion.path ? routeAngle : null) ?? track ?? motion.angle;
  motion.oriented ||= track != null;
  motion.course = motion.oriented ? motion.angle : null;
  const reported = properties.atlasSpeed;
  if (properties.atlasStopped) {
    if (!Number.isFinite(reported) || reported < 0 || reported > limits.speed) motion.estimatedSpeed = 0;
    return motion;
  }
  if (Number.isFinite(reported) && reported >= 0 && reported <= limits.speed) {
    if (motion.path || motion.course != null) motion.speed = reported;
  } else {
    motion.estimatedSpeed = measuredSpeed;
    if (track != null && (!motion.path || Math.cos(routeAngle - track) > -.25)) motion.speed = measuredSpeed;
  }
  if (contradictory) return motion;
  if (repeated) {
    motion.correction = previous.correction;
    return motion;
  }
  const elapsed = sameTrip ? (observed - previous.observed) / 1_000 : 0;
  if (sameTrip && elapsed > 0 && elapsed <= 130 && before.properties.atlasStatus === 'current') {
    const from = railPose(previous, now);
    const gap = distance(from.coordinates, railPose(motion, now).coordinates);
    if (gap >= 2 && gap <= limits.speed * Math.min(elapsed + 3, 45)) {
      const priorHeading = previous.oriented || !motion.oriented ? from.heading : null;
      motion.correction = { coordinates: from.coordinates, heading: priorHeading, start: now,
        end: now + Math.max(1_600, Math.min(5_000, gap * 40)) };
    }
  }
  return motion;
}
