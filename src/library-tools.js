import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { projects } from './fetch.js';
import { acceptThings, buildLibrary, gameSettings, merge, missingAbilities, readGame, readLibrary, saveAbility, saveGameThing, saveThing, slug } from './library.js';
import { configFile, readConfig } from './settings.js';
import { nativePath } from './windows.js';

// Making and changing interactives without the form: the same steps for the command line and the agent in the app.

/** The folder of the library, undefined before one is chosen. */
export const libraryFolder = () => {
  const { library } = readConfig(configFile());
  return library && nativePath(library);
};
const chosenFolder = () => {
  const folder = libraryFolder();
  if (!folder) throw new Error(`No library yet. The user chooses its folder under Interactives, or as "library" in ${configFile()}`);
  return folder;
};

/** The listed projects that take things from the library, which their supplydrop.json says. */
export const libraryGames = db => projects(db).flatMap(({ name, file }) => {
  const game = dirname(nativePath(file));
  return existsSync(join(game, 'supplydrop.json')) && gameSettings(game) ? [{ name, folder: game }] : [];
});

// What it does, under a name of its own each. Values left out are what the ability starts with.
function named(does, abilities) {
  const entries = {};
  for (const { when, ability: id, values, name = id } of does) {
    const fields = abilities.find(each => each.id === id)?.fields;
    if (!fields) throw new Error(`No ability ${id}. There are: ${abilities.map(each => each.id).join(', ')}. Make a new one if none fits`);
    let free = name;
    for (let count = 2; entries[free]; count++) free = `${name}-${count}`;
    const starts = Object.entries(fields).filter(([, { start }]) => start !== undefined).map(([field, { start }]) => [field, start]);
    entries[free] = { when: when.toLowerCase(), ability: id, values: { ...Object.fromEntries(starts), ...values } };
  }
  return entries;
}

export function createThing({ name, group, description, does = [], holds = [], mesh, picture, scale }) {
  const folder = chosenFolder();
  const thing = { id: slug(name), name, ...(group && { group }), ...(description && { description }),
    does: named(does, readLibrary(folder).abilities), ...(holds.length && { holds }), ...((mesh || picture) && { look: { ...(mesh && { mesh }), ...(picture && { picture }), ...(scale && { scale }) } }) };
  saveThing(folder, null, thing);
  return thing;
}

/** Changes only what the patch names; null takes a field out. With a game it changes that game's version. */
export function changeThing(id, patch, game) {
  const folder = chosenFolder();
  const before = game ? readGame(game).find(each => each.id === id)?.thing : readLibrary(folder).things.find(each => each.id === id);
  if (!before) throw new Error(`No ${id} in ${game ? 'this game. Accept it first' : 'the library'}`);
  const after = merge(before, patch);
  if (game) saveGameThing(folder, game, before, after);
  else saveThing(folder, before, after);
  return { before, after };
}

export function createAbility({ name, means, icon, fields = [] }) {
  const ability = { id: slug(name), name, ...(icon && { icon }), means,
    fields: Object.fromEntries(fields.map(({ name: field, ...about }) => [slug(field), { name: field, ...about }])) };
  saveAbility(chosenFolder(), ability);
  return ability;
}

export const acceptInto = (game, ids) => ({ accepted: acceptThings(chosenFolder(), game, ids), ...buildLibrary(game) });
export const missingFrom = (game, name) => missingAbilities(chosenFolder(), game, name);
export const listLibrary = () => readLibrary(chosenFolder());

const read = value => { try { return JSON.parse(value); } catch { return value; } };

const pair = /([a-z][a-z0-9-]*)=("(?:[^"\\]|\\.)*"|\S+)/g;

