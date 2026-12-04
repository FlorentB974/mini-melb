export const dtpOrigin = 'https://api.opendata.transport.vic.gov.au';

export function transportHeaders(key, apim) {
  // The portal documents KeyID, while older operation schemas also declare the APIM header.
  return apim ? { KeyID: key, 'Ocp-Apim-Subscription-Key': key } : { KeyID: key };
}

export function isoTime(value) {
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : null;
}

export function epochSeconds(value) {
  const seconds = Number(value);
  return seconds > 0 ? isoTime(seconds * 1_000) : null;
}

const melbourneOffset = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', timeZoneName: 'longOffset' });

function offsetAt(time) {
  const zone = melbourneOffset.formatToParts(time).find(part => part.type === 'timeZoneName').value;
  const [, sign, hours, minutes] = /^GMT([+-])(\d{2}):(\d{2})$/.exec(zone);
  return (Number(hours) * 60 + Number(minutes)) * 60_000 * (sign === '-' ? -1 : 1);
}

export function melbourneRoadTime(value, end = false) {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) return isoTime(value);
  const wall = Date.parse(`${value}Z`);
  if (!Number.isFinite(wall)) return null;
  const offsets = new Set([offsetAt(wall - 86_400_000), offsetAt(wall + 86_400_000)]);
  const candidates = [...offsets].map(offset => wall - offset).filter(time => time + offsetAt(time) === wall);
  return candidates.length ? isoTime(end ? Math.max(...candidates) : Math.min(...candidates)) : null;
}

export function createSources(fetchImpl, now) {
  const cache = new Map();

  async function request(url, { timeout = 12_000, signal = AbortSignal.timeout(timeout), ...options } = {}) {
    const response = await fetchImpl(url, { redirect: 'error', ...options, signal });
    if (!response.ok) {
      const error = new Error(response.status === 429 ? 'rate-limited' : 'unavailable');
      const retry = response.headers.get('Retry-After');
      const retryAt = /^\d+$/.test(retry ?? '') ? now() + Number(retry) * 1_000 : Date.parse(retry ?? '');
      if (Number.isFinite(retryAt)) error.retryAt = retryAt;
      await response.body?.cancel().catch(() => {});
      throw error;
    }
    return response;
  }

  function shared(key, interval, load, version) {
    let state = cache.get(key);
    if (!state || state.version !== version) {
      state = { next: 0, last: null, pending: null, version };
      cache.set(key, state);
    }
    if (state.pending) return state.pending;
    const started = now();
    if (state.last && started < state.next) return Promise.resolve(state.last);
    state.pending = Promise.resolve().then(load).then(data => {
      state.last = { data, fetchedAt: isoTime(now()), error: null };
      state.next = started + interval;
      return state.last;
    }, error => {
      const failed = now();
      const delay = Math.min(interval, 5 * 60_000);
      state.next = Math.max(started + delay, failed + 15_000, error?.retryAt ?? 0);
      state.last = { ...state.last, error: error?.message === 'rate-limited' ? 'rate-limited' : 'unavailable' };
      return state.last;
    }).finally(() => { state.pending = null; });
    return state.pending;
  }

  return { request, shared };
}

export function point(id, longitude, latitude, properties) {
  if (!id || !Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null;
  return { type: 'Feature', id: String(id), geometry: { type: 'Point', coordinates: [longitude, latitude] }, properties };
}
