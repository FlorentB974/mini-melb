import { fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isoTime } from './source.mjs';
import { fallbackScheduleUrl, scheduleUrl } from './timetable.mjs';
import { openTimetable } from './timetable-queries.mjs';
import { createTimetableQueryClient } from './timetable-query-client.mjs';

const hour = 3_600_000;
const childEntry = fileURLToPath(new URL('./timetable-import.mjs', import.meta.url));
const defaultDataRoot = fileURLToPath(new URL('../.data/', import.meta.url));
const generationName = /^generation-[a-f0-9-]{36}\.sqlite$/;
const workName = /^import-[a-f0-9-]{36}$/;
const temporaryManifestName = /^active(?:-[a-f0-9-]{36})?\.json\.tmp$/;
const versionPattern = /^[0-9a-f]{64}$/;

function approvedRecord(record) {
  return generationName.test(record?.file) && versionPattern.test(record.version) && Number.isFinite(Date.parse(record.generatedAt));
}

async function syncPath(path) {
  const file = await open(path, 'r');
  try { await file.sync(); } finally { await file.close(); }
}

async function publishManifest(directory, manifest) {
  const temporary = join(directory, `active-${randomUUID()}.json.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(manifest), { mode: 0o600 });
    await syncPath(temporary);
    await rename(temporary, join(directory, 'active.json'));
    // A crash can leave either manifest version. Both names still have their approved files.
    try { await syncPath(directory); } catch { /* Some filesystems cannot sync directories. */ }
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export async function rollbackTimetable(directory = join(defaultDataRoot, 'timetable')) {
  const manifest = JSON.parse(await readFile(join(directory, 'active.json'), 'utf8'));
  const { active, previous } = manifest;
  if (!versionPattern.test(manifest.archiveIdentity) || !approvedRecord(active) || !approvedRecord(previous) ||
      active.file === previous.file || active.version === previous.version) throw new Error('No approved previous timetable generation');
  const index = openTimetable(join(directory, previous.file), previous.version, undefined, { checkIntegrity: true });
  index.close();
  await publishManifest(directory, { ...manifest, active: previous, previous: active });
  return previous.version;
}

export function createPreparedTimetables({
  directory = join(defaultDataRoot, 'timetable'), url = scheduleUrl,
  fallbackUrl = url === scheduleUrl ? fallbackScheduleUrl : undefined, groups = ['1', '2', '3', '4', '5', '6'],
  checkIntervalMs = 12 * hour, maxCheckAgeMs = 36 * hour, retryIntervalMs = 5 * 60_000, importTimeoutMs = hour,
  downloadTimeoutMs = 30 * 60_000, maxDownloadBytes = 650 * 1024 ** 2, maxGenerationBytes = 6 * 1024 ** 3,
  onGenerationChange,
} = {}, now = Date.now) {
  groups = [...new Set(groups)].sort();
  if (!groups.length || groups.some(group => !/^[1-6]$/.test(group))) throw new Error('Invalid timetable feed groups');
  for (const limit of [checkIntervalMs, maxCheckAgeMs, retryIntervalMs, importTimeoutMs, downloadTimeoutMs, maxDownloadBytes, maxGenerationBytes]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid timetable limit');
  }
  if (maxGenerationBytes < 4096) throw new Error('Timetable generation cap must allow one SQLite page');
  const archiveIdentity = createHash('sha256').update(JSON.stringify([url, groups])).digest('hex');
  const manifestPath = join(directory, 'active.json');
  let active = null;
  let previous = null;
  let latestVersion = null;
  let checkedAt = null;
  let importState = 'idle';
  let importingFeed = null;
  let download = null;
  let waiting = false;
  let running = false;
  let timer;
  let child;
  let attempt;
  let unavailable;

  function connect(record) {
    const path = join(directory, record.file);
    return { ...record, index: openTimetable(path, record.version, groups),
      queries: createTimetableQueryClient({ ...record, path, groups }, now) };
  }

  function query(method, ...args) {
    if (active) return active.queries.query(method, ...args);
    if (method === 'forTrip') return { status: 'unavailable', reason: 'schedule-unavailable' };
    if (method === 'routesFor') return new Map();
    unavailable ??= createTimetableQueryClient(null, now);
    return unavailable.query(method, ...args);
  }

  function cleanup() {
    const keep = new Set([active?.file, previous?.file]);
    for (const name of readdirSync(directory)) {
      if (workName.test(name) || temporaryManifestName.test(name) || generationName.test(name) && !keep.has(name)) {
        rmSync(join(directory, name), { recursive: true, force: true });
      }
    }
  }

  function load() {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    let saved;
    try { saved = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { /* No approved manifest to recover. */ }
    if (saved?.archiveIdentity === archiveIdentity) {
      const approved = [saved.active, saved.previous].filter(approvedRecord);
      checkedAt = Number.isFinite(saved.checkedAt) ? saved.checkedAt : null;
      latestVersion = versionPattern.test(saved.latestVersion) ? saved.latestVersion : null;
      for (const record of approved) {
        try {
          active = connect(record);
          previous = record === approved[0] ? approved[1] : null;
          break;
        } catch { /* Try the previous approved generation. */ }
      }
    }
    cleanup();
  }

  async function save(record = active, rollback = previous) {
    const manifest = { archiveIdentity, checkedAt, latestVersion,
      active: record && { file: record.file, version: record.version, generatedAt: record.generatedAt }, previous: rollback };
    await publishManifest(directory, manifest);
  }

  async function activate(workDirectory, id, version) {
    const candidate = join(workDirectory, 'index.sqlite');
    const file = `generation-${id}.sqlite`;
    const finalPath = join(directory, file);
    const following = { file, version, generatedAt: isoTime(now()) };
    await rename(candidate, finalPath);
    let candidateGeneration;
    const old = active;
    const obsolete = previous;
    const rollback = old && { file: old.file, version: old.version, generatedAt: old.generatedAt };
    try {
      candidateGeneration = connect(following);
      await save(following, rollback);
    } catch (error) {
      candidateGeneration?.index.close();
      try { await rm(finalPath, { force: true }); } catch { /* Removed on next restart. */ }
      throw error;
    }
    active = candidateGeneration;
    previous = rollback;
    const idleWorker = unavailable;
    unavailable = undefined;
    old?.index.close();
    if (onGenerationChange) setImmediate(() => {
      if (running) try { onGenerationChange(); } catch { /* The active generation remains available. */ }
    }).unref();
    await Promise.all([old?.queries.close(), idleWorker?.close()]);
    if (obsolete) try { await rm(join(directory, obsolete.file), { force: true }); } catch { /* Removed on next restart. */ }
  }

  function supervise(workDirectory, onProgress) {
    return new Promise((resolve, reject) => {
      const process = fork(childEntry, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
      child = process;
      let completed;
      const timeout = setTimeout(() => process.kill('SIGKILL'), importTimeoutMs);
      timeout.unref();
      process.on('message', message => {
        if (message.type === 'complete') completed = message;
        else onProgress(message);
      });
      process.once('error', error => { clearTimeout(timeout); reject(error); });
      process.once('exit', code => {
        clearTimeout(timeout);
        if (code === 0 && completed) resolve(completed);
        else reject(new Error('Timetable importer exited before completion'));
      });
      process.send({ workDirectory, url, fallbackUrl, groups, activeVersion: active?.version ?? null,
        maxDownloadBytes, maxGenerationBytes, downloadTimeoutMs }, error => {
        if (error) process.kill('SIGKILL');
      });
    });
  }

  async function refresh() {
    const id = randomUUID();
    const workDirectory = join(directory, `import-${id}`);
    waiting = true;
    importState = 'idle';
    download = null;
    let recordCheck = Promise.resolve();
    try {
      mkdirSync(workDirectory, { mode: 0o700 });
      const result = await supervise(workDirectory, message => {
        if (!running) return;
        if (message.type === 'release' && versionPattern.test(message.version)) {
          waiting = false;
          checkedAt = now();
          latestVersion = message.version;
          importState = latestVersion === active?.version ? 'idle' : 'importing';
          recordCheck = save().catch(() => {});
        } else if (message.type === 'download') {
          download = { receivedBytes: message.receivedBytes, totalBytes: message.totalBytes };
          importState = 'importing';
        } else if (message.type === 'progress' && groups.includes(message.group)) {
          importingFeed = message.group;
          download = null;
        }
      });
      await recordCheck;
      if (!running) return false;
      if (result.unchanged) {
        if (!active) throw new Error('An unchanged timetable requires an active generation');
        latestVersion = active.version;
        checkedAt = now();
        await save();
      } else {
        if (!versionPattern.test(result.version) || result.version !== latestVersion) throw new Error('Invalid imported release');
        checkedAt = now();
        await activate(workDirectory, id, result.version);
      }
      importState = 'idle';
      return true;
    } catch {
      await recordCheck;
      importState = 'failed';
      return false;
    } finally {
      waiting = false;
      child = null;
      importingFeed = null;
      download = null;
      try { await rm(workDirectory, { force: true, recursive: true }); } catch { /* Removed on next restart. */ }
    }
  }

  function check() {
    if (!running || attempt) return;
    attempt = refresh().then(success => {
      attempt = null;
      if (running) {
        timer = setTimeout(check, success ? checkIntervalMs : retryIntervalMs);
        timer.unref();
      }
    });
  }

  function start() {
    if (running || attempt) return;
    running = true;
    try { load(); } catch { importState = 'failed'; }
    check();
  }

  async function stop() {
    running = false;
    clearTimeout(timer);
    child?.kill('SIGKILL');
    await attempt;
    active?.index.close();
    await Promise.all([active?.queries.close(), unavailable?.close()]);
    unavailable = undefined;
    active = null;
    previous = null;
    latestVersion = null;
    checkedAt = null;
  }

  function status() {
    const time = now();
    const validUntil = checkedAt == null ? null : checkedAt + maxCheckAgeMs;
    const current = Boolean(active && active.version === latestVersion);
    const fresh = validUntil !== null && checkedAt <= time && time < validUntil;
    const ready = current && fresh;
    const state = active && latestVersion && !current ? 'newer-release'
      : active && !fresh ? 'expired' : waiting ? 'checking' : ready ? 'current' : 'missing';
    return { state, ready, checkedAt: isoTime(checkedAt), validUntil: isoTime(validUntil),
      activeVersion: active?.version ?? null, latestVersion, importState, importingFeed, download };
  }

  return {
    start, stop, status,
    peek: requested => requested.map(group => active?.index.tables.get(group)).filter(Boolean),
    forTrip: (...args) => query('forTrip', ...args),
    forStop: (...args) => query('forStop', ...args),
    routesFor: (...args) => query('routesFor', ...args),
  };
}
