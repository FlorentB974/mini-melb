import { apiUrl } from './api-url.mjs';
import { emptyCollection } from './city-data.mjs';

const source = 'selected-vehicle-trip';
const arrow = 'selected-vehicle-direction';
const stopFilter = ['==', ['geometry-type'], 'Point'];
const timeOfDay = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit' });
const timingLabels = { predicted: 'Live estimate', scheduled: 'Scheduled', skipped: 'Skipped', cancelled: 'Cancelled' };

function addRouteLayers(map, data, color, approximate, before) {
  if (!map.hasImage(arrow)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#211a36';
    ctx.beginPath();
    ctx.moveTo(12, 7);
    ctx.lineTo(21, 16);
    ctx.lineTo(12, 25);
    ctx.stroke();
    map.addImage(arrow, ctx.getImageData(0, 0, 32, 32), { pixelRatio: 2 });
  }
  map.addSource(source, { type: 'geojson', data });
  const line = ['==', ['geometry-type'], 'LineString'];
  const pathLayout = { 'line-cap': 'round', 'line-join': 'round' };
  const stroke = ['interpolate', ['linear'], ['zoom'], 9, 3.5, 16, 6];
  map.addLayer({
    id: `${source}-casing`, source, type: 'line', filter: line, layout: pathLayout,
    paint: { 'line-color': '#211a36', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 6, 16, 9] },
  }, before);
  map.addLayer({
    id: `${source}-line`, source, type: 'line', filter: line, layout: pathLayout,
    paint: { 'line-color': color, 'line-width': stroke, ...(approximate ? { 'line-dasharray': [2, 2] } : {}) },
  }, before);
  map.addLayer({
    id: `${source}-arrows`, source, type: 'symbol',
    filter: ['all', line, ['!', ['get', 'approximate']]],
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 85, 'icon-image': arrow,
      'icon-keep-upright': false, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  }, before);
  map.addLayer({
    id: `${source}-stops`, source, type: 'circle', filter: stopFilter,
    paint: { 'circle-radius': ['case', ['get', 'reference'], 5.5, ['get', 'terminal'], 4.5, 3],
      'circle-color': ['case', ['get', 'reference'], '#ffe7af', '#211a36'],
      'circle-stroke-color': color, 'circle-stroke-width': 1.5 },
  }, before);
  map.addLayer({
    id: `${source}-names`, source, type: 'symbol', minzoom: 14, filter: stopFilter,
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11,
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': .8, 'text-padding': 4,
      'symbol-sort-key': ['case', ['get', 'reference'], 0, ['get', 'terminal'], 1, 2] },
    paint: { 'text-color': '#fff0e8', 'text-halo-color': '#211a36', 'text-halo-width': 1.5 },
  }, before);
}

function stopReference(stops, properties) {
  if (properties.atlasStatus !== 'current') return null;
  const { atlasStopSequence: sequence, atlasStopId: id } = properties;
  const matches = stops.filter(stop => (sequence != null || id) &&
    (sequence == null || stop.sequence === sequence) && (!id || stop.id === id));
  return matches.length === 1 ? matches[0] : null;
}

function upcomingStops(stops, reference, now) {
  return stops.filter(stop => reference ? stop.sequence >= reference.sequence : Date.parse(stop.time) >= now);
}

