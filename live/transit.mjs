import { setImmediate as yieldToRequests } from 'node:timers/promises';
import gtfs from 'gtfs-realtime-bindings';
import { metroBounds } from '../shared/metro-coordinates.mjs';
import { metroLiveLayers } from '../shared/metro-live-layers.mjs';
import { busPathNear, railPathNear } from './route-match.mjs';
import { createPositionFeeds } from './position-feeds.mjs';
import { createPositionHistory, vehicleFeatureId } from './position-history.mjs';
import { dtpOrigin, epochSeconds, isoTime, point, transportHeaders } from './source.mjs';
import { matchesTripRoute } from './timetable.mjs';

const { FeedMessage, TripDescriptor, TripUpdate, VehiclePosition } = gtfs.transit_realtime;
const tripRelationship = TripDescriptor.ScheduleRelationship;
const stopRelationship = TripUpdate.StopTimeUpdate.ScheduleRelationship;
const [west, south, east, north] = metroBounds.flat();
const positionLayers = metroLiveLayers.filter(layer => layer.mode);
const positionsByMode = new Map(positionLayers.map(layer => [layer.mode, layer]));
const maxPositionBytes = 16 * 1024 ** 2;

async function positionBytes(response) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > maxPositionBytes) throw new Error('invalid-snapshot');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

function currentObservation(observed, time, staleMinutes) {
  const value = Date.parse(observed ?? '');
  return value <= time && time - value <= staleMinutes * 60_000;
}

function validPositionEntity({ id, isDeleted, vehicle }) {
  if (isDeleted) return true;
  const identity = vehicle?.vehicle?.id || id;
  const { longitude, latitude } = vehicle?.position ?? {};
  return Boolean(identity?.trim()) && longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90;
}

function positionReports(layer, entities) {
  const byId = new Map();
  for (const { id, vehicle, isDeleted } of entities) {
    if (!vehicle?.position || isDeleted) continue;
    const { longitude, latitude } = vehicle.position;
    if (!(longitude >= west && longitude <= east && latitude >= south && latitude <= north)) continue;
    const vehicleId = vehicle.vehicle?.id || id;
    if (!vehicleId) continue;
    const descriptor = vehicle.trip;
    // Fleet identifiers occasionally appear on several active runs.
    const featureId = vehicleFeatureId(layer, vehicleId, descriptor?.tripId, descriptor?.startDate, descriptor?.startTime);
    const trip = {
      atlasTripId: descriptor?.tripId && [tripRelationship.SCHEDULED, tripRelationship.UNSCHEDULED].includes(descriptor.scheduleRelationship)
        ? descriptor.tripId : null,
      atlasTripDate: descriptor?.startDate || null,
      atlasTripStart: descriptor?.startTime || null,
      atlasRouteId: descriptor?.routeId || null,
      atlasTripDirection: descriptor && Object.hasOwn(descriptor, 'directionId') ? descriptor.directionId : null,
    };
    if (!byId.has(featureId)) byId.set(featureId, []);
    byId.get(featureId).push({ id: featureId, vehicleId, vehicle, trip,
      fix: { coordinates: [longitude, latitude], observed: Number(vehicle.timestamp) * 1_000 || 0 } });
  }
  for (const reports of byId.values()) reports.sort((a, b) => b.fix.observed - a.fix.observed);
  return byId;
}

function stopTiming(update, tripStops) {
  if (Object.hasOwn(update, 'stopSequence')) {
    const sequence = update.stopSequence;
    const row = tripStops.find(stop => stop.sequence === sequence);
    return update.stopId && row && row.stopId !== update.stopId ? null : { sequence, row };
  }
  if (!update.stopId) return null;
  const matches = tripStops.filter(stop => stop.stopId === update.stopId);
  return matches.length === 1 ? { sequence: matches[0].sequence, row: matches[0] } : null;
}

function timingDelay(update, row, anchor) {
  for (const [event, offset] of [[update.departure, row?.offset], [update.arrival, row?.arrivalOffset ?? row?.offset]]) {
    if (!event) continue;
    if (offset != null && Number(event.time) > 0) return Number(event.time) * 1_000 - anchor - offset;
    if (Object.hasOwn(event, 'delay')) return event.delay * 1_000;
  }
  return null;
}

