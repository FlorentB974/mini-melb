import { apiUrl } from './api-url.mjs';

async function read(path, signal) {
  const response = await fetch(apiUrl(`/api/live/${path}`), { signal });
  if (!response.ok) throw new Error('Source unavailable');
  return response.json();
}

export const loadMetroLiveLayer = (id, signal, params) =>
  read(params ? `${id}?${new URLSearchParams(params)}` : id, signal);

export function metroStatus(state, sceneOnly, sceneOpen) {
  if (!state) return 'Layer off';
  const result = state.result;
  if (result?.reason === 'unconfigured') return 'Source needs an API key';
  if (state.error || result?.status === 'unavailable') return 'Source unavailable';
  if (sceneOnly && !sceneOpen) return 'Opening aircraft view…';
  if (state.loading && !result) return 'Checking source…';
  if (result?.status === 'empty' || state.viewEmpty) return 'No reports in view';
  if (result?.status === 'stale') return 'Delayed';
  if (result?.status === 'published') return 'Recently published';
  if (result?.status === 'current') return 'Up to date';
  return 'Observation time unavailable';
}

export function drawDepartures(section, properties, { tag, link, formatTime, transportModes, timetableMessage = null }) {
  const stopMode = { 'Metro Train': 'metro', 'Metro Tram': 'tram', 'Metro Bus': 'bus' }[properties.mode];
  if (!stopMode || !properties.stop_id) return null;
  let mode = stopMode;
  let request;
  let checked = 0;
  let closed = false;
  const loading = 'Loading departures…';
  const status = tag('p', timetableMessage ?? loading);
  status.setAttribute('role', 'status');
  const list = tag('ul', null, 'departure-list');
  const alerts = tag('div', null, 'departure-alerts');
  const modes = tag('div', null, 'departure-modes');
  const buttons = new Map();
  if (stopMode === 'metro') {
    for (const [value, label] of [['metro', 'Metro'], ['vline', 'V/Line']]) {
      const button = tag('button', label, 'record-control');
      button.type = 'button';
      button.disabled = Boolean(timetableMessage);
      button.setAttribute('aria-pressed', String(mode === value));
      button.addEventListener('click', () => {
        if (mode === value) return;
        mode = value;
        for (const [key, control] of buttons) control.setAttribute('aria-pressed', String(key === mode));
        request?.abort();
        request = null;
        checked = 0;
        list.replaceChildren();
        alerts.replaceChildren();
        status.textContent = loading;
        void refresh();
      });
      buttons.set(value, button);
      modes.append(button);
    }
  }
  section.append(tag('h3', 'Departures'), modes, status, list, alerts,
    link('Transport Victoria timetable', 'https://opendata.transport.vic.gov.au/dataset/gtfs-schedule'));

  async function refresh() {
    if (closed || timetableMessage || document.hidden || request || Date.now() - checked < transportModes[mode].interval) return;
    const controller = new AbortController();
    request = controller;
    checked = Date.now();
    try {
      const query = new URLSearchParams({ stop: properties.stop_id, mode });
      const result = await read(`departures?${query}`, controller.signal);
      if (controller.signal.aborted) return;
      const note = result.reason === 'unverified-stop' ? 'No verified timetable match for this stop.'
        : result.status === 'unavailable' ? 'Departures unavailable.'
          : result.status === 'empty' ? 'No departures reported in the next two hours.'
            : result.predictionStatus !== 'current' ? 'Showing scheduled times where predictions are unavailable.' : '';
      if (status.textContent !== note) status.textContent = note;
      list.replaceChildren(...result.departures.map(departure => {
        const item = tag('li');
        const summary = [departure.route, departure.destination].filter(Boolean).join(' · ') || 'Service';
        const minuteDifference = departure.scheduledTime && Math.round((Date.parse(departure.time) - Date.parse(departure.scheduledTime)) / 60_000);
        const difference = departure.status === 'predicted' && minuteDifference
          ? ` · ${Math.abs(minuteDifference)} min ${minuteDifference > 0 ? 'late' : 'early'}` : '';
        const label = { scheduled: 'Scheduled', predicted: 'Predicted', cancelled: 'Cancelled' }[departure.status];
        item.append(tag('strong', summary), tag('span', `${formatTime(departure.time)} · ${label}${difference}`));
        if (departure.observationTime) item.append(tag('span', `Reported · ${formatTime(departure.observationTime)}`));
        return item;
      }));
      alerts.replaceChildren(...result.alerts.map(alert => {
        const item = tag('div');
        if (alert.title) item.append(tag('strong', alert.title));
        if (alert.description && alert.description !== alert.title) item.append(tag('p', alert.description));
        return item;
      }));
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = 'Departures unavailable.';
      list.replaceChildren();
      alerts.replaceChildren();
    } finally {
      if (request === controller) request = null;
    }
  }

  const timer = setInterval(refresh, 5_000);
  document.addEventListener('visibilitychange', refresh);
  void refresh();
  return {
    setTimetableMessage(message) {
      if (timetableMessage === message) return;
      const wasBlocked = Boolean(timetableMessage);
      timetableMessage = message;
      status.textContent = timetableMessage ?? loading;
      if (wasBlocked === Boolean(timetableMessage)) return;
      for (const button of buttons.values()) button.disabled = Boolean(timetableMessage);
      if (timetableMessage) {
        request?.abort();
        request = null;
        list.replaceChildren();
        alerts.replaceChildren();
      } else {
        checked = 0;
        void refresh();
      }
    },
    close() {
      closed = true;
      request?.abort();
      request = null;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    },
  };
}
