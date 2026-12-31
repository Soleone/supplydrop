import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// The library holds things games share, things/<id>/thing.json, and what things can do, abilities/<id>.json. A thing's
// "does" says when it does what: { "heal": { "when": "used", "ability": "heal", "values": { "amount": 40 } } }. The
// entries have names, so a game can change one of them. Its "holds" lists the things it gives when it dies, opens or
// breaks: [{ "thing": "iron-key", "count": 2 }]. In a game's copy a line can also be one of that game's own things,
// { "item": "item.coin", "count": 5 }, or one roll of its loot tables, { "loot": "loot.common" }.
//
// A game keeps the copy of a thing it accepted in library/base/ and what it changes in library/things/. Its own
// translator, the program named in its supplydrop.json as library.translator, turns the merged things into what that
// game reads. It gets { things } as JSON on stdin, runs in the game's folder, and answers with
//   can      the abilities the game has, each with the moments it works at: { "heal": ["used"] }
//   ids      what the game calls each thing: { "salve": "item.salve" }
//   files    what goes into data/library/, by name
//   choices  optional, what a text value can be in this game: { "boost.what": ["damage"] }, and
//            what a line of holds can name, as "holds.item" and "holds.loot"
// It leaves out what the game can't do yet, and exits with an error message when a thing makes no sense there.

const idPattern = /^[a-z][a-z0-9-]*$/;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const byId = (a, b) => a.id < b.id ? -1 : 1;

export const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-$/g, '');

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

// What a value of each type looks like. A field without a type is a number.
const types = {
  number: { fits: value => Number.isFinite(value) && value >= 0, says: 'a number, 0 or more' },
  text: { fits: isText, says: 'text' },
  choice: { fits: (value, { options }) => options.includes(value), says: ({ options }) => `one of ${options.join(', ')}` },
  thing: { fits: value => typeof value === 'string' && idPattern.test(value), says: 'the id of a thing' },
  place: { fits: value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite), says: 'a place, [x, y, z] in metres' },
};
const typeOf = field => types[field.type ?? 'number'];

const checker = where => {
  const fail = what => { throw new Error(`${where}: ${what}`); };
  const only = (name, object, fields) => {
    if (!isObject(object)) fail(`${name} must be an object`);
    const unknown = Object.keys(object).find(field => !fields.includes(field));
    if (unknown) fail(`${name} has an unknown field ${unknown}`);
  };
  return { fail, only };
};

function checkAbility(ability, where) {
  const { fail, only } = checker(where);
  only('the ability', ability, ['id', 'name', 'icon', 'means', 'fields']);
  if (!idPattern.test(ability.id)) fail(`${ability.id} is no id like heal`);
  if (!isText(ability.name) || !isText(ability.means)) fail('it needs a name and, in "means", what happens');
  for (const [name, field] of Object.entries(ability.fields ?? {})) {
    if (!idPattern.test(name)) fail(`${name} is no name like amount`);
    only(name, field, ['name', 'type', 'unit', 'start', 'options', 'optional']);
    if (!isText(field.name)) fail(`${name} needs a name to show`);
    if (!Object.hasOwn(types, field.type ?? 'number')) fail(`${name} has the type ${field.type}, not ${Object.keys(types).join(', ')}`);
    if (field.type === 'choice' && !(Array.isArray(field.options) && field.options.every(isText))) fail(`${name} needs options`);
    if (field.start !== undefined && !typeOf(field).fits(field.start, field)) fail(`${name} can't start at ${JSON.stringify(field.start)}`);
  }
  return ability;
}

// How the inventory's picture looks at a thing: angle is [pitch, yaw, roll] in Unreal's degrees, zoom 1 fits it in,
// and shift moves it to the right and up, in parts of the picture's width.
function checkPhoto(photo, { only, fail }) {
  only('look.photo', photo, ['angle', 'zoom', 'shift']);
  const { angle, zoom, shift } = photo;
  if (!Array.isArray(angle) || angle.length !== 3 || !angle.every(Number.isFinite) || Math.abs(angle[0]) > 89) fail('look.photo.angle must be [pitch, yaw, roll], with a pitch from -89 to 89');
  if (!(zoom >= 0.5 && zoom <= 4)) fail('look.photo.zoom must be from 0.5 to 4');
  if (!Array.isArray(shift) || shift.length !== 2 || !shift.every(part => Math.abs(part) <= 2)) fail('look.photo.shift must be [right, up], each from -2 to 2');
}