function predictionAtStop(tripUpdate, entry) {
  let delay = Object.hasOwn(tripUpdate, 'delay') ? tripUpdate.delay * 1_000 : null;
  const updates = [];
  for (const update of tripUpdate.stopTimeUpdate ?? []) {
    const timing = stopTiming(update, entry.tripStops);
    if (timing && timing.sequence <= entry.sequence) updates.push({ ...timing, update });
  }
  updates.sort((a, b) => a.sequence - b.sequence);
  for (const { sequence, row, update } of updates) {
    if (update.scheduleRelationship === stopRelationship.SKIPPED) {
      if (sequence === entry.sequence) return { cancelled: true };
    } else if (update.scheduleRelationship === stopRelationship.NO_DATA) delay = null;
    else delay = timingDelay(update, row, entry.anchor) ?? delay;
  }
  return { time: delay == null ? null : isoTime(Date.parse(entry.time) + delay) };
}

function* currentTripUpdates(snapshot, layer, time) {
  if (snapshot?.error || !snapshot?.data) return;
  for (const { tripUpdate, isDeleted } of snapshot.data.entities) {
    const observed = epochSeconds(tripUpdate?.timestamp) ?? snapshot.data.publishedAt;
    if (!isDeleted && tripUpdate?.trip?.tripId && currentObservation(observed, time, layer.staleMinutes)) {
      yield { tripUpdate, observed };
    }
  }
}

function tripUpdateFor(snapshot, layer, query, schedule, time) {
  const matches = [];
  for (const { tripUpdate, observed } of currentTripUpdates(snapshot, layer, time)) {
    const trip = tripUpdate?.trip;
    if (trip.tripId !== query.id ||
        (trip.routeId && trip.routeId !== schedule.routeId && trip.routeId !== query.route) ||
        (query.direction != null && Object.hasOwn(trip, 'directionId') && String(trip.directionId) !== query.direction) ||
        (trip.startDate && trip.startDate !== (query.date || schedule.serviceDay?.date)) ||
        (query.start && trip.startTime && trip.startTime !== query.start)) continue;
    matches.push({ tripUpdate, observed });
  }
  if (new Set(matches.map(({ tripUpdate }) => tripUpdate.trip.startTime).filter(Boolean)).size > 1) return null;
  matches.sort((a, b) => b.observed.localeCompare(a.observed));
  return matches[0] ?? null;
}

function timedStops(stops, timings, day, match, cancelled) {
  const update = match?.tripUpdate;
  const rows = new Map(timings.map(row => [row.sequence, row]));
  const updates = new Map();
  for (const event of update?.stopTimeUpdate ?? []) {
    const stop = stopTiming(event, timings);
    if (stop) updates.set(stop.sequence, event);
  }
  return stops.map(stop => {
    const row = rows.get(stop.sequence);
    const offset = row?.arrivalOffset ?? row?.offset;
    const scheduledTime = day && offset != null ? isoTime(day.anchor + offset) : null;
    const event = updates.get(stop.sequence);
    if (cancelled || event?.scheduleRelationship === stopRelationship.SKIPPED) {
      return { ...stop, scheduledTime, time: scheduledTime, status: cancelled ? 'cancelled' : 'skipped' };
    }
    let predicted = null;
    if (update && event?.scheduleRelationship !== stopRelationship.NO_DATA) {
      const direct = event?.arrival ?? event?.departure;
      predicted = epochSeconds(direct?.time);
      if (!predicted && scheduledTime) {
        predicted = direct && Object.hasOwn(direct, 'delay') ? isoTime(Date.parse(scheduledTime) + direct.delay * 1_000)
          : predictionAtStop(update, { sequence: stop.sequence, tripStops: timings, anchor: day.anchor, time: scheduledTime }).time;
      }
    }
    return { ...stop, scheduledTime, time: predicted ?? scheduledTime,
      status: predicted ? 'predicted' : scheduledTime ? 'scheduled' : 'unknown' };
  });
}

function translated(value) {
  const alternatives = value?.translation ?? [];
  return (alternatives.find(item => item.language?.startsWith('en')) ?? alternatives[0])?.text || null;
}

