import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { metroBounds } from '../shared/metro-coordinates.mjs';
import { sameVehicleTrip } from '../shared/vehicle-trip.mjs';

export const maxMotionFixAge = 180_000;
const maxFixGap = 130_000;
const maxEntries = 6_000;
const maxCheckpointBytes = 4 * 1024 ** 2;
const [west, south, east, north] = metroBounds.flat();
const identifier = /^[^\p{Cc}]{1,200}$/u;

export function vehicleFeatureId(layer, vehicleId, tripId, date = '', start = '') {
  return (layer.railModel || layer.modelMinZoom) && tripId ? JSON.stringify([vehicleId, tripId, date, start]) : vehicleId;
}

function validDate(value) {
  if (!/^\d{8}$/.test(value)) return false;
  const date = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date);
}

function validTrip(trip) {
  const { atlasTripId, atlasTripDate, atlasTripStart, atlasRouteId, atlasTripDirection } = trip ?? {};
  return typeof atlasTripId === 'string' && identifier.test(atlasTripId) &&
    (atlasTripDate === null || typeof atlasTripDate === 'string' && validDate(atlasTripDate)) &&
    (atlasTripStart === null || typeof atlasTripStart === 'string' && /^\d{1,2}:[0-5]\d:[0-5]\d$/.test(atlasTripStart)) &&
    (atlasRouteId === null || typeof atlasRouteId === 'string' && identifier.test(atlasRouteId)) &&
    [null, 0, 1].includes(atlasTripDirection);
}

function validFix(fix, time) {
  const { coordinates, observed } = fix ?? {};
  return Number.isSafeInteger(observed) && observed > 0 && observed <= time && time - observed <= maxMotionFixAge &&
    Array.isArray(coordinates) && coordinates.length === 2 && coordinates.every(Number.isFinite) &&
    coordinates[0] >= west && coordinates[0] <= east && coordinates[1] >= south && coordinates[1] <= north;
}

function orderedFixes(fixes, time) {
  const distinct = new Map();
  for (const fix of fixes) if (validFix(fix, time) && !distinct.has(fix.observed)) distinct.set(fix.observed, fix);
  const valid = [...distinct.values()].sort((a, b) => b.observed - a.observed);
  return valid.slice(0, valid[1] && valid[0].observed - valid[1].observed <= maxFixGap ? 2 : 1);
}

async function readCheckpoint(path) {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(maxCheckpointBytes + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await file.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) return JSON.parse(buffer.toString('utf8', 0, total));
      total += bytesRead;
    }
  } finally { await file.close(); }
}

export function createPositionHistory(layers, directory, now) {
  const histories = new Map(layers.map(layer => [layer.mode, { layer, entries: new Map() }]));
  const path = directory && join(directory, 'position-history.json');
  const temporary = path && `${path}.tmp`;
  let dirty = false;
  let writing;

  async function restore() {
    if (!path) return;
    let saved;
    try { saved = await readCheckpoint(path); } catch { return; }
    const time = now();
    if (saved?.version !== 1 || !Number.isSafeInteger(saved.savedAt) || saved.savedAt > time ||
        time - saved.savedAt > maxMotionFixAge || !Array.isArray(saved.entries) || saved.entries.length > maxEntries) return;
    for (const entry of saved.entries) {
      const { mode, vehicleId, trip, fixes } = entry ?? {};
      const history = histories.get(mode);
      if (!history || typeof vehicleId !== 'string' || !identifier.test(vehicleId) || !validTrip(trip) ||
          !Array.isArray(fixes) || fixes.length < 1 || fixes.length > 2 ||
          fixes.some(fix => !validFix(fix, saved.savedAt)) ||
          fixes.length === 2 && (!(fixes[0].observed > fixes[1].observed) || fixes[0].observed - fixes[1].observed > maxFixGap)) continue;
      const valid = fixes.filter(fix => validFix(fix, time));
      const id = vehicleFeatureId(history.layer, vehicleId, trip.atlasTripId, trip.atlasTripDate ?? '', trip.atlasTripStart ?? '');
      if (valid.length && !history.entries.has(id)) history.entries.set(id, { vehicleId, trip, fixes: valid });
    }
  }

  async function writeCheckpoint() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const savedAt = now();
    const retained = [];
    for (const [mode, { entries }] of histories) {
      for (const { vehicleId, trip, fixes } of entries.values()) {
        const current = fixes.filter(fix => validFix(fix, savedAt));
        if (current.length) retained.push({ mode, vehicleId, trip, fixes: current });
      }
    }
    const records = [];
    let bytes = 128;
    for (const entry of retained.sort((a, b) => b.fixes[0].observed - a.fixes[0].observed).slice(0, maxEntries)) {
      const record = JSON.stringify(entry);
      bytes += Buffer.byteLength(record) + 1;
      if (bytes > maxCheckpointBytes) break;
      records.push(record);
    }
    const file = await open(temporary, 'w', 0o600);
    try {
      await file.writeFile(`{"version":1,"savedAt":${savedAt},"entries":[${records.join(',')}]}`);
      await file.sync();
    } finally { await file.close(); }
    await rename(temporary, path);
    const volume = await open(directory, 'r');
    try { await volume.sync(); } finally { await volume.close(); }
  }

  function persist() {
    if (!path) return;
    dirty = true;
    writing ??= (async () => {
      while (dirty) {
        dirty = false;
        try { await writeCheckpoint(); } catch { await rm(temporary, { force: true }).catch(() => {}); }
      }
    })().finally(() => { writing = null; });
  }

  function remember(mode, groups) {
    const time = now();
    const { entries } = histories.get(mode);
    const active = new Map();
    const newestByFleet = new Map();
    for (const [id, reports] of groups) {
      const report = reports.find(candidate => validFix(candidate.fix, time)) ?? reports[0];
      const { vehicleId, trip, fix } = report;
      active.set(id, report);
      if (!identifier.test(vehicleId) || !validTrip(trip) || !validFix(fix, time)) continue;
      const previous = entries.get(id);
      const sameTrip = previous && sameVehicleTrip(previous.trip, trip);
      const latest = sameTrip && previous.report && previous.fixes[0].observed >= fix.observed && validFix(previous.fixes[0], time)
        ? previous.report : report;
      const fixes = orderedFixes([
        ...(sameTrip ? previous.fixes : []),
        ...reports.filter(candidate => sameVehicleTrip(candidate.trip, trip)).map(candidate => candidate.fix),
      ], time);
      entries.set(id, { vehicleId, trip, fixes, report: latest });
      active.set(id, latest);
      newestByFleet.set(vehicleId, Math.max(fixes[0].observed, newestByFleet.get(vehicleId) ?? 0));
    }
    for (const [id, { vehicleId, fixes }] of entries) {
      if (!validFix(fixes[0], time) || !active.has(id) && newestByFleet.get(vehicleId) > fixes[0].observed) entries.delete(id);
    }
    if (entries.size > maxEntries) {
      for (const [id] of [...entries].sort((a, b) => b[1].fixes[0].observed - a[1].fixes[0].observed).slice(maxEntries)) entries.delete(id);
    }
    persist();
    return active;
  }

  function earlier(mode, report) {
    const { fixes, trip } = histories.get(mode).entries.get(report.id) ?? {};
    return fixes?.[0] && fixes[0].observed === report.fix.observed && sameVehicleTrip(trip, report.trip) ? fixes[1] : undefined;
  }

  return { restore, remember, earlier, flush: () => writing };
}