export function createVehicleTripView(map, { tag, link, fit, formatTime }) {
  let current;
  let expandedTrip;

  function clear({ preserveExpanded = false } = {}) {
    expandedTrip = preserveExpanded && current?.fullTimetable.open ? current.key : null;
    current?.controller?.abort();
    current = null;
    if (!map.getSource(source)) return;
    for (const layer of ['names', 'stops', 'arrows', 'line', 'casing']) map.removeLayer(`${source}-${layer}`);
    map.removeSource(source);
  }

  function update(view) {
    const { trip, properties } = view;
    if (!trip) return;
    const reported = stopReference(trip.stops, properties);
    const now = Date.now();
    const upcoming = upcomingStops(trip.stops, reported, now);
    const next = trip.cancelled ? null : upcoming.find(stop => stop.status !== 'skipped');
    const delayed = view.delayed || now - Date.parse(trip.observationTime) > view.staleAfter;
    const progress = trip.cancelled ? (delayed ? 'The last update marked this service cancelled.' : 'This service is cancelled.')
      : reported && properties.atlasStopped ? `At ${reported.name}` : '';
    const when = formatTime(trip.observationTime);
    view.tripUpdate.textContent = when ? `${delayed ? 'Last trip update' : 'Trip update'} · ${when}` : '';
    view.tripUpdate.hidden = !when;
    const timetableKey = JSON.stringify([Boolean(delayed), next?.sequence, upcoming.slice(0, 5).map(stop => stop.sequence),
      trip.stops.map(stop => [stop.sequence, stop.name, stop.time, stop.status])]);
    if (view.timetableKey !== timetableKey) {
      view.timetableKey = timetableKey;
      view.allStops.replaceChildren(...trip.stops.map(stop => stopItem(stop, next, delayed)));
      view.fullTimetable.hidden = !trip.stops.length;
      view.stopSummary.textContent = `Full timetable (${trip.stops.length} stops)`;
      view.upcoming.replaceChildren(...upcoming.slice(0, 5).map(stop => stopItem(stop, next, delayed)));
      view.upcoming.hidden = !upcoming.length;
      view.noUpcoming.hidden = Boolean(upcoming.length);
      view.noUpcoming.textContent = trip.stops.length ? 'No upcoming stops with times available.' : 'The timetable has no stops for this trip.';
    }
    view.progress.textContent = progress;
    view.progress.hidden = !progress;
    if (view.reference === next && view.drawnTrip === trip) return;
    view.reference = next;
    view.drawnTrip = trip;
    const features = trip.geometry ? [{ type: 'Feature', geometry: trip.geometry, properties: { approximate: trip.approximate } }] : [];
    for (const [index, stop] of trip.stops.entries()) {
      const reference = stop === next;
      if (stop.coordinates) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: stop.coordinates },
        properties: { name: stop.name, reference, terminal: index === 0 || index === trip.stops.length - 1 } });
    }
    const data = emptyCollection(features);
    view.data = data;
    const existing = map.getSource(source);
    if (existing) existing.setData(data);
    else if (features.length) addRouteLayers(map, data, view.color, trip.approximate, map.getLayer(view.before)?.id);
  }

  function stopItem(stop, next, delayed) {
    const item = tag('li');
    if (stop === next) item.setAttribute('aria-current', 'step');
    const timing = tag('span', null, 'trip-stop-time');
    if (stop.time) {
      const time = tag('time', timeOfDay.format(new Date(stop.time)));
      time.dateTime = stop.time;
      timing.append(time);
    }
    timing.append(tag('small', delayed && stop.status === 'predicted' ? 'Last estimate' : timingLabels[stop.status] || 'Time unavailable'));
    item.append(tag('span', stop.name), timing);
    return item;
  }

  async function load(view) {
    if (view.controller) return;
    const controller = new AbortController();
    view.controller = controller;
    view.requestedAt = Date.now();
    if (!view.trip) view.status.textContent = 'Loading route and stop times…';
    view.retry.hidden = true;
    try {
      const response = await fetch(apiUrl(`/api/live/trip?${view.query}`), { signal: controller.signal });
      if (!response.ok) throw new Error('Timetable unavailable');
      const result = await response.json();
      if (current !== view || controller.signal.aborted) return;
      if (result.status !== 'available') {
        if (result.reason === 'schedule-unavailable') throw new Error('Timetable unavailable');
        view.status.hidden = false;
        view.status.textContent = 'No timetable match for this trip.';
        view.delayed = true;
        update(view);
        return;
      }
      view.status.hidden = true;
      setHeading(view, result);
      if (!view.trip) {
        view.section.append(view.progress, view.tripUpdate, tag('h4', 'Next stops'), view.upcoming, view.noUpcoming, view.fitButton,
          view.fullTimetable, view.approximate, link('Transport Victoria timetable', 'https://opendata.transport.vic.gov.au/dataset/gtfs-schedule'));
      }
      view.trip = result;
      view.delayed = false;
      view.fitButton.hidden = !result.geometry && !result.stops.some(stop => stop.coordinates);
      view.approximate.hidden = !result.approximate;
      update(view);
    } catch {
      if (current !== view || controller.signal.aborted) return;
      view.status.hidden = false;
      view.status.textContent = 'The timetable could not load.';
      view.retry.hidden = false;
      view.delayed = true;
      update(view);
    } finally {
      if (view.controller === controller) view.controller = null;
    }
  }

  function setHeading(view, { route, destination }) {
    if (view.tram) {
      view.tram.renderHeading({ route: route || view.properties.route, destination: destination || view.properties.destination });
      view.route.textContent = view.tram.type || '';
      view.route.hidden = !view.tram.type;
      return;
    }
    view.route.textContent = route || '';
    view.route.hidden = !route;
    view.destination.textContent = destination ? `Towards ${destination}` : '';
    view.destination.hidden = !destination;
  }

  function show(layer, properties, before, tram) {
    const { atlasTripId: trip, atlasRouteId: route, atlasTripDirection: direction, atlasTripDate: date, atlasTripStart: start } = properties;
    const key = JSON.stringify([layer.mode, trip, route, direction, date, start]);
    if (current?.key === key) {
      current.properties = properties;
      current.tram = tram;
      if (tram || !current.trip) setHeading(current, current.trip ?? properties);
      update(current);
      return current.section;
    }
    const keepExpanded = expandedTrip === key;
    clear();
    const section = tag('section', null, 'vehicle-trip');
    const status = tag('p');
    const routeName = tag('h3');
    const destination = tram ? null : tag('p', null, 'trip-destination');
    const retry = tag('button', 'Retry timetable', 'record-control');
    retry.type = 'button';
    retry.hidden = true;
    status.setAttribute('role', 'status');
    section.append(routeName);
    if (destination) section.append(destination);
    section.append(status, retry);
    const fitButton = tag('button', 'Fit route on map', 'record-control');
    fitButton.type = 'button';
    const fullTimetable = tag('details');
    fullTimetable.open = keepExpanded;
    const stopSummary = tag('summary');
    const allStops = tag('ol', null, 'trip-stops');
    const upcoming = tag('ol', null, 'trip-stops trip-upcoming');
    allStops.setAttribute('role', 'list');
    upcoming.setAttribute('role', 'list');
    fullTimetable.append(stopSummary, allStops);
    const view = { key, section, status, retry, properties, before, color: layer.color, route: routeName, destination, tram,
      interval: layer.interval,
      progress: tag('p'), tripUpdate: tag('p'), staleAfter: layer.staleMinutes * 60_000, upcoming, noUpcoming: tag('p'),
      fitButton, fullTimetable, stopSummary, allStops, approximate: tag('p', 'Dashed line connects scheduled stops.') };
    fitButton.onclick = () => fit(view.data);
    current = view;
    setHeading(view, properties);
    if (trip) {
      const query = new URLSearchParams({ mode: layer.mode, trip });
      if (route) query.set('route', route);
      if (direction != null) query.set('direction', direction);
      if (/^\d{8}$/.test(date ?? '')) query.set('date', date);
      if (/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(start ?? '')) query.set('start', start);
      view.query = query;
      retry.onclick = () => void load(view);
      void load(view);
    } else status.textContent = 'No scheduled trip in this vehicle report.';
    return section;
  }

  function refresh(force = false) {
    if (!current?.query || document.hidden) return;
    if (force || Date.now() - current.requestedAt >= current.interval) void load(current);
  }

  return { show, clear, refresh };
}
