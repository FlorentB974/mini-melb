import { DatabaseSync } from 'node:sqlite';
import { isoTime } from './source.mjs';
import { bundledModes, createBundledStops, matchesTripRoute, scheduleOrder, serviceDays, tripServiceDay } from './timetable.mjs';
import { timetableSchemaVersion } from './timetable-schema.mjs';

const hour = 3_600_000;
const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const versionPattern = /^[0-9a-f]{64}$/;

function lookup(statement, feed, limit, read = (statement, id) => statement.get(feed, id)) {
  const values = new Map();
  return {
    get(id) {
      if (!id) return undefined;
      if (values.has(id)) return values.get(id);
      const value = read(statement, id);
      if (values.size >= limit) values.delete(values.keys().next().value);
      values.set(id, value);
      return value;
    },
    has(id) { return Boolean(this.get(id)); },
  };
}

function prepare(db) {
  return {
    trip: db.prepare('SELECT * FROM trips WHERE feed = ? AND trip_id = ?'),
    route: db.prepare('SELECT * FROM routes WHERE feed = ? AND route_id = ?'),
    calendar: db.prepare('SELECT * FROM calendar WHERE feed = ? AND service_id = ?'),
    exception: db.prepare('SELECT exception_type FROM exceptions WHERE feed = ? AND service_id = ? AND date = ?'),
    stop: db.prepare('SELECT * FROM stops WHERE feed = ? AND stop_id = ?'),
    children: db.prepare("SELECT stop_id FROM stops WHERE feed = ? AND parent_station = ? AND parent_station <> ''"),
    timings: db.prepare(`SELECT stop_id AS stopId, sequence, offset, arrival_offset AS arrivalOffset
      FROM stop_times WHERE feed = ? AND trip_id = ? ORDER BY sequence`),
    stops: db.prepare(`SELECT st.stop_id AS id, st.sequence, COALESCE(NULLIF(s.stop_name, ''), NULLIF(parent.stop_name, ''), s.stop_id) AS name,
      CASE WHEN s.longitude IS NULL THEN parent.longitude ELSE s.longitude END AS lon,
      CASE WHEN s.latitude IS NULL THEN parent.latitude ELSE s.latitude END AS lat
      FROM stop_times st JOIN stops s ON s.feed = st.feed AND s.stop_id = st.stop_id
      LEFT JOIN stops parent ON parent.feed = s.feed AND parent.stop_id = s.parent_station
      WHERE st.feed = ? AND st.trip_id = ? AND (st.pickup <> '1' OR st.dropoff <> '1') ORDER BY st.sequence`),
    shape: db.prepare('SELECT longitude, latitude FROM shapes WHERE feed = ? AND shape_id = ? ORDER BY sequence'),
    metroShape: db.prepare(`SELECT longitude, latitude FROM shapes WHERE feed = ? AND shape_id = ?
      AND longitude BETWEEN 144 AND 147 AND latitude BETWEEN -39 AND -37 ORDER BY sequence`),
    departures: Object.fromEntries(weekdays.map(weekday => [weekday, db.prepare(`
      SELECT st.trip_id AS tripId, st.stop_id AS stopId, st.sequence, st.offset, st.arrival_offset AS arrivalOffset,
        st.headsign, t.route_id AS routeId, t.direction_id AS direction, r.agency_id AS agencyId, r.route_type AS routeType,
        COALESCE(NULLIF(r.route_short_name, ''), NULLIF(r.route_long_name, ''), t.route_id) AS route,
        COALESCE(NULLIF(st.headsign, ''), NULLIF(t.trip_headsign, '')) AS destination
      FROM stop_times st JOIN trips t ON t.feed = st.feed AND t.trip_id = st.trip_id
      JOIN routes r ON r.feed = t.feed AND r.route_id = t.route_id
      LEFT JOIN exceptions e ON e.feed = t.feed AND e.service_id = t.service_id AND e.date = ?
      LEFT JOIN calendar c ON c.feed = t.feed AND c.service_id = t.service_id
      WHERE st.feed = ? AND st.stop_id = ? AND st.pickup <> '1' AND st.offset IS NOT NULL AND st.offset BETWEEN ? AND ?
        AND (e.exception_type = '1' OR (e.exception_type IS NULL AND c.${weekday} = '1' AND ? BETWEEN c.start_date AND c.end_date))`)])),
  };
}

function feedsFor(db, groups) {
  const sql = prepare(db);
  return new Map(groups.map(group => {
    const paths = lookup(sql.metroShape, group, 256, (statement, id) => {
      const kept = [];
      for (const { longitude, latitude } of statement.iterate(group, id)) {
        const last = kept.at(-1);
        if (!last || Math.hypot((last[0] - longitude) * .79, last[1] - latitude) >= .00009) kept.push([longitude, latitude]);
      }
      return kept.length >= 2 ? kept : undefined;
    });
    return [group, {
      group, sql, paths,
      trips: lookup(sql.trip, group, 4096),
      routes: lookup(sql.route, group, 1024),
      calendar: lookup(sql.calendar, group, 128),
      exceptions: { get(key) {
        const separator = key.lastIndexOf('/');
        return sql.exception.get(group, key.slice(0, separator), key.slice(separator + 1))?.exception_type;
      } },
      timings: lookup(sql.timings, group, 128, (statement, id) => statement.all(group, id)),
    }];
  }));
}