/** "used: strike windup=450 reach=1.9 as slash". Text with spaces goes in double quotes. */
export function doesFrom(spec) {
  const [, when, ability, rest] = spec.match(/^\s*([^:]+?)\s*:\s*([a-z][a-z0-9-]*)(.*)$/s) ?? [];
  const left = rest?.replace(pair, '').trim();
  const [, name] = left?.match(/^as\s+([a-z][a-z0-9-]*)$/) ?? [];
  if (!ability || (left && !name)) throw new Error(`Write what it does like "used: heal amount=40", not "${spec}"`);
  return { when, ability, ...(name && { name }), values: Object.fromEntries([...rest.matchAll(pair)].map(([, field, value]) => [field, read(value)])) };
}

/** "salve" or "salve=2" */
export function holdFrom(spec) {
  const [, thing, count] = spec.match(/^\s*([a-z][a-z0-9-]*)\s*(?:=\s*(\d+))?\s*$/) ?? [];
  if (!thing) throw new Error(`Write what it holds like "salve=2", not "${spec}"`);
  return { thing, ...(count && { count: Number(count) }) };
}

/** "Lasts = 4 s" */
export function fieldFrom(spec) {
  const [, name, start, unit] = spec.match(/^\s*(.+?)\s*(?:=\s*(\d+(?:\.\d+)?)\s*(.*?))?\s*$/) ?? [];
  if (!name) throw new Error(`Write a number like "Lasts = 4 s", not "${spec}"`);
  return { name, ...(start && { start: Number(start) }), ...(unit && { unit }) };
}

/** ["does.heal.values.amount=50", "group=Item"] as a patch */
export function patchFrom(pairs) {
  const patch = {};
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at < 1) throw new Error(`Write a change like does.heal.values.amount=50, not "${pair}"`);
    const path = pair.slice(0, at).split('.');
    const last = path.pop();
    path.reduce((inside, key) => inside[key] ??= {}, patch)[last] = read(pair.slice(at + 1));
  }
  return patch;
}

const doesSchema = { type: 'array', description: 'What it does. Give an entry a name only when it has several of one ability.', items: { type: 'object', additionalProperties: false, required: ['when', 'ability'], properties: {
  when: { type: 'string', description: 'The moment, in a few words such as used, used hard, it hits, it lands, held, touched, opened, killed or always. Reuse one from list_interactives when it fits.' },
  ability: { type: 'string', description: 'An ability id from list_abilities.' },
  values: { type: 'object', description: "The ability's fields by id. Those left out take their start values." },
  name: { type: 'string', description: 'Lowercase, such as slash.' } } } };
const holdsSchema = { type: 'array', description: 'The interactives it gives when it dies, opens or breaks, by id.', items: { type: 'object', additionalProperties: false, required: ['thing'], properties: {
  thing: { type: 'string' }, count: { type: 'integer', minimum: 1 } } } };
const gameSchema = { type: 'string', description: "A game from list_interactives, to change only that game's version. Leave out for the shared one." };