function scopedAlerts(snapshot, schedule, time, staleMinutes) {
  if (snapshot?.error || !snapshot?.data || !currentObservation(snapshot.data.publishedAt, time, staleMinutes)) return [];
  return snapshot.data.entities.flatMap(({ id, alert, isDeleted }) => {
    if (!alert || isDeleted) return [];
    const periods = alert.activePeriod ?? [];
    if (periods.length && !periods.some(period =>
      (Number(period.start) * 1_000 || -Infinity) <= time && (Number(period.end) * 1_000 || Infinity) >= time)) return [];
    const selectors = alert.informedEntity ?? [];
    if (selectors.length && !selectors.some(selector => {
      const { trip, stopId, routeId, agencyId, routeType, directionId } = selector;
      if (stopId && !schedule.stops.has(stopId)) return false;
      const filteredDirection = Object.hasOwn(selector, 'directionId');
      const filteredType = Object.hasOwn(selector, 'routeType');
      if (!trip && !routeId && !agencyId && !filteredDirection && !filteredType) return true;
      return schedule.entries.some(entry => (!stopId || entry.stopId === stopId || entry.parentStopId === stopId) &&
        (!routeId || entry.routeId === routeId) && (!agencyId || entry.agencyId === agencyId) &&
        (!filteredType || entry.routeType === String(routeType)) && (!filteredDirection || entry.direction === String(directionId)) &&
        (!trip?.tripId || entry.tripId === trip.tripId) && (!trip?.routeId || entry.routeId === trip.routeId) &&
        (!trip?.startDate || entry.date === trip.startDate));
    })) return [];
    const title = translated(alert.headerText);
    const description = translated(alert.descriptionText);
    return title || description ? [{ id, title, description }] : [];
  });
}