function checkHolds(holds, inGame, { only, fail }) {
  if (!Array.isArray(holds)) fail('holds must be a list');
  for (const [at, line] of holds.entries()) {
    const name = `holds ${at + 1}`;
    only(name, line, ['thing', 'item', 'loot', 'count']);
    const [kind, second] = ['thing', 'item', 'loot'].filter(each => line[each] !== undefined);
    if (!kind || second || !isText(line[kind])) fail(`${name} must name one thing${inGame ? ', item or loot table' : ''}`);
    if (kind !== 'thing' && !inGame) fail(`${name} names ${line[kind]}, which belongs to one game, so it goes in that game's library/things`);
    if (kind === 'thing' && !idPattern.test(line.thing)) fail(`${name}: ${line.thing} is no id like iron-key`);
    if (line.count !== undefined && (kind === 'loot' || !Number.isInteger(line.count) || line.count < 1)) fail(`${name} needs a whole count of 1 or more, and a loot table none`);
  }
}

/** inGame is a game's copy, which can also hold that game's own items and loot tables. */
function checkThing(thing, where, inGame = false) {
  const check = checker(where);
  const { fail, only } = check;
  const asset = (name, value) => {
    only(name, value, ['pack', 'path']);
    if (![value.pack, value.path].every(isText)) fail(`${name} needs a pack and a path`);
  };
  only('the thing', thing, ['id', 'name', 'group', 'description', 'does', 'holds', 'look', 'sounds', 'unreal']);
  if (typeof thing.id !== 'string' || !idPattern.test(thing.id)) fail(`${thing.id} is no id like iron-key`);
  if (!isText(thing.name)) fail('it needs a name');
  for (const field of ['group', 'description']) if (thing[field] !== undefined && !isText(thing[field])) fail(`${field} must be text`);
  for (const [name, does] of Object.entries(thing.does ?? {})) {
    if (!idPattern.test(name)) fail(`${name} is no name like slash`);
    only(`does.${name}`, does, ['when', 'ability', 'values']);
    if (!isText(does.when) || !isText(does.ability)) fail(`does.${name} needs a when and an ability`);
    if (does.values !== undefined && !isObject(does.values)) fail(`does.${name}.values must be an object`);
  }
  if (thing.holds !== undefined) checkHolds(thing.holds, inGame, check);
  if (thing.look) {
    only('look', thing.look, ['mesh', 'picture', 'scale', 'photo']);
    // The picture stands in until there is a model, and one can be made from it.
    if (!thing.look.mesh && !thing.look.picture) fail('look needs a mesh or a picture');
    if (thing.look.mesh) asset('look.mesh', thing.look.mesh);
    if (thing.look.picture) asset('look.picture', thing.look.picture);
    if (thing.look.photo) checkPhoto(thing.look.photo, check);
    if (thing.look.scale !== undefined && !(thing.look.scale > 0)) fail('look.scale must be a number above 0');
  }
  for (const [name, sound] of Object.entries(thing.sounds ?? {})) asset(`sounds.${name}`, sound);
  if (thing.unreal) {
    if (!isObject(thing.unreal)) fail('unreal must be an object');
    const wrong = Object.keys(thing.unreal).find(name => !/^\/Game\/[\w/]+$/.test(thing.unreal[name]));
    if (wrong) fail(`unreal ${wrong} must be an asset under /Game, such as /Game/Audio/S_Gulp`);
  }
  return thing;
}