/** The agent's tools for interactives. linked turns an asset link into { pack, path }. */
export function interactiveTools(db, linked) {
  const gameNamed = name => {
    const game = libraryGames(db).find(each => each.name === name);
    if (!game) throw new Error(`No game ${name} that uses the library. There are: ${libraryGames(db).map(each => each.name).join(', ') || 'none'}`);
    return game.folder;
  };
  const changed = (notify, thing) => notify({ type: 'interactives', thing });
  return [
    {
      name: 'list_interactives',
      description: 'The items, weapons, NPCs, traps and other things the user makes once for all their games, with what each does, and which games use them.',
      inputSchema: { type: 'object', additionalProperties: false, properties: { query: { type: 'string', description: 'Words from its name, group, description or abilities. Leave out for all.' } } },
      run({ query = '' }) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const games = libraryGames(db).map(({ name, folder }) => ({ name, uses: readGame(folder).map(({ extends: from }) => from) }));
        const things = listLibrary().things.filter(thing => words.every(word => JSON.stringify(thing).toLowerCase().includes(word)));
        return { found: things.length, games: games.map(({ name }) => name), things: things.slice(0, 50).map(({ id, name, group, description, does, holds }) =>
          ({ id, name, group, description, does, holds, usedIn: games.filter(({ uses }) => uses.includes(id)).map(({ name: game }) => game) })) };
      },
    },
    {
      name: 'list_abilities',
      description: 'Every ability an interactive can have: what happens and its fields with units. Shared by all of them.',
      inputSchema: { type: 'object', properties: {} },
      run: () => ({ abilities: listLibrary().abilities }),
    },
    {
      name: 'create_interactive',
      description: 'Make a new interactive in the shared library. Games use it once they accept it.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['name', 'does'], properties: {
        name: { type: 'string' }, group: { type: 'string', description: 'One word for finding it, such as Item, Weapon or Trap. Reuse one.' },
        description: { type: 'string', description: 'What the player reads about it, one or two short sentences.' },
        does: doesSchema, holds: holdsSchema, model: { type: 'string', description: 'The asset: link of the mesh it looks like.' },
        picture: { type: 'string', description: 'The asset: link of an image of it, when there is no mesh yet. One can be made from it.' } } },
      run({ model, picture, ...about }, { notify }) {
        const { id } = createThing({ ...about, ...(model && { mesh: linked(model) }), ...(picture && { picture: linked(picture) }) });
        changed(notify, id);
        return `Made ${id}. The page shows it now.`;
      },
    },
    {
      name: 'change_interactive',
      description: 'Change an interactive. Only what is named in changes changes; null takes a field out. Returns it before and after.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['id', 'changes'], properties: {
        id: { type: 'string' }, game: gameSchema,
        changes: { type: 'object', description: 'In its own shape, such as {"does":{"heal":{"values":{"amount":50}}}} or {"does":{"burn":null}}. does has entries by name, each with when, ability and all of its values. holds is replaced as a whole; with game, a line can also be one of its own things or a roll of its loot table, such as {"item":"item.coin","count":5} or {"loot":"loot.common"}.' } } },
      run({ id, game, changes }, { notify }) {
        const result = changeThing(id, changes, game && gameNamed(game));
        changed(notify, id);
        return result;
      },
    },
    {
      name: 'create_ability',
      description: 'Add a new ability to the library, when none in list_abilities fits. Say what happens so clearly that a programmer who never saw it could build it. It works in a game only once somebody builds it there.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['name', 'means'], properties: {
        name: { type: 'string', description: 'A verb, such as Turn to stone.' }, means: { type: 'string', description: 'What happens, how it ends, and what stops it.' },
        fields: { type: 'array', description: 'The numbers to set.', items: { type: 'object', additionalProperties: false, required: ['name', 'start'], properties: {
          name: { type: 'string' }, unit: { type: 'string', description: 'Metres and seconds, unless milliseconds read better.' }, start: { type: 'number' } } } } } },
      run(ability, { notify }) {
        const made = createAbility(ability);
        changed(notify);
        return made;
      },
    },
    {
      name: 'accept_interactives',
      description: "Bring shared interactives into a game, or a game's older versions up to date. The game's own changes stay on top.",
      inputSchema: { type: 'object', additionalProperties: false, required: ['ids', 'game'], properties: { ids: { type: 'array', minItems: 1, items: { type: 'string' } }, game: { type: 'string' } } },
      run({ ids, game }, { notify }) {
        const result = acceptInto(gameNamed(game), ids);
        changed(notify);
        return result;
      },
    },
    {
      name: 'missing_abilities',
      description: "The abilities that things use and a game doesn't have yet, each with what to tell the coding agent that builds it in the game. You can't build them yourself.",
      inputSchema: { type: 'object', additionalProperties: false, required: ['game'], properties: { game: { type: 'string' } } },
      run: ({ game }) => ({ missing: missingFrom(gameNamed(game), game) }),
    },
  ];
}
