import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { melbourneReadingTime } from '../shared/melbourne-time.mjs';

export const scheduleUrl = 'https://opendata.transport.vic.gov.au/dataset/3f4e292e-7f8a-4ffe-831f-1953be0fe448/resource/8af7737c-5c9e-4022-aa98-911aa04370a7/download/gtfs.zip';
export const fallbackScheduleUrl = 'https://data.ptv.vic.gov.au/downloads/gtfs.zip';
const metroStopsFile = new URL('../shared/transport-stops.json.gz', import.meta.url);
const day = 86_400_000;
const weekdayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' });
export const bundledModes = { tram: 'Metro Tram', metro: 'Metro Train', bus: 'Metro Bus', vline: 'Metro Train' };

export function serviceDays(now) {
  const centre = Date.parse(`${localDate.format(now)}T00:00:00Z`);
  return [-2, -1, 0, 1].map(offset => {
    const date = new Date(centre + offset * day);
    const formatted = date.toISOString().slice(0, 10);
    // GTFS defines a service day relative to local noon, including on DST transitions.
    return { date: formatted.replaceAll('-', ''), weekday: weekdayNames[date.getUTCDay()],
      anchor: Date.parse(melbourneReadingTime(formatted, 12)) - day / 2 };
  });
}

export function departureOffset(value) {
  const parts = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(value ?? '');
  if (!parts) return null;
  const [, hours, minutes, seconds] = parts;
  return (Number(hours) * 3_600 + Number(minutes) * 60 + Number(seconds)) * 1_000;
}

function isRunning(timetable, serviceId, day) {
  const exception = timetable.exceptions.get(`${serviceId}/${day.date}`);
  if (exception) return exception === '1';
  const service = timetable.calendar.get(serviceId);
  return service && service.start_date <= day.date && service.end_date >= day.date && service[day.weekday] === '1';
}

export function coordinates(lon, lat) {
  if (!lon?.trim() || !lat?.trim()) return null;
  const point = [Number(lon), Number(lat)];
  return point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90 ? point : null;
}

export function tripServiceDay(table, trip, timings, time, date) {
  const days = serviceDays(time);
  if (date) {
    const day = days.find(day => day.date === date);
    return day && isRunning(table, trip.service_id, day) ? day : null;
  }
  const offsets = timings.map(stop => stop.offset).filter(offset => offset != null);
  if (!offsets.length) return null;
  return days.find(day => isRunning(table, trip.service_id, day) &&
    day.anchor + offsets[0] <= time + 15 * 60_000 && day.anchor + offsets.at(-1) >= time - 2 * 3_600_000) ?? null;
}

export function scheduleOrder(layer, tripId) {
  const group = /^0?(\d+)-/.exec(tripId)?.[1];
  if (!layer.schedule.includes(group)) return layer.schedule;
  return [group, ...layer.schedule.filter(value => value !== group)];
}

export function matchesTripRoute(table, trip, reportedRoute) {
  return !reportedRoute || trip.route_id === reportedRoute ||
    table.routes.get(trip.route_id)?.route_short_name === reportedRoute;
}

export function createBundledStops() {
  let bundledStops;
  return function getBundledStops() {
    bundledStops ??= readFile(metroStopsFile).then(data => {
      const grouped = new Map();
      for (const feature of JSON.parse(gunzipSync(data)).features) {
        const { mode, stop_id: id } = feature.properties;
        if (!grouped.has(mode)) grouped.set(mode, new Map());
        grouped.get(mode).set(String(id), feature);
      }
      return grouped;
    });
    return bundledStops;
  };
}
