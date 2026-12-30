import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// The library holds things games share: items, weapons, NPCs and traps, each a folder <kind>/<name>/ with a thing.json.
// A game keeps the copy it accepted in library/base/ and what it changes in library/<id>.json. build() writes both,
// merged, into the game's data/library/, where the game and Blockout read them.

// The section of a game's rules (data/world.json) each kind goes in. The rules know no traps.
const sections = { item: 'items', weapon: 'weapons', npc: 'npcs' };
const idPattern = /^(item|weapon|npc|trap)\.([a-z0-9][a-z0-9-]*)$/;
const kindOf = id => id.split('.')[0];

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isPositive = value => typeof value === 'number' && value > 0;
const byId = (a, b) => a.id < b.id ? -1 : 1;

export const readJson = file => {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`Could not read ${file}: ${error.message}`); }
};
const text = value => `${JSON.stringify(value, null, 2)}\n`;

// A game or Blockout may read at any time, so a file is replaced whole, and only when it changed.
export function write(file, content) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, content);
  renameSync(`${file}.part`, file);
}

// Lengths in metres and times in seconds.
const trapFields = {
  swing: { arm: isPositive, degrees: isPositive, seconds: isPositive, damage: isPositive },
  dart: { range: isPositive, speed: isPositive, damage: isPositive,
    plate: value => value === undefined || (Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)) },
};

// How the inventory's picture looks at a thing: angle is [pitch, yaw, roll] in Unreal's degrees, zoom 1 fits it in,
// and shift moves it to the right and up, in parts of the picture's width.
function checkPhoto(photo, only, fail) {
  only('look.photo', photo, ['angle', 'zoom', 'shift']);
  const { angle, zoom, shift } = photo;
  if (!Array.isArray(angle) || angle.length !== 3 || !angle.every(Number.isFinite) || Math.abs(angle[0]) > 89) fail('look.photo.angle must be [pitch, yaw, roll], with a pitch from -89 to 89');
  if (!(zoom >= 0.5 && zoom <= 4)) fail('look.photo.zoom must be from 0.5 to 4');
  if (!Array.isArray(shift) || shift.length !== 2 || !shift.every(part => Math.abs(part) <= 2)) fail('look.photo.shift must be [right, up], each from -2 to 2');
}

function checkThing(thing, where) {
  const fail = what => { throw new Error(`${where}: ${what}`); };
  const only = (name, object, fields) => {
    if (!isObject(object)) fail(`${name} must be an object`);
    const unknown = Object.keys(object).find(field => !fields.includes(field));
    if (unknown) fail(`${name} has an unknown field ${unknown}`);
  };
  const asset = (name, value) => {
    only(name, value, ['pack', 'path']);
    if (![value.pack, value.path].every(part => typeof part === 'string' && part)) fail(`${name} needs a pack and a path`);
  };
  if (!idPattern.test(thing.id)) fail(`${thing.id} is no id like item.salve, for an item, weapon, npc or trap`);
  const kind = kindOf(thing.id);
  only('the thing', thing, ['id', 'name', 'description', kind === 'trap' ? 'trap' : 'rules', 'look', 'sounds', 'unreal',
    ...(kind === 'weapon' ? ['attacks'] : []), ...(kind === 'npc' ? ['body'] : [])]);
  if (typeof thing.name !== 'string' || !thing.name) fail('it needs a name');
  if (thing.description !== undefined && typeof thing.description !== 'string') fail('description must be text');
  // What the rules mean is the game's to check.
  if (kind !== 'trap' && !isObject(thing.rules)) fail('it needs rules');
  for (const [id, attack] of Object.entries(thing.attacks ?? {})) {
    if (!isObject(attack) || !['windup', 'active', 'recovery', 'reach'].every(field => attack[field] >= 0)) fail(`${id} needs windup, active, recovery and reach`);
  }
  if (thing.body) {
    only('body', thing.body, ['height', 'radius']);
    if (!isPositive(thing.body.height) || !isPositive(thing.body.radius)) fail('body needs a height and a radius in metres');
  }
  if (thing.look) {
    only('look', thing.look, ['mesh', 'scale', 'photo']);
    asset('look.mesh', thing.look.mesh);
    if (thing.look.photo) checkPhoto(thing.look.photo, only, fail);
    if (thing.look.scale !== undefined && !isPositive(thing.look.scale)) fail('look.scale must be a number above 0');
  }
  for (const [name, sound] of Object.entries(thing.sounds ?? {})) asset(`sounds.${name}`, sound);
  if (kind === 'trap') {
    const fields = trapFields[thing.trap?.motion];
    if (!fields) fail(`trap needs a motion, ${Object.keys(trapFields).join(' or ')}`);
    only('trap', thing.trap, ['motion', ...Object.keys(fields)]);
    const wrong = Object.keys(fields).find(field => !fields[field](thing.trap[field]));
    if (wrong) fail(`trap ${wrong} ${wrong === 'plate' ? 'must be a place, [x, y, z]' : 'must be a number above 0'}`);
  }
  if (thing.unreal) {
    if (!isObject(thing.unreal)) fail('unreal must be an object');
    const wrong = Object.keys(thing.unreal).find(name => !/^\/Game\/[\w/]+$/.test(thing.unreal[name]));
    if (wrong) fail(`unreal ${wrong} must be an asset under /Game, such as /Game/Audio/S_Gulp`);
  }
  return thing;
}

