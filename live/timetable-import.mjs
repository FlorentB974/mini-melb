import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { parse } from 'csv-parse';
import yauzl from 'yauzl';
import { coordinates, departureOffset } from './timetable.mjs';
import { timetableSchema } from './timetable-schema.mjs';

const mib = 1024 ** 2;
const maxResumeRequests = 96;
const maxStalledRequests = 3;
const parallelDownloadSize = 16 * mib;
const rangeCount = 5;
const sourceResponseTimeoutMs = 20_000;
const strongEtag = /^"[!#-~\u0080-\u00ff]*"$/;
const entryLimits = { routes: 16 * mib, stops: 96 * mib, calendar: 24 * mib, calendar_dates: 96 * mib,
  trips: 256 * mib, shapes: 768 * mib, stop_times: 2_048 * mib };

function headerVersion(response) {
  const etag = response.headers.get('etag');
  const modified = response.headers.get('last-modified');
  const size = response.headers.get('content-length');
  const value = etag ? `etag:${etag}` : modified ? `modified:${modified}:${size}` : null;
  return value && createHash('sha256').update(value).digest('hex');
}

async function request(url, method, signal, headers = {}) {
  return fetch(url, { method, headers: { 'Accept-Encoding': 'identity', ...headers }, redirect: 'error', signal });
}

class ScheduleSourceError extends Error {}

async function requestRelease(url, method, signal) {
  const controller = new AbortController();
  // Limit the wait for response headers without cutting off a download in progress.
  const deadline = setTimeout(() => controller.abort(), sourceResponseTimeoutMs);
  let response;
  try {
    response = await request(url, method, signal ? AbortSignal.any([signal, controller.signal]) : controller.signal);
  } catch (cause) {
    throw new ScheduleSourceError('Timetable source request failed', { cause });
  } finally {
    clearTimeout(deadline);
  }
  const { status } = response;
  if (method === 'HEAD' && status === 501) return response;
  if ([404, 408, 410, 429].includes(status) || status >= 500) {
    await discardBody(response);
    throw new ScheduleSourceError(`Timetable source returned HTTP ${status}`);
  }
  return response;
}

async function checkedRelease({ url, activeVersion }, report) {
  if (!activeVersion) return {};
  const head = await requestRelease(url, 'HEAD');
  if (head.status === 405 || head.status === 501) return {};
  if (!head.ok) throw new Error('Schedule version check failed');
  const version = headerVersion(head);
  if (version) report({ type: 'release', version });
  return { version, unchanged: version === activeVersion };
}

function identityLength(response) {
  const encoding = response.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') throw new Error('Unexpected schedule content encoding');
  const value = response.headers.get('content-length');
  if (value === null) return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Invalid timetable download length');
  return Number(value);
}

async function discardBody(response) {
  await response.body?.cancel().catch(() => {});
}

async function appendBody(response, file, offset, maximum, hash, onBytes) {
  const reader = response.body.getReader();
  let size = offset;
  try {
    for (;;) {
      let next;
      try { next = await reader.read(); } catch (error) { return { size, error }; }
      if (next.done) return { size };
      if (size + next.value.length > maximum) throw new Error('Schedule download exceeds its size limit');
      // A range starts at the number of bytes successfully written to the staged file.
      await file.writeFile(next.value);
      hash?.update(next.value);
      size += next.value.length;
      onBytes(next.value.length);
    }
  } finally {
    reader.releaseLock();
  }
}

