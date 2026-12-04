import { isoTime } from './source.mjs';

// Publication cadence is independent of the age of any individual fix.
const freshness = { metro: 90_000, bus: 90_000, tram: 180_000, vline: 180_000 };
const clockSkew = 10_000;
const maxBackoff = 5 * 60_000;
const maxRetryHint = 15 * 60_000;

function current(state, time) {
  return Boolean(state.last && time < state.last.validUntil && state.last.published <= time + clockSkew);
}

export function createPositionFeeds(layers, { configured, load, now, onSnapshot, intervals = {}, timeoutMs = 12_000 }) {
  const states = new Map(layers.map(({ mode, interval }) => [mode, {
    interval: intervals[mode] ?? interval, last: null, outcome: 'waiting', failures: 0,
    attemptedAt: null, elapsedMs: null, nextAttemptAt: null, timer: null,
  }]));
  let lifecycle;

  async function poll(mode, state, signal) {
    if (signal.aborted) return;
    const started = now();
    const startedMonotonic = performance.now();
    const timeout = AbortSignal.timeout(timeoutMs);
    state.attemptedAt = started;
    let retryAt = 0;
    try {
      const data = await load(mode, AbortSignal.any([signal, timeout]));
      if (signal.aborted) return;
      timeout.throwIfAborted();
      const received = now();
      const published = Date.parse(data.publishedAt ?? '');
      const validUntil = Math.min(published, received) + freshness[mode];
      if (!Number.isFinite(validUntil) || published > received + clockSkew || validUntil <= received ||
          published < (state.last?.published ?? 0)) throw new Error('invalid-snapshot');
      if (published !== state.last?.published) {
        onSnapshot(mode, data);
        state.last = { data, published, validUntil, fetchedAt: isoTime(received) };
      } else state.last.fetchedAt = isoTime(received);
      state.outcome = 'ok';
      state.failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      state.failures++;
      state.outcome = timeout.aborted ? 'timeout'
        : ['rate-limited', 'invalid-snapshot'].includes(error?.message) ? error.message : 'unavailable';
      retryAt = Math.min(now() + maxRetryHint, error?.retryAt ?? 0);
    }
    state.elapsedMs = Math.round(performance.now() - startedMonotonic);
    const time = now();
    const delay = state.failures ? Math.max(state.interval, Math.min(maxBackoff, state.interval * 2 ** (state.failures - 1))) : 0;
    const next = Math.max(started + state.interval, time + delay, retryAt);
    state.nextAttemptAt = next;
    state.timer = setTimeout(() => void poll(mode, state, signal), next - time);
    state.timer.unref();
  }

  function start() {
    if (!configured || lifecycle) return;
    lifecycle = new AbortController();
    for (const [mode, state] of states) void poll(mode, state, lifecycle.signal);
  }

  function stop() {
    lifecycle?.abort();
    lifecycle = null;
    for (const state of states.values()) clearTimeout(state.timer);
  }

  function snapshot(mode) {
    const state = states.get(mode);
    return { data: state.last?.data, fetchedAt: state.last?.fetchedAt,
      error: current(state, now()) ? null : state.outcome === 'rate-limited' ? 'rate-limited' : 'unavailable' };
  }

  function validity(time) {
    let validUntil = Infinity;
    for (const state of states.values()) {
      if (!current(state, time)) return null;
      validUntil = Math.min(validUntil, state.last.validUntil);
    }
    return validUntil;
  }

  function diagnostics() {
    const time = now();
    return Object.fromEntries([...states].map(([mode, state]) => {
      const observed = state.last?.data.latestObservation;
      return [mode, { state: !configured ? 'unconfigured' : current(state, time) ? 'current' : state.last ? 'stale' : 'waiting',
        outcome: state.outcome, attemptedAt: isoTime(state.attemptedAt), elapsedMs: state.elapsedMs,
        nextAttemptAt: isoTime(state.nextAttemptAt), fetchedAt: state.last?.fetchedAt ?? null,
        publishedAt: state.last?.data.publishedAt ?? null, snapshotAgeMs: state.last ? Math.max(0, time - state.last.published) : null,
        latestObservationAgeMs: observed != null ? Math.max(0, time - observed) : null }];
    }));
  }

  return { start, stop, snapshot, validity, diagnostics };
}