/** Objects merge, anything else replaces, and null takes a field out. */
export function merge(base, change) {
  if (!isObject(change)) return change;
  const merged = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete merged[key];
    else merged[key] = merge(merged[key], value);
  }
  return merged;
}

/** Every value that differs, by its path such as rules › heals. */
export function differences(before, after, path = '') {
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .flatMap(key => differences(before[key], after[key], path ? `${path} › ${key}` : key));
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ field: path, before, after }];
}

export function readLibrary(folder) {
  return globSync('*/*/thing.json', { cwd: folder }).map(name => {
    const file = join(folder, name);
    const thing = checkThing(readJson(file), file);
    if (dirname(name) !== join(...thing.id.split('.'))) throw new Error(`${file}: ${thing.id} belongs in ${thing.id.replace('.', '/')}/`);
    if (thing.unreal) throw new Error(`${file}: unreal names one game's assets, so it goes in that game's library/${thing.id}.json`);
    return thing;
  }).sort(byId);
}

export const photoOf = (game, id) => join(game, 'data', 'library', 'photos', `${id}.png`);
const basePath = (game, id) => join(game, 'library', 'base', `${id}.json`);

/** What the game's assets say, by id, as library build --unreal last read it. framed is the look.photo its photo was taken with. */
const readUnreal = game => {
  const file = join(game, 'library', 'unreal.json');
  return existsSync(file) ? readJson(file) : {};
};

function readChanges(game) {
  return globSync('*.*.json', { cwd: join(game, 'library') }).map(name => {
    const file = join(game, 'library', name);
    const id = name.slice(0, -'.json'.length);
    const { extends: from, ...changes } = readJson(file);
    if (typeof from !== 'string' || kindOf(from) !== kindOf(id)) throw new Error(`${file} must say which library ${kindOf(id)} it extends`);
    if (changes.id) throw new Error(`${file}: the id is the file's name`);
    return { id, extends: from, changes, file };
  });
}

/** The things a game uses: what it accepted, what it changes, and both merged. game is the project's folder. */
export function readGame(game) {
  return readChanges(game).map(({ id, extends: from, changes, file }) => {
    if (!existsSync(basePath(game, from))) throw new Error(`${file} extends ${from}, which this game has not accepted`);
    const base = readJson(basePath(game, from));
    return { id, extends: from, base, changes, thing: checkThing({ ...merge(base, changes), id }, file) };
  }).sort(byId);
}

/** What changed in the library since the game accepted it, by library id. */
export function diffLibrary(folder, game) {
  const library = new Map(readLibrary(folder).map(thing => [thing.id, thing]));
  const accepted = new Map(readGame(game).map(({ extends: from, base }) => [from, base]));
  return [...accepted].map(([id, base]) => library.has(id) ? { id, changes: differences(base, library.get(id)) } : { id, missing: true });
}

/** Copies library things into a game as they are now. The game's own changes stay on top. */
export function acceptThings(folder, game, ids) {
  const library = new Map(readLibrary(folder).map(thing => [thing.id, thing]));
  const unknown = ids.find(id => !library.has(id));
  if (unknown) throw new Error(`No ${unknown} in ${folder}`);
  const used = new Set(readChanges(game).map(({ extends: from }) => from));
  for (const id of ids) {
    write(basePath(game, id), text(library.get(id)));
    if (!used.has(id)) write(join(game, 'library', `${id}.json`), text({ extends: id }));
  }
  return ids;
}

// Puts a file back as it was when what follows from the change doesn't work out.
function replace(file, was, value, follow) {
  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  if (before === undefined || !isDeepStrictEqual(JSON.parse(before), was)) throw new Error(`${file} changed since you opened it. Reload the page`);
  write(file, text(value));
  try { return follow(); }
  catch (error) { write(file, before); throw error; }
}

/** Replaces a library thing. Games keep theirs until they accept it. */
export function saveThing(folder, was, thing) {
  if (was?.id !== thing?.id || !idPattern.test(thing?.id)) throw new Error('A thing keeps its id');
  replace(join(folder, ...thing.id.split('.'), 'thing.json'), was, thing, () => readLibrary(folder));
}

