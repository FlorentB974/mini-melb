import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { rollbackTimetable } from '../live/timetable-store.mjs';

try {
  const localEnv = await readFile(new URL('../.env', import.meta.url));
  dotenv.populate(process.env, dotenv.parse(localEnv));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

try {
  const directory = process.env.ATLAS_DATA_DIR ? join(process.env.ATLAS_DATA_DIR, 'timetable') : undefined;
  const version = await rollbackTimetable(directory);
  console.log(`Activated timetable ${version}`);
} catch (error) {
  console.error(`Timetable rollback failed. ${error.message}`);
  process.exitCode = 1;
}
