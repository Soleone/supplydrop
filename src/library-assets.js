import { copyFileSync, existsSync, globSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { applyFetch, findProject, planFetch, projectAsset } from './fetch.js';
import { runPython } from './game-interactives.js';
import { buildLibrary, gameSettings, readGame, readJson, translate, write } from './library.js';
import { windowsPath } from './ue-metahuman.js';

const script = new URL('../unreal/library_assets.py', import.meta.url);

// A game says in its supplydrop.json under library.assets which data asset shows a thing, by the first part of the id
// the game gives it, such as "item" of item.salve. "class" and "id", the property that holds that id, find it. "write" names the property for each value of the thing, such as
// "look.mesh": "Mesh"; a kind without it is only read. "folder" is where a new one goes, and
// a kind without it only updates those that are there. "read" names the properties
// Blockout needs: "size" a static mesh, "photo" a texture, "speed" in cm/s. "after" is an editor Python expression to
// run once the assets are written. A thing's own "unreal", in the game's file, names a property's asset in this game,
// which goes before the library's.
const valueAt = (thing, path) => path.split('.').reduce((value, key) => value?.[key], thing);

const withGameIds = game => {
  const things = readGame(game).map(({ thing }) => thing);
  const { ids } = translate(game, things);
  return things.filter(({ id }) => ids[id]).map(thing => ({ id: ids[thing.id], thing }));
};

/** What to write, and the library assets the game doesn't have yet. */
export function planAssets(project) {
  const game = dirname(project);
  const kinds = gameSettings(game)?.assets;
  if (!kinds) throw new Error(`${join(game, 'supplydrop.json')} has no library.assets that says which data assets things go in`);
  const things = withGameIds(game);
  const missing = [];
  const planned = Object.entries(kinds).map(([name, kind]) => ({ ...kind, things: Object.fromEntries(!kind.write ? [] : things
    .filter(({ id }) => id.startsWith(`${name}.`)).map(({ id, thing }) => [id, Object.fromEntries(Object.entries(kind.write).flatMap(([path, property]) => {
      const own = thing.unreal?.[property];
      const value = own ?? valueAt(thing, path);
      if (value === undefined) return [];
      if (own || typeof value !== 'object' || Array.isArray(value)) return [[property, value]];
      const there = projectAsset(project, value);
      if (!there) missing.push(value);
      return [[property, there]];
    }))])) }));
  return { kinds: planned, missing };
}

/** Writes the game's data assets, then builds data/library/ with what they say. */
export async function buildAssets(project, options = {}) {
  const { kinds, missing } = planAssets(project);
  if (missing.length) throw new Error(`Fetch these into the game first: ${missing.map(({ path }) => path).join(', ')}`);
  const game = dirname(project);
  const framed = Object.fromEntries(withGameIds(game).map(({ id, thing }) => [id, thing.look?.photo]));
  const out = join(game, 'Saved', 'Supplydrop', 'library');
  rmSync(out, { recursive: true, force: true });
  const plan = { kinds, after: [...new Set(kinds.flatMap(({ after }) => after ?? []))], out: windowsPath(out).replaceAll('\\', '/') };
  await runPython(project, `${readFileSync(script, 'utf8')}\nrun(json.loads(${JSON.stringify(JSON.stringify(plan))}))`, options);
  const { saved, read } = readJson(join(out, 'read.json'));
  for (const id of Object.keys(read)) if (framed[id] && existsSync(join(out, `${id}.png`))) read[id].framed = framed[id];
  const known = Object.entries(read).filter(([, values]) => Object.keys(values).length).sort(([a], [b]) => a < b ? -1 : 1);
  write(join(game, 'library', 'unreal.json'), `${JSON.stringify(Object.fromEntries(known), null, 2)}\n`);
  const photos = join(game, 'data', 'library', 'photos');
  const taken = globSync('*.png', { cwd: out });
  globSync('*.png', { cwd: photos }).filter(name => !taken.includes(name)).forEach(name => rmSync(join(photos, name)));
  mkdirSync(photos, { recursive: true });
  for (const name of taken) {
    const [from, to] = [join(out, name), join(photos, name)];
    if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) copyFileSync(from, to);
  }
  return { saved: saved.map(path => basename(path).split('.')[0]), ...buildLibrary(game) };
}

/** The same as a job of the page, with the assets the game doesn't have yet fetched first. */
export function planLibrary(db, { project: name }) {
  const { file: project } = findProject(db, name);
  const { missing } = planAssets(project);
  const fetch = missing.length && planFetch(db, missing, project, 'inherit', undefined, { keepExisting: true });
  return { project, packs: [], blockers: [], ...(fetch && { fetch, packs: fetch.packs, generated: fetch.generated, blockers: fetch.blockers }), library: true };
}

export async function applyLibrary({ project, fetch, blockers }, options) {
  if (blockers.length) throw new Error(`Can't update the game: ${blockers.join('; ')}`);
  const fetched = fetch ? await applyFetch(fetch, options) : { project, copied: [] };
  options.signal?.throwIfAborted();
  options.onPhase?.('saving');
  const { saved } = await buildAssets(project, options);
  return { ...fetched, library: saved };
}