/** Replaces what a game changes about a thing, and builds, so a running game takes it. */
export function saveChanges(game, id, was, changes) {
  if (!idPattern.test(id)) throw new Error(`No thing ${id}`);
  if (was?.extends !== changes?.extends) throw new Error('A game keeps what it extends');
  replace(join(game, 'library', `${id}.json`), was, changes, () => buildLibrary(game));
}

/** Everything the page shows: the library's things, and for each game what it makes of them. */
export function libraryPage(folder, games) {
  const things = readLibrary(folder);
  return { things, games: games.map(({ name, folder: game }) => {
    try {
      const library = new Map(things.map(thing => [thing.id, thing]));
      const lootFile = join(game, 'data', 'loot.json');
      const read = readUnreal(game);
      return { name, tables: existsSync(lootFile) ? Object.keys(readJson(lootFile).loot ?? {}) : [],
        things: readGame(game).map(({ id, extends: from, base, changes, thing }) => {
          const photo = photoOf(game, id);
          const behind = thing.look?.photo && !isDeepStrictEqual(thing.look.photo, read[id]?.framed);
          return { id, extends: from, base, changes: { extends: from, ...changes }, news: library.has(from) ? differences(base, library.get(from)) : [],
            ...(existsSync(photo) && { photo: Math.round(statSync(photo).mtimeMs) }), ...(behind && { behind }) };
        }) };
    } catch (error) { return { name, tables: [], things: [], error: error.message }; }
  }) };
}

// What Blockout shows of a kind, in metres. The rules count in centimetres.
function catalogEntry(id, name, { rules = {}, body, trap }) {
  return { id, kind: idPattern.test(id) ? kindOf(id) : 'breakable', name, ...(body && { body }),
    ...(kindOf(id) === 'npc' && { sight: { distance: rules.sight / 100, degrees: rules.view ?? 360 } }),
    ...(rules.loot && { loot: rules.loot }), ...(trap && { trap }) };
}

function outputs(game) {
  const optional = (...path) => existsSync(join(game, ...path)) ? readJson(join(game, ...path)) : {};
  const world = optional('data', 'world.json');
  const { names = {} } = optional('data', 'text', 'messages.json');
  const { loot: tables = {} } = optional('data', 'loot.json');
  const things = readGame(game);
  const files = {};
  const attacks = new Map();
  for (const { id, thing } of things) {
    const section = sections[kindOf(id)];
    if (!section) continue;
    if (world[section]?.[id]) throw new Error(`${id} is in data/world.json too. Take it out there`);
    for (const attack of Object.keys(thing.attacks ?? {})) {
      const other = attacks.get(attack) ?? (world.attacks?.[attack] && 'data/world.json');
      if (other) throw new Error(`${attack} of ${id} is in ${other} too`);
      attacks.set(attack, id);
    }
    if (thing.rules.loot && !tables[thing.rules.loot]) throw new Error(`${id} drops ${thing.rules.loot}, which data/loot.json does not have`);
    files[`kinds/${id}.json`] = { ...(thing.attacks && { attacks: thing.attacks }), [section]: { [id]: thing.rules } };
  }
  files['text.json'] = { names: Object.fromEntries(things.map(({ id, thing }) => [id, thing.name])),
    descriptions: Object.fromEntries(things.filter(({ thing }) => thing.description).map(({ id, thing }) => [id, thing.description])) };
  // The game's own kinds are for placing in Blockout too.
  const own = [...Object.values(sections), 'breakables'].flatMap(section => Object.entries(world[section] ?? {}))
    .map(([id, rules]) => catalogEntry(id, names[id] ?? id, { rules }));
  const read = readUnreal(game);
  const photo = id => existsSync(photoOf(game, id)) && { photo: `photos/${id}.png` };
  files['catalog.json'] = { things: [...things.map(({ id, thing }) => catalogEntry(id, thing.name, thing)), ...own].sort(byId)
    .map(entry => {
      const { framed, ...said } = read[entry.id] ?? {};
      return { ...entry, ...said, ...photo(entry.id) };
    }) };
  return files;
}

/** Writes data/library/ from what the game accepted and changes. With check it writes nothing and fails when that is out of date. */
export function buildLibrary(game, { check = false } = {}) {
  const folder = join(game, 'data', 'library');
  const files = Object.entries(outputs(game)).map(([name, value]) => ({ name, content: text(value) }));
  const old = globSync('kinds/*.json', { cwd: folder }).filter(name => !files.some(file => file.name === name));
  if (check) {
    const stale = [...files.filter(({ name, content }) => !existsSync(join(folder, name)) || readFileSync(join(folder, name), 'utf8') !== content).map(({ name }) => name), ...old];
    if (stale.length) throw new Error(`Out of date in data/library: ${stale.join(', ')}. Run supplydrop library build`);
  } else {
    old.forEach(name => rmSync(join(folder, name)));
    files.forEach(({ name, content }) => write(join(folder, name), content));
  }
  return files.map(({ name }) => `data/library/${name}`);
}
