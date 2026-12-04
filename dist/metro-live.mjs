import { aircraftLayer } from '../shared/metro-live-layers.mjs';

export { metroLiveLayers, transportModes } from '../shared/metro-live-layers.mjs';

export const metroRefreshTickMs = 5_000;
// Leave room for reporting lag and fetch time beyond the 30-second snapshot period.
export const aircraftMotionLimitSeconds = 60;

export const congestionBands = [
  { minimum: 0, label: '0–59 s delay', color: '#90dec1' },
  { minimum: 60, label: '1–2 min delay', color: '#f4c375' },
  { minimum: 180, label: '3 min or more', color: '#fc827c' },
];

export function aircraftRefreshAt(result, requestedAt) {
  const fetchedAt = Date.parse(result?.fetchedAt);
  const expiresAt = Math.min(fetchedAt, requestedAt) + aircraftLayer.interval;
  return !result?.reason && expiresAt > requestedAt ? expiresAt : requestedAt + aircraftLayer.interval;
}

export function aircraftMotionSeconds(properties, now) {
  if (properties.atlasStatus !== 'current' || !Number.isFinite(properties.speed) || properties.speed <= 0 ||
      !Number.isFinite(properties.track)) return 0;
  const age = (now - Date.parse(properties.atlasObserved)) / 1_000;
  return age >= 0 ? Math.min(age, aircraftMotionLimitSeconds) : 0;
}