/** Whether every value is one its ability asks for. A game's files don't need the library, so only writing checks this. */
function checkValues(thing, abilities, where) {
  const { fail, only } = checker(where);
  for (const [name, { ability: id, values = {} }] of Object.entries(thing.does ?? {})) {
    const ability = abilities.find(each => each.id === id);
    if (!ability) fail(`does.${name} uses the ability ${id}, which the library does not have`);
    const fields = ability.fields ?? {};
    only(`does.${name}.values`, values, Object.keys(fields));
    for (const [field, about] of Object.entries(fields)) {
      if (values[field] === undefined && about.optional) continue;
      const { fits, says } = typeOf(about);
      if (!fits(values[field], about)) fail(`does.${name}.values.${field} must be ${typeof says === 'function' ? says(about) : says}`);
    }
  }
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

/** What merge needs to turn one thing into the other. Undefined when they are the same. */
export function changesTo(before, after) {
  if (isDeepStrictEqual(before, after)) return undefined;
  if (!isObject(before) || !isObject(after)) return after;
  return Object.fromEntries([...new Set([...Object.keys(after), ...Object.keys(before)])]
    .map(key => [key, after[key] === undefined ? null : changesTo(before[key], after[key])]).filter(([, value]) => value !== undefined));
}

/** Every value that differs, by its path such as does › heal › values › amount. */
export function differences(before, after, path = '') {
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .flatMap(key => differences(before[key], after[key], path ? `${path} › ${key}` : key));
  }
  return isDeepStrictEqual(before, after) ? [] : [{ field: path, before, after }];
}

const thingFile = (folder, id) => join(folder, 'things', id, 'thing.json');
const abilityFile = (folder, id) => join(folder, 'abilities', `${id}.json`);

export function readLibrary(folder) {
  const abilities = globSync('abilities/*.json', { cwd: folder }).map(name => {
    const file = join(folder, name);
    const ability = checkAbility(readJson(file), file);
    if (file !== abilityFile(folder, ability.id)) throw new Error(`${file}: ${ability.id} belongs in abilities/${ability.id}.json`);
    return ability;
  }).sort(byId);
  const things = globSync('things/*/thing.json', { cwd: folder }).map(name => {
    const file = join(folder, name);
    const thing = checkThing(readJson(file), file);
    if (file !== thingFile(folder, thing.id)) throw new Error(`${file}: ${thing.id} belongs in things/${thing.id}/`);
    if (thing.unreal) throw new Error(`${file}: unreal names one game's assets, so it goes in that game's library/things/${thing.id}.json`);
    checkValues(thing, abilities, file);
    return thing;
  }).sort(byId);
  return { things, abilities };
}

export const photoOf = (game, gameId) => join(game, 'data', 'library', 'photos', `${gameId}.png`);
const basePath = (game, id) => join(game, 'library', 'base', `${id}.json`);
const changesPath = (game, id) => join(game, 'library', 'things', `${id}.json`);
export const gameSettings = game => readJson(join(game, 'supplydrop.json')).library;

/** What the game's assets say, by its ids, as library build --unreal last read it. framed is the look.photo its photo was taken with. */
const readUnreal = game => {
  const file = join(game, 'library', 'unreal.json');
  return existsSync(file) ? readJson(file) : {};
};

/** The things a game uses: what it accepted, what it changes, and both merged. game is the project's folder. */
export function readGame(game) {
  return globSync('library/things/*.json', { cwd: game }).map(name => {
    const file = join(game, name);
    const id = basename(name, '.json');
    const { extends: from, ...changes } = readJson(file);
    if (!isText(from)) throw new Error(`${file} must say which library thing it extends`);
    if (changes.id) throw new Error(`${file}: the id is the file's name`);
    if (!existsSync(basePath(game, from))) throw new Error(`${file} extends ${from}, which this game has not accepted`);
    const base = readJson(basePath(game, from));
    return { id, extends: from, base, changes, thing: checkThing({ ...merge(base, changes), id }, file, true) };
  }).sort(byId);
}