export function openTimetable(path, version, groups, { checkIntegrity = false } = {}) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const metadata = db.prepare('SELECT version, checksum FROM generation').get();
    const feeds = db.prepare('SELECT id FROM feeds ORDER BY id').all().map(feed => feed.id);
    if (db.prepare('PRAGMA user_version').get().user_version !== timetableSchemaVersion ||
        metadata?.version !== version || !versionPattern.test(metadata.checksum) || !feeds.length ||
        feeds.some(feed => !/^[1-6]$/.test(feed)) || (groups && feeds.join(',') !== groups.join(','))) {
      throw new Error('Timetable generation does not match its manifest');
    }
    if (checkIntegrity && db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
      throw new Error('Timetable generation failed the integrity check');
    }
    return { tables: feedsFor(db, feeds), close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

function tripPath(table, trip) {
  const { group, sql } = table;
  const stops = sql.stops.all(group, trip.trip_id).map(({ lon, lat, ...stop }) => ({ ...stop,
    coordinates: lon == null || lat == null ? null : [lon, lat] }));
  const shape = trip.shape_id ? sql.shape.all(group, trip.shape_id).map(row => [row.longitude, row.latitude]) : [];
  if (!stops.length && shape.length < 2) return null;
  const route = table.routes.get(trip.route_id);
  const path = shape.length >= 2 ? shape : stops.map(stop => stop.coordinates).filter(Boolean);
  return {
    route: route?.route_short_name || route?.route_long_name || trip.route_id,
    destination: trip.trip_headsign || stops.at(-1)?.name || null,
    geometry: path.length < 2 ? null : { type: 'LineString', coordinates: path },
    approximate: shape.length < 2 && path.length >= 2,
    stops,
    timings: table.timings.get(trip.trip_id),
  };
}

function verifiedStop(stop, coordinates) {
  return stop?.longitude != null && stop.latitude != null &&
    Math.hypot((stop.longitude - coordinates[0]) * .79, stop.latitude - coordinates[1]) <= .0045;
}

export function timetableQueries(active) {
  const getBundledStops = createBundledStops();
  function peek(groups) {
    const tables = active()?.index.tables;
    return tables ? groups.map(group => tables.get(group)).filter(Boolean) : [];
  }

  function forTrip(layer, { id, route, direction, date }, time) {
    for (const table of peek(scheduleOrder(layer, id))) {
      const trip = table.trips.get(id);
      if (!trip || !matchesTripRoute(table, trip, route) ||
          (direction !== null && trip.direction_id && trip.direction_id !== direction)) continue;
      const result = tripPath(table, trip);
      if (result) return { status: 'available', ...result, routeId: trip.route_id,
        serviceDay: tripServiceDay(table, trip, result.timings, time, date) };
    }
    return { status: 'unavailable', reason: active() ? 'unmatched-trip' : 'schedule-unavailable' };
  }

  async function forStop(layer, id, time) {
    const bundled = (await getBundledStops()).get(bundledModes[layer.mode])?.get(id);
    const stops = new Set();
    const entries = [];
    if (!bundled) return { reason: 'unverified-stop', stops, entries };
    const approved = active();
    if (!approved) return { reason: 'schedule-unavailable', stops, entries };
    const days = serviceDays(time);
    for (const { group, sql, timings } of peek(layer.schedule)) {
      const requested = sql.stop.get(group, id);
      if (!verifiedStop(requested, bundled.geometry.coordinates)) continue;
      for (const stop of [id, ...sql.children.all(group, id).map(row => row.stop_id)]) {
        stops.add(stop);
        const parentStopId = stop === id ? requested.parent_station : id;
        for (const day of days) {
          const rows = sql.departures[day.weekday].all(day.date, group, stop, time - 12 * hour - day.anchor,
            time + 4 * hour - day.anchor, day.date);
          for (const row of rows) entries.push({ ...row, parentStopId, date: day.date, anchor: day.anchor,
            time: isoTime(day.anchor + row.offset), tripStops: timings.get(row.tripId) });
        }
      }
    }
    return { stops, entries, fetchedAt: approved.generatedAt, reason: stops.size ? null : 'unverified-stop' };
  }

  function routesFor(layer, ids) {
    const tables = peek(layer.schedule);
    return new Map(ids.map(id => [id, tables.find(table => table.routes.has(id))?.routes.get(id)]));
  }

  return { forStop, forTrip, routesFor };
}