export function createTransit(sources, key, now, timetables, { positionFeeds, checkpointDirectory } = {}) {
  const busMatches = new WeakMap();
  const history = createPositionHistory(positionLayers, checkpointDirectory, now);
  const reportsBySnapshot = new WeakMap();
  const normalized = new WeakMap();
  let running = false;
  const positions = createPositionFeeds(positionLayers, {
    ...positionFeeds,
    now,
    configured: Boolean(key),
    async load(mode, signal) {
      const data = await loadFeed(positionsByMode.get(mode), 'vehicle-positions', signal);
      const time = now();
      let latestObservation = null;
      for (const { vehicle, isDeleted } of data.entities) {
        if (isDeleted || !vehicle?.position) continue;
        const observed = Number(vehicle.timestamp) * 1_000;
        if (observed > (latestObservation ?? 0) && observed <= time) latestObservation = observed;
      }
      return { ...data, latestObservation };
    },
    onSnapshot(mode, data) {
      const layer = positionsByMode.get(mode);
      const reports = prepareReports(layer, data);
      const features = reports.map(report => vehicleFeature(layer, report, []));
      normalized.set(data, { tables: [], data: { features, publishedAt: data.publishedAt } });
      enrichRoutes(layer, data, reports);
    },
  });

  function prepareReports(layer, data) {
    const reports = history.remember(layer.mode, positionReports(layer, data.entities));
    const rows = [...reports.values()].map(report => ({ ...report, earlier: history.earlier(layer.mode, report) }));
    reportsBySnapshot.set(data, rows);
    return rows;
  }

  async function preload() {
    if (!key || running) return;
    running = true;
    await history.restore();
    if (!running) return;
    positions.start();
  }

  async function stop() {
    running = false;
    positions.stop();
    await history.flush();
  }

  function feedUrl(layer, operation) {
    return `${dtpOrigin}/opendata/public-transport/gtfs/realtime/v1/${layer.mode}/${operation}`;
  }

  async function loadFeed(layer, operation, signal) {
    const apim = layer.mode === 'metro' || layer.mode === 'tram' || layer.mode === 'bus' && operation === 'trip-updates';
    const response = await sources.request(feedUrl(layer, operation), { headers: transportHeaders(key, apim), signal });
    const bytes = operation === 'vehicle-positions' ? await positionBytes(response) : new Uint8Array(await response.arrayBuffer());
    let message;
    try { message = FeedMessage.decode(bytes); } catch { throw new Error('invalid-snapshot'); }
    if (!message.header.gtfsRealtimeVersion || message.header.incrementality !== 0) throw new Error('invalid-snapshot');
    if (operation === 'vehicle-positions' && !message.entity.every(validPositionEntity)) throw new Error('invalid-snapshot');
    return { entities: message.entity, publishedAt: epochSeconds(message.header.timestamp) };
  }

  function feed(layer, operation) {
    return sources.shared(feedUrl(layer, operation), layer.interval, () => loadFeed(layer, operation));
  }

  function vehicleFeature(layer, report, tables) {
    const { id, vehicle, trip: reportedIdentity } = report;
    const { latitude, longitude, speed, bearing } = vehicle.position;
    const descriptor = vehicle.vehicle;
    const reportedTrip = vehicle.trip;
    const tripId = reportedTrip?.tripId;
    const table = tables.find(schedule => schedule.trips.has(tripId));
    const trip = table?.trips.get(tripId);
    const direction = reportedIdentity.atlasTripDirection;
    const identifiedTrip = trip && matchesTripRoute(table, trip, reportedTrip?.routeId) &&
      (direction == null || !trip.direction_id || trip.direction_id === String(direction)) ? trip : null;
    const routeId = identifiedTrip?.route_id || reportedTrip?.routeId;
    const route = table?.routes.get(routeId) ?? tables.find(schedule => schedule.routes.has(routeId))?.routes.get(routeId);
    const destination = identifiedTrip?.trip_headsign;
    const atlasBearing = Object.hasOwn(vehicle.position, 'bearing') && Number.isFinite(bearing)
      && bearing >= 0 && bearing <= 360 ? bearing : null;
    const atlasSpeed = Object.hasOwn(vehicle.position, 'speed') && Number.isFinite(speed) ? speed : null;
    const position = [longitude, latitude];
    const shapeId = identifiedTrip?.shape_id;
    const shape = layer.railModel && shapeId && table.paths.get(shapeId);
    let busPath = null;
    if (layer.mode === 'bus' && shapeId) {
      const busShape = table.paths.get(shapeId);
      if (busShape) {
        let match = busMatches.get(vehicle.position);
        if (match?.shape !== busShape) {
          match = { shape: busShape, path: busPathNear(busShape, position, atlasBearing) };
          busMatches.set(vehicle.position, match);
        }
        busPath = match.path;
      }
    }
    const animated = layer.railModel || layer.modelMinZoom;
    const earlier = animated && report.earlier;
    return point(id, longitude, latitude, {
      name: descriptor?.label ? `${descriptor.label}` : route?.route_short_name || destination || layer.title,
      route: route?.route_short_name || route?.route_long_name || routeId || null,
      destination: destination || null,
      direction: atlasBearing == null ? null : `${Math.round(atlasBearing)}°`,
      speed: atlasSpeed == null ? null : `${Math.round(atlasSpeed * 3.6)} km/h`,
      atlasObserved: epochSeconds(vehicle.timestamp),
      ...reportedIdentity,
      atlasStopSequence: Object.hasOwn(vehicle, 'currentStopSequence') ? vehicle.currentStopSequence : null,
      atlasStopId: vehicle.stopId || null,
      atlasStopped: vehicle.currentStatus === VehiclePosition.VehicleStopStatus.STOPPED_AT,
      ...(animated ? { atlasBearing, atlasSpeed } : {}),
      ...(earlier ? { atlasPreviousFix: earlier } : {}),
      ...(layer.railModel ? { atlasRailPath: railPathNear(shape, position, atlasBearing) } : {}),
      ...(busPath ? { atlasBusPath: busPath } : {}),
    });
  }

  function enrichRoutes(layer, data, reports) {
    const state = normalized.get(data);
    const tables = timetables.peek(layer.schedule);
    const last = state.pending ?? state.tables;
    if (!tables.length || last.length === tables.length && last.every((table, index) => table === tables[index])) return;
    state.pending = tables;
    void (async () => {
      const features = [];
      for (let start = 0; start < reports.length; start += 64) {
        await yieldToRequests();
        if (!running || state.pending !== tables || positions.snapshot(layer.mode).data !== data) return;
        for (const report of reports.slice(start, start + 64)) features.push(vehicleFeature(layer, report, tables));
      }
      state.tables = tables;
      state.data = { features, publishedAt: data.publishedAt };
    })().catch(() => {}).finally(() => {
      if (state.pending === tables) state.pending = null;
    });
  }

  function refreshRoutes() {
    for (const layer of positionLayers) {
      const { data } = positions.snapshot(layer.mode);
      if (data) enrichRoutes(layer, data, reportsBySnapshot.get(data));
    }
  }

  function vehicles(layer) {
    const snapshot = positions.snapshot(layer.mode);
    if (!snapshot.data) return snapshot;
    return { ...snapshot, data: normalized.get(snapshot.data).data };
  }

  async function departures(layer, stop) {
    const schedule = await timetables.forStop(layer, stop);
    if (!schedule.stops.size) return { status: 'unavailable', reason: schedule.reason, departures: [], alerts: [] };
    const [realtime, alerts] = await Promise.all([
      key ? feed(layer, 'trip-updates') : null,
      key && layer.alertFeed ? feed(layer, 'service-alerts') : null,
    ]);
    const time = now();
    const updates = new Map();
    for (const { tripUpdate, observed } of currentTripUpdates(realtime, layer, time)) {
      const { trip } = tripUpdate;
      const id = `${trip.tripId}/${trip.startDate ?? ''}`;
      if (!updates.has(id) || observed > updates.get(id).observed) updates.set(id, { tripUpdate, observed });
    }
    const occursOn = new Map();
    for (const entry of schedule.entries) {
      if (!occursOn.has(entry.tripId)) occursOn.set(entry.tripId, new Set());
      occursOn.get(entry.tripId).add(entry.date);
    }
    const departures = new Map();
    for (const entry of schedule.entries) {
      const match = updates.get(`${entry.tripId}/${entry.date}`) ??
        (occursOn.get(entry.tripId).size === 1 ? updates.get(`${entry.tripId}/`) : null);
      const update = match?.tripUpdate;
      const trip = update?.trip;
      const validTrip = trip && (!trip.routeId || trip.routeId === entry.routeId);
      const estimate = validTrip ? predictionAtStop(update, entry) : null;
      const cancelled = validTrip && ([tripRelationship.CANCELED, tripRelationship.DELETED].includes(trip.scheduleRelationship) || estimate.cancelled);
      const prediction = cancelled ? null : estimate?.time;
      const departureTime = prediction || entry.time;
      if (Date.parse(departureTime) < time || Date.parse(departureTime) > time + 2 * 3_600_000) continue;
      const id = `${entry.tripId}/${entry.date}/${entry.stopId}/${entry.sequence}`;
      departures.set(id, { id, route: entry.route, destination: entry.destination, time: departureTime,
        scheduledTime: entry.time, status: cancelled ? 'cancelled' : prediction ? 'predicted' : 'scheduled',
        observationTime: cancelled || prediction ? match.observed : null });
    }
    const added = [...updates.values()].filter(({ tripUpdate: { trip } }) =>
      [tripRelationship.ADDED, tripRelationship.UNSCHEDULED, tripRelationship.NEW].includes(trip.scheduleRelationship) && !occursOn.has(trip.tripId));
    const routeIds = [...new Set(added.map(({ tripUpdate }) => tripUpdate.trip.routeId).filter(Boolean))];
    const routes = routeIds.length ? await timetables.routesFor(layer, routeIds) : new Map();
    for (const { tripUpdate: { trip, stopTimeUpdate }, observed } of added) {
      const route = routes.get(trip.routeId);
      for (const update of stopTimeUpdate ?? []) {
        if (!schedule.stops.has(update.stopId) || [stopRelationship.SKIPPED, stopRelationship.NO_DATA].includes(update.scheduleRelationship)) continue;
        const departureTime = epochSeconds(update.departure?.time) ?? epochSeconds(update.arrival?.time);
        if (!departureTime || Date.parse(departureTime) < time || Date.parse(departureTime) > time + 2 * 3_600_000) continue;
        const id = `${trip.tripId}/${trip.startDate}/${update.stopId}/${update.stopSequence}`;
        departures.set(id, { id, route: route?.route_short_name || route?.route_long_name || trip.routeId || null,
          destination: null, time: departureTime, scheduledTime: null, status: 'predicted', observationTime: observed });
      }
    }
    const ordered = [...departures.values()].sort((a, b) => a.time.localeCompare(b.time)).slice(0, 12);
    const predictions = Boolean(realtime?.data && !realtime.error &&
      currentObservation(realtime.data.publishedAt, time, layer.staleMinutes));
    return { status: ordered.length ? 'current' : 'empty', reason: schedule.reason,
      predictionStatus: predictions ? 'current' : realtime?.error || (key ? 'unknown' : 'unconfigured'),
      fetchedAt: realtime?.fetchedAt ?? schedule.fetchedAt, publishedAt: realtime?.data?.publishedAt ?? null,
      departures: ordered, alerts: scopedAlerts(alerts, schedule, time, layer.staleMinutes) };
  }

  async function trip(layer, query) {
    const [schedule, realtime] = await Promise.all([
      timetables.forTrip(layer, query),
      key && layer.railModel ? feed(layer, 'trip-updates') : null,
    ]);
    if (schedule.status !== 'available') return schedule;
    const { timings, serviceDay, routeId, ...result } = schedule;
    const match = tripUpdateFor(realtime, layer, query, schedule, now());
    const cancelled = match && [tripRelationship.CANCELED, tripRelationship.DELETED].includes(match.tripUpdate.trip.scheduleRelationship);
    return { ...result, stops: timedStops(result.stops, timings, serviceDay, match, cancelled),
      cancelled: Boolean(cancelled), observationTime: match?.observed ?? null };
  }

  return { vehicles, departures, trip, start: preload, stop, refreshRoutes,
    validity: positions.validity, diagnostics: positions.diagnostics };
}