/** Has the game say what it makes of things. */
export function translate(game, things) {
  const translator = gameSettings(game)?.translator;
  if (!translator) throw new Error(`${join(game, 'supplydrop.json')} has no library.translator, the program that turns things into this game's files`);
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [join(game, translator)],
    { cwd: game, input: JSON.stringify({ things }), encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (error || status !== 0) throw new Error(error ? `${translator} did not finish: ${error.message}` : stderr.trim() || `${translator} failed`);
  let answer;
  try { answer = JSON.parse(stdout); }
  catch { throw new Error(`${translator} did not answer with JSON`); }
  if (![answer.can, answer.ids, answer.files].every(isObject)) throw new Error(`${translator} must answer with can, ids and files`);
  return answer;
}

const works = (can, { ability, when }) => Boolean(can[ability]?.includes(when));
const missingIn = (can, things) => things.flatMap(({ id, does = {} }) => Object.values(does)
  .filter(each => !works(can, each)).map(({ ability, when }) => ({ thing: id, ability, when })));

/** What changed in the library since the game accepted it, by library id. */
export function diffLibrary(folder, game) {
  const library = new Map(readLibrary(folder).things.map(thing => [thing.id, thing]));
  const accepted = new Map(readGame(game).map(({ extends: from, base }) => [from, base]));
  return [...accepted].map(([id, base]) => library.has(id) ? { id, changes: differences(base, library.get(id)) } : { id, missing: true });
}

/** Copies library things into a game as they are now. The game's own changes stay on top. */
export function acceptThings(folder, game, ids) {
  const library = new Map(readLibrary(folder).things.map(thing => [thing.id, thing]));
  const unknown = ids.find(id => !library.has(id));
  if (unknown) throw new Error(`No ${unknown} in ${folder}`);
  const used = new Set(globSync('library/things/*.json', { cwd: game }).map(name => readJson(join(game, name)).extends));
  for (const id of ids) {
    write(basePath(game, id), text(library.get(id)));
    if (!used.has(id)) write(changesPath(game, id), text({ extends: id }));
  }
  return ids;
}

// Puts a file back as it was when what follows from the change doesn't work out.
function replace(file, value, follow) {
  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  write(file, text(value));
  try { return follow(); }
  catch (error) {
    if (before === undefined) rmSync(file);
    else write(file, before);
    throw error;
  }
}
const sameAsOpened = (now, was, what) => {
  if (!isDeepStrictEqual(now, was)) throw new Error(`${what} changed since you opened it. Reload the page`);
};

/** Saves a library thing, a new one when there was none before. Games keep theirs until they accept it. */
export function saveThing(folder, was, thing) {
  if (!idPattern.test(thing.id) || (was && was.id !== thing.id)) throw new Error('A thing keeps its id, a name like iron-key');
  const file = thingFile(folder, thing.id);
  if (!was && existsSync(file)) throw new Error(`There is already a ${thing.id}`);
  if (was) sameAsOpened(existsSync(file) ? readJson(file) : undefined, was, thing.name);
  replace(file, thing, () => readLibrary(folder));
}

/** Saves a game's version of a thing, as what it changes about the shared one, and builds, so a running game takes it. */
export function saveGameThing(folder, game, was, thing) {
  const used = readGame(game).find(({ id }) => id === thing.id);
  if (!used) throw new Error(`This game has no ${thing.id}`);
  sameAsOpened(used.thing, was, thing.name);
  checkValues(thing, readLibrary(folder).abilities, thing.id);
  const changes = changesTo({ ...used.base, id: thing.id }, thing) ?? {};
  replace(changesPath(game, thing.id), { extends: used.extends, ...changes }, () => buildLibrary(game));
}

export function saveAbility(folder, ability) {
  const file = abilityFile(folder, checkAbility(ability, ability.name ?? 'The ability').id);
  if (existsSync(file)) throw new Error(`There is already an ability ${ability.id}`);
  write(file, text(ability));
}

const written = (value, { unit }) => `${Array.isArray(value) ? value.join(', ') : value}${unit ? ` ${unit}` : ''}`;

/**
 * The abilities some thing uses and the game doesn't have yet, each with the moments and things that need it, and what
 * to tell an agent that builds it.
 */
function toBuild(can, things, abilities, name, hasAssets) {
  return [...Map.groupBy(missingIn(can, things), ({ ability }) => ability)].map(([id, uses]) => {
    const { name: called, means, fields = {} } = abilities.find(each => each.id === id) ?? { name: id, means: '' };
    const choice = Object.keys(fields).find(field => fields[field].type === 'choice');
    const users = [...new Set(uses.map(({ thing }) => thing))];
    const used = users.flatMap(user => {
      const { name: thing, does } = things.find(each => each.id === user);
      return Object.values(does).filter(each => each.ability === id && !works(can, each)).map(({ when, values = {} }) =>
        `- ${thing} (${user}), when ${when}${Object.entries(values).map(([field, value]) => `, ${field} ${written(value, fields[field] ?? {})}`).join('')}`);
    });
    return { ability: id, name: called, whens: [...new Set(uses.map(({ when }) => when))], things: users, brief: [
      `Build the ability "${called}" (${id}) in ${name}.`, means, `Used by:\n${used.join('\n')}`,
      `Make it part of the game's own rules, for any thing that has it. Then have the game's translator, named in its supplydrop.json, write what the rules read, and list ${id} under "can" with the moments it works at.${choice ? ` If the game only has some options of ${choice}, name those under "choices" as "${id}.${choice}".` : ''}`,
      hasAssets && `Things need their look in the game too: "supplydrop library build --unreal --project ${name}" makes it, with the project closed in Unreal.`,
      `Done when a test of the game shows it, and "supplydrop library missing --project ${name}" no longer lists it.`].filter(Boolean).join('\n\n') };
  });
}

/** What the game has to learn before every thing works there. Things it hasn't accepted count too. */
export function missingAbilities(folder, game, name) {
  const { things, abilities } = readLibrary(folder);
  const own = readGame(game);
  return toBuild(translate(game, own.map(({ thing }) => thing)).can, withOwn(things, own), abilities, name, Boolean(gameSettings(game).assets));
}
const withOwn = (things, own) => [...things.filter(({ id }) => !own.some(each => each.id === id)), ...own.map(({ thing }) => thing)];

/** Everything the page shows: the library, and for each game what it makes of it. */
export function libraryPage(folder, games) {
  const library = readLibrary(folder);
  const shared = new Map(library.things.map(thing => [thing.id, thing]));
  return { ...library, games: games.map(({ name, folder: game }) => {
    const page = { name, can: {}, choices: {}, things: [], toBuild: [] };
    try {
      const own = readGame(game);
      const read = readUnreal(game);
      const { assets = {} } = gameSettings(game) ?? {};
      page.things = own.map(({ id, extends: from, base, thing }) => ({ id, extends: from, base: { ...base, id }, thing,
        news: shared.has(from) ? differences(base, shared.get(from)) : [] }));
      const { can, ids, choices = {} } = translate(game, own.map(({ thing }) => thing));
      Object.assign(page, { can, choices, toBuild: toBuild(can, withOwn(library.things, own), library.abilities, name, Object.keys(assets).length > 0) });
      for (const entry of page.things) {
        const photo = photoOf(game, ids[entry.id]);
        if (existsSync(photo)) entry.photo = { id: ids[entry.id], taken: Math.round(statSync(photo).mtimeMs) };
        entry.pictured = Boolean(assets[String(ids[entry.id]).split('.')[0]]?.read?.photo);
        entry.behind = Boolean(entry.thing.look?.photo && !isDeepStrictEqual(entry.thing.look.photo, read[ids[entry.id]]?.framed));
      }
    } catch (error) { page.error = error.message; }
    return page;
  }) };
}

/** Writes data/library/ as the game's translator says. With check it writes nothing and fails when that is out of date. */
export function buildLibrary(game, { check = false } = {}) {
  const things = readGame(game).map(({ thing }) => thing);
  const answer = translate(game, things);
  const folder = join(game, 'data', 'library');
  const files = Object.entries(answer.files).map(([name, value]) => ({ name, content: text(value) }));
  const outside = files.find(({ name }) => !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.json$/.test(name));
  if (outside) throw new Error(`The translator can't write ${outside.name}, only .json files in data/library`);
  const old = globSync('**/*.json', { cwd: folder }).map(name => name.replaceAll('\\', '/')).filter(name => !files.some(file => file.name === name));
  if (check) {
    const stale = [...files.filter(({ name, content }) => !existsSync(join(folder, name)) || readFileSync(join(folder, name), 'utf8') !== content).map(({ name }) => name), ...old];
    if (stale.length) throw new Error(`Out of date in data/library: ${stale.join(', ')}. Run supplydrop library build`);
  } else {
    old.forEach(name => rmSync(join(folder, name)));
    files.forEach(({ name, content }) => write(join(folder, name), content));
  }
  return { files: files.map(({ name }) => `data/library/${name}`), missing: missingIn(answer.can, things) };
}
