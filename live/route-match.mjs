import { between, distance, metresPerLatitude, metresPerLongitude } from '../shared/metro-coordinates.mjs';

const radians = Math.PI / 180;
const railMatch = { radius: 38, lookAhead: 605 };
const busMatch = { radius: 28, lookAhead: 255 };

export const railPathNear = (shape, position, bearing) => pathNear(shape, position, bearing, railMatch);
export const busPathNear = (shape, position, bearing) => pathNear(shape, position, bearing, busMatch);

function pathNear(shape, position, bearing, { radius, lookAhead }) {
  if (!shape) return null;
  let nearest;
  let best = Infinity;
  for (let i = 1; i < shape.length; i++) {
    const a = shape[i - 1];
    const b = shape[i];
    const dx = (b[0] - a[0]) * metresPerLongitude;
    const dy = (b[1] - a[1]) * metresPerLatitude;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const x = (position[0] - a[0]) * metresPerLongitude;
    const y = (position[1] - a[1]) * metresPerLatitude;
    const ratio = Math.max(0, Math.min(1, (x * dx + y * dy) / length ** 2));
    const gap = Math.hypot(x - dx * ratio, y - dy * ratio);
    if (gap > radius) continue;
    const alignment = Number.isFinite(bearing) ? Math.cos(Math.atan2(dx, dy) - bearing * radians) : 1;
    const score = gap + 5 * (1 - alignment);
    if (score >= best) continue;
    best = score;
    nearest = { index: i, point: between(a, b, ratio) };
  }
  if (!nearest) return null;
  const path = [nearest.point];
  let length = 0;
  for (let i = nearest.index; i < shape.length && length < lookAhead; i++) {
    const step = distance(path.at(-1), shape[i]);
    if (step < .1) continue;
    path.push(shape[i]);
    length += step;
  }
  return path.length > 1 ? path : null;
}
