import { parentPort, workerData } from 'node:worker_threads';
import { openTimetable, timetableQueries } from './timetable-queries.mjs';

const generation = workerData && {
  generatedAt: workerData.generatedAt,
  index: openTimetable(workerData.path, workerData.version, workerData.groups),
};
const queries = timetableQueries(() => generation);

parentPort.on('message', async ({ id, method, args, time }) => {
  try {
    parentPort.postMessage({ id, result: await queries[method](...args, time) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