async function resumeBody({ url, file, offset, end, total, etag, hash, signal, onBytes }) {
  let size = offset;
  let stalled = 0;
  const last = end - 1;
  for (let retry = 0; size < end && retry < maxResumeRequests && stalled < maxStalledRequests; retry++) {
    signal.throwIfAborted();
    let response;
    try {
      response = await request(url, 'GET', signal, { Range: `bytes=${size}-${last}`, 'If-Range': etag });
    } catch {
      stalled++;
      continue;
    }
    try {
      const length = identityLength(response);
      if (response.status === 200 && response.headers.get('etag') === etag) {
        const error = new Error('Publisher ignored the schedule range');
        error.code = 'range-unsupported';
        throw error;
      }
      if (response.status !== 206 || !response.body || response.headers.get('etag') !== etag ||
          response.headers.get('content-range') !== `bytes ${size}-${last}/${total}` ||
          (length !== null && length !== end - size)) {
        throw new Error('Schedule range or release changed during download');
      }
      const result = await appendBody(response, file, size, end, hash, onBytes);
      stalled = result.size > size ? 0 : stalled + 1;
      size = result.size;
    } finally {
      await discardBody(response);
    }
  }
  if (size !== end) throw new Error('Incomplete schedule download');
}

function downloadProgress(totalBytes, report) {
  let receivedBytes = 0;
  let lastReported = 0;
  report({ type: 'download', receivedBytes, totalBytes });
  return bytes => {
    receivedBytes += bytes;
    if (receivedBytes - lastReported < mib && receivedBytes !== totalBytes) return;
    lastReported = receivedBytes;
    report({ type: 'download', receivedBytes, totalBytes });
  };
}

async function downloadRanges({ url, path, total, etag, signal, onBytes }) {
  const controller = new AbortController();
  const combinedSignal = AbortSignal.any([signal, controller.signal]);
  const parts = Array.from({ length: rangeCount }, (_, index) => `${path}.part-${index}`);
  const tasks = parts.map(async (part, index) => {
    const offset = Math.floor(total * index / rangeCount);
    const end = Math.floor(total * (index + 1) / rangeCount);
    const file = await open(part, 'wx', 0o600);
    try {
      await resumeBody({ url, file, offset, end, total, etag, signal: combinedSignal, onBytes });
    } finally {
      await file.close();
    }
  });
  try {
    await Promise.all(tasks);
    const hash = createHash('sha256');
    await pipeline((async function* () {
      for (const part of parts) {
        for await (const chunk of createReadStream(part)) {
          hash.update(chunk);
          yield chunk;
        }
      }
    })(), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
    return hash.digest('hex');
  } catch (error) {
    controller.abort();
    await Promise.allSettled(tasks);
    throw error;
  } finally {
    await Promise.all(parts.map(part => rm(part, { force: true })));
  }
}

async function download(options, path, expectedVersion, report,
  signal = AbortSignal.timeout(options.downloadTimeoutMs), allowParallel = true) {
  const { url, maxDownloadBytes, activeVersion } = options;
  // Once a version is advertised, keep its download and retries on that source.
  const response = await (options.fallbackUrl && !expectedVersion && allowParallel ? requestRelease : request)(url, 'GET', signal);
  try {
    if (response.status !== 200 || !response.body) throw new Error('Schedule download failed');
    const version = headerVersion(response);
    if (expectedVersion && expectedVersion !== version) throw new Error('Schedule release changed during download');
    if (version && !expectedVersion) report({ type: 'release', version });
    if (version && version === activeVersion) return null;
    const declaredSize = identityLength(response);
    if (declaredSize > maxDownloadBytes) throw new Error('Schedule download exceeds its size limit');
    const etag = response.headers.get('etag');
    const onBytes = downloadProgress(declaredSize, report);
    if (allowParallel && declaredSize >= parallelDownloadSize && strongEtag.test(etag ?? '') &&
        response.headers.get('accept-ranges')?.toLowerCase() === 'bytes') {
      await discardBody(response);
      try {
        const checksum = await downloadRanges({ url, path, total: declaredSize, etag, signal, onBytes });
        return { version, checksum };
      } catch (error) {
        if (error.code !== 'range-unsupported') throw error;
        return download(options, path, version, report, signal, false);
      }
    }
    const hash = createHash('sha256');
    const file = await open(path, 'wx', 0o600);
    try {
      const { size, error } = await appendBody(response, file, 0, declaredSize ?? maxDownloadBytes, hash, onBytes);
      if (!size) throw new Error('Empty schedule download');
      if (declaredSize !== null && size < declaredSize && strongEtag.test(etag ?? '')) {
        await resumeBody({ url, file, offset: size, end: declaredSize, total: declaredSize, etag, hash, signal, onBytes });
      } else if (error || declaredSize !== null && size !== declaredSize) {
        throw new Error('Incomplete schedule download');
      }
    } finally {
      await file.close();
    }
    const checksum = hash.digest('hex');
    if (!version) report({ type: 'release', version: checksum });
    return (version ?? checksum) === activeVersion ? null : { version: version ?? checksum, checksum };
  } finally {
    await discardBody(response);
  }
}

function openZip(path) {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => error ? reject(error) : resolve(zip));
  });
}

