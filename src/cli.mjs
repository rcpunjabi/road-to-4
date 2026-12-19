import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { importFileContents, DATA_DIR } from './store.mjs';
import { syncArccos } from './arccos.mjs';
import { discoverNewCourses } from './opengolf.mjs';
import { buildDashboard } from './build.mjs';

const [command, filename, ...flags] = process.argv.slice(2);
try {
  if (command === 'import' && filename) {
    const options = {};
    for (const flag of flags) {
      if (flag.startsWith('--date=')) options.trackmanDate = flag.slice(7);
      if (flag.startsWith('--distance=')) options.trackmanDistanceUnit = flag.slice(11);
      if (flag.startsWith('--speed=')) options.trackmanSpeedUnit = flag.slice(8);
    }
    const result = await importFileContents(await readFile(filename, 'utf8'), basename(filename), DATA_DIR, options);
    console.log(`Imported ${result.added} new and ${result.revised} revised records.`);
    if (result.summary.rounds) await discoverNewCourses();
  } else if (command === 'sync') {
    const result = await syncArccos();
    console.log(result.state.sync.message);
    await discoverNewCourses();
  } else throw new Error('Use npm run import -- <file.csv|file.json> or npm run sync.');
  console.log(`Dashboard updated: ${await buildDashboard()}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
