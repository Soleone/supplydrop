// Compare a checkout of the shared Unreal plugin with the inputs used by the web tests.
// Export time, asset order and JSON formatting have no bearing on the preview.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const root = process.argv[2];
if (!root) throw new Error('Usage: node scripts/check-interactives.mjs <Interactives repository>');
const preview = join(root, 'Plugins/Interactives/Preview');
const fixtures = join(import.meta.dirname, '../web/src/interactives/fixtures');
const read = file => JSON.parse(readFileSync(file, 'utf8'));

function compare(label, actual, expected) {
  if (isDeepStrictEqual(actual, expected)) return;
  console.error(`${label} differs from the Unreal export`);
  process.exitCode = 1;
}

function byName(items, key) {
  return new Map(items.map(item => [item[key], item]));
}

function compareItems(label, actual, expected) {
  for (const name of new Set([...actual.keys(), ...expected.keys()])) {
    compare(`${label} ${name}`, actual.get(name), expected.get(name));
  }
}

function assets(folder) {
  const { assets } = read(join(folder, 'catalog.json'));
  for (const asset of assets) delete asset.metadata.exportedAt;
  return byName(assets, 'path');
}

compareItems('Asset', assets(fixtures), assets(preview));
const recorded = read(join(fixtures, 'recordings.json'));
const exported = read(join(preview, 'recordings.json'));
compare('Mesh bounds', recorded.bounds, exported.bounds);
compareItems('Recording', byName(recorded.recordings, 'name'), byName(exported.recordings, 'name'));

const snare = join(root, 'Project/Saved/Snare.csv');
const samples = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();
if (existsSync(snare)) compare('Snare samples', samples(join(fixtures, 'snare.csv')), samples(snare));
else console.log('Snare samples skipped. Run the Unreal test with -RecordSnare to produce them.');
if (!process.exitCode) console.log('Preview fixtures match the available Unreal exports.');