function wantedEntries(zip, names) {
  return new Promise((resolve, reject) => {
    const entries = new Map();
    let count = 0;
    zip.once('error', reject);
    zip.on('entry', entry => {
      if (++count > 5_000 || names.has(entry.fileName) && entries.has(entry.fileName)) {
        reject(new Error('Invalid schedule archive directory'));
        return;
      }
      if (names.has(entry.fileName)) entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.once('end', () => resolve(entries));
    zip.readEntry();
  });
}

function entryStream(zip, entry, limit) {
  if (!entry || entry.uncompressedSize > limit) throw new Error('Missing or oversized schedule file');
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
}

function required(value) {
  if (!value?.trim()) throw new Error('Missing GTFS value');
  return value;
}

function sequence(value) {
  if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) throw new Error('Invalid GTFS sequence');
  return Number(value);
}

function date(value) {
  if (!/^\d{8}$/.test(value ?? '')) throw new Error('Invalid GTFS date');
  return value;
}

function flag(value, allowed) {
  if (!allowed.includes(value)) throw new Error('Invalid GTFS flag');
  return value;
}

function offset(value) {
  const result = departureOffset(value);
  if (value && result == null) throw new Error('Invalid GTFS time');
  return result;
}

// Columns retain GTFS identifiers. Coordinates and offsets are converted once during import.
const tables = {
  routes: { columns: 6, row: row => [required(row.route_id), row.route_short_name ?? '', row.route_long_name ?? '',
    row.agency_id ?? '', row.route_type ?? ''] },
  stops: { columns: 6, row: row => [required(row.stop_id), row.stop_name ?? '',
    ...(coordinates(row.stop_lon, row.stop_lat) ?? [null, null]), row.parent_station ?? ''] },
  calendar: { columns: 11, optional: true, row: row => [required(row.service_id), date(row.start_date), date(row.end_date),
    ...['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(day => flag(row[day], ['0', '1']))] },
  calendar_dates: { columns: 4, table: 'exceptions', optional: true,
    row: row => [required(row.service_id), date(row.date), flag(row.exception_type, ['1', '2'])] },
  trips: { columns: 7, row: row => [required(row.trip_id), required(row.route_id), required(row.service_id),
    flag(row.direction_id ?? '', ['', '0', '1']), row.shape_id ?? '', row.trip_headsign ?? ''] },
  shapes: { columns: 5, optional: true, row: row => {
    const point = coordinates(row.shape_pt_lon, row.shape_pt_lat);
    if (!point) throw new Error('Invalid GTFS shape coordinate');
    return [required(row.shape_id), sequence(row.shape_pt_sequence), ...point];
  } },
  stop_times: { columns: 9, row: row => [required(row.trip_id), sequence(row.stop_sequence), required(row.stop_id),
    offset(row.departure_time) ?? offset(row.arrival_time), offset(row.arrival_time), row.stop_headsign ?? '',
    row.pickup_type ?? '', row.drop_off_type ?? ''] },
};

async function importTable(db, zip, entry, name, feed) {
  const table = tables[name];
  if (!entry && table.optional) return;
  const stream = await entryStream(zip, entry, entryLimits[name]);
  const insert = db.prepare(`INSERT INTO ${table.table ?? name} VALUES (${Array(table.columns).fill('?').join(',')})`);
  const parser = parse({ columns: true, bom: true, skip_empty_lines: true, max_record_size: 65_536 });
  let count = 0;
  db.exec('BEGIN');
  await pipeline(stream, parser, async records => {
    for await (const row of records) {
      insert.run(feed, ...table.row(row));
      count++;
    }
  });
  if (!table.optional && !count) throw new Error('Empty required GTFS file');
  db.exec('COMMIT');
}

function validateFeed(db, group) {
  // Foreign keys are enforced on each stop-time and route insert. Verify the reverse joins from trips too.
  const missing = db.prepare(`SELECT 1 FROM trips t WHERE t.feed = ? AND (
    NOT EXISTS (SELECT 1 FROM stop_times st WHERE st.feed = t.feed AND st.trip_id = t.trip_id) OR
    (t.shape_id <> '' AND NOT EXISTS (SELECT 1 FROM shapes s WHERE s.feed = t.feed AND s.shape_id = t.shape_id)) OR
    (NOT EXISTS (SELECT 1 FROM calendar c WHERE c.feed = t.feed AND c.service_id = t.service_id) AND
     NOT EXISTS (SELECT 1 FROM exceptions e WHERE e.feed = t.feed AND e.service_id = t.service_id))
  ) LIMIT 1`).get(group);
  if (missing) throw new Error('Timetable joins are incomplete');
  db.prepare('INSERT INTO feeds VALUES (?)').run(group);
}

async function importFeed(db, outer, entry, group, path, maxDownloadBytes) {
  const nestedArchive = await entryStream(outer, entry, Math.min(300 * mib, maxDownloadBytes));
  await pipeline(nestedArchive, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
  const zip = await openZip(path);
  try {
    const entries = await wantedEntries(zip, new Set(Object.keys(tables).map(name => `${name}.txt`)));
    for (const name of Object.keys(tables)) await importTable(db, zip, entries.get(`${name}.txt`), name, group);
    validateFeed(db, group);
  } finally {
    zip.close();
    await rm(path, { force: true });
  }
}

async function downloadRelease(options, path, report) {
  const { version, unchanged } = await checkedRelease(options, report);
  return unchanged ? null : download(options, path, version, report);
}

async function importSchedule(options, report) {
  const { workDirectory, groups, maxDownloadBytes, maxGenerationBytes, fallbackUrl } = options;
  const archivePath = join(workDirectory, 'schedule.zip');
  let generation;
  try {
    generation = await downloadRelease(options, archivePath, report);
  } catch (error) {
    if (!(error instanceof ScheduleSourceError) || !fallbackUrl || fallbackUrl === options.url) throw error;
    generation = await downloadRelease({ ...options, url: fallbackUrl }, archivePath, report);
  }
  if (!generation) return { unchanged: true };
  const outer = await openZip(archivePath);
  const candidate = join(workDirectory, 'index.sqlite');
  const db = new DatabaseSync(candidate);
  try {
    // Each transaction loads one table and feed in the unpublished candidate. Keep its journal off disk.
    db.exec(`PRAGMA page_size = 4096; PRAGMA max_page_count = ${Math.floor(maxGenerationBytes / 4096)};
      PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; PRAGMA foreign_keys = ON; ${timetableSchema}`);
    const feedPaths = new Map(groups.map(group => [group, `${group}/google_transit.zip`]));
    const entries = await wantedEntries(outer, new Set(feedPaths.values()));
    for (const [group, name] of feedPaths) {
      report({ type: 'progress', group });
      await importFeed(db, outer, entries.get(name), group, join(workDirectory, 'feed.zip'), maxDownloadBytes);
    }
    db.prepare('INSERT INTO generation VALUES (?, ?)').run(generation.version, generation.checksum);
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Candidate timetable failed validation');
  } finally {
    db.close();
    outer.close();
  }
  const file = await open(candidate, 'r');
  try { await file.sync(); } finally { await file.close(); }
  return generation;
}

process.once('disconnect', () => process.exit(1));
process.once('message', async options => {
  const report = message => process.send(message);
  try {
    const result = await importSchedule(options, report);
    process.send({ type: 'complete', ...result }, error => process.exit(error ? 1 : 0));
  } catch {
    process.exit(1);
  }
});
