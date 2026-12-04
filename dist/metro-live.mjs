import { aircraftLayer } from '../shared/metro-live-layers.mjs';

export { metroLiveLayers, transportModes } from '../shared/metro-live-layers.mjs';

export const metroRefreshTickMs = 5_000;
// Allow for the browser's refresh tick and a short fetch delay after the snapshot expires.
export const aircraftMotionLimitSeconds = (aircraftLayer.interval + 2 * metroRefreshTickMs) / 1_000;

export const congestionBands = [
  { minimum: 0, label: '0–59 s delay', color: '#90dec1' },
  { minimum: 60, label: '1–2 min delay', color: '#f4c375' },
  { minimum: 180, label: '3 min or more', color: '#fc827c' },
];

export function aircraftRefreshAt(result, requestedAt) {
  const fetchedAt = Date.parse(result?.fetchedAt);
  const base = !result?.reason && Number.isFinite(fetchedAt) ? Math.min(fetchedAt, requestedAt) : requestedAt;
  return base + aircraftLayer.interval;
}

export function aircraftMotionSeconds(properties, now) {
  if (properties.atlasStatus !== 'current' || !Number.isFinite(properties.speed) || properties.speed <= 0 ||
      !Number.isFinite(properties.track)) return 0;
  const age = (now - Date.parse(properties.atlasObserved)) / 1_000;
  return age >= 0 ? Math.min(age, aircraftMotionLimitSeconds) : 0;
}
