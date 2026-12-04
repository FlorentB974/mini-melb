import { Worker } from 'node:worker_threads';

export function createTimetableQueryClient(generation, now) {
  const pending = new Map();
  let sequence = 0;
  let worker;
  let closed = false;
  let idle;

  function openWorker() {
    const current = new Worker(new URL('./timetable-query-worker.mjs', import.meta.url), { workerData: generation, execArgv: [] });
    const failed = error => {
      if (worker !== current) return;
      worker = undefined;
      for (const { reject } of pending.values()) reject(error);
      pending.clear();
      idle?.();
    };
    current.on('error', failed);
    current.once('exit', () => failed(new Error('Timetable query worker exited')));
    current.on('message', ({ id, result, error }) => {
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (!pending.size) idle?.();
      if (error) job.reject(new Error(error));
      else job.resolve(result);
    });
    return current;
  }

  function query(method, ...args) {
    if (closed) return Promise.reject(new Error('Timetable generation closed'));
    return new Promise((resolve, reject) => {
      worker ??= openWorker();
      const id = ++sequence;
      worker.postMessage({ id, method, args, time: now() });
      pending.set(id, { resolve, reject });
    });
  }

  async function close() {
    closed = true;
    if (pending.size) await new Promise(resolve => { idle = resolve; });
    await worker?.terminate();
  }

  return { query, close };
}
