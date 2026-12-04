import { apiUrl } from './api-url.mjs';

const checkIntervalMs = 5_000;
const maxDelayMs = 2_147_483_647;

function retryDelay(response, body) {
  const header = response.headers.get('retry-after');
  const seconds = Number(header ?? body?.retryAfterSeconds);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  return Math.max(0, Date.parse(header) - Date.now()) || 0;
}

function timetableStatus(response, body) {
  if (response?.status === 200 && body?.status === 'ready') return { phase: 'ready' };
  if (response?.status !== 503 || body?.status !== 'waiting') return { phase: 'unavailable' };
  // The backend checks the timetable before checking the positions.
  if (body.reason === 'transport') return { phase: 'ready' };
  if (body.reason === 'configuration') return { phase: 'configuration' };
  if (body.reason !== 'timetable') return { phase: 'unavailable' };
  const { phase, receivedBytes, totalBytes } = body.progress ?? {};
  if (phase === 'downloading') return { phase, receivedBytes, totalBytes };
  if (phase === 'indexing' || phase === 'retrying') return { phase };
  return { phase: 'checking' };
}

export function watchTimetable({ onStatus }) {
  let timer;
  let checking = false;
  let stopped = false;
  let failures = 0;
  let retryAt = 0;

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(check, Math.min(ms, maxDelayMs));
  }

  async function check() {
    if (stopped || checking) return;
    if (Date.now() < retryAt) {
      schedule(retryAt - Date.now());
      return;
    }
    checking = true;
    clearTimeout(timer);
    let response, body;
    try {
      response = await fetch(apiUrl('/api/ready'), { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
      body = await response.json();
    } catch {
      // A dropped connection or invalid response is retried with backoff.
    } finally {
      checking = false;
    }
    if (stopped) return;

    const status = timetableStatus(response, body);
    const hint = response ? retryDelay(response, body) : 0;
    if (['retrying', 'configuration', 'unavailable'].includes(status.phase)) {
      const backoff = Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5));
      retryAt = Date.now() + Math.max(hint, backoff);
      schedule(retryAt - Date.now());
    } else {
      failures = 0;
      retryAt = 0;
      schedule(Math.max(checkIntervalMs, hint));
    }
    onStatus(status);
  }

  function onVisibilityChange() {
    if (!document.hidden) void check();
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  onStatus({ phase: 'checking' });
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
