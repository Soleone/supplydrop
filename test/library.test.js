import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { catalogTools } from '../src/agent.js';
import { openCatalog } from '../src/catalog.js';
import { addProject } from '../src/fetch.js';
import { planAssets } from '../src/library-assets.js';
import { acceptThings, buildLibrary, changesTo, diffLibrary, libraryPage, merge, missingAbilities, readGame, readLibrary, saveAbility, saveGameThing, saveThing } from '../src/library.js';

const all = ['guard', 'pendulum', 'salve', 'sword', 'wall-dart'];
const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'supplydrop-library-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const library = join(root, 'library');
  const game = join(root, 'Game');
  cpSync(fixture('library'), library, { recursive: true });
  const read = (...path) => JSON.parse(readFileSync(join(game, ...path), 'utf8'));
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(value));
  };
  write('Game/data/loot.json', { loot: { 'loot.common': {} } });
  write('Game/supplydrop.json', { library: { translator: 'translate.mjs' } });
  cpSync(fixture('translate.mjs'), join(game, 'translate.mjs'));
  const shared = id => readLibrary(library).things.find(each => each.id === id);
  return { root, library, game, read, write, shared };
}

test('objects merge, lists replace and null removes, and changesTo finds what merge needs', () => {
  const [before, after] = [{ a: { b: 1, c: 2 }, list: [1, 2], gone: 1 }, { a: { b: 3, c: 2 }, list: [4], added: { x: 1 } }];
  assert.deepEqual(changesTo(before, after), { a: { b: 3 }, list: [4], added: { x: 1 }, gone: null });
  assert.deepEqual(merge(before, changesTo(before, after)), after);
  assert.equal(changesTo(after, after), undefined);
});

test('a game builds what it accepted with its own changes, through its own translator', t => {
  const { library, game, read, write } = setup(t);
  acceptThings(library, game, all);
  write('Game/library/things/salve.json', { extends: 'salve', does: { heal: { values: { amount: 60 } } } });
  write('Game/library/things/strong-salve.json', { extends: 'salve', name: 'Strong salve', does: { heal: { values: { amount: 80 } } } });
  const { files, missing } = buildLibrary(game);
  assert.deepEqual(files, ['data/library/cards.json']);
  const cards = read('data/library/cards.json');
  assert.deepEqual(cards.filter(card => card.gives), [{ of: 'salve', gives: 3 }, { of: 'strong-salve', gives: 4 }]);
  assert.deepEqual(cards.filter(({ of }) => of === 'sword').map(({ takes }) => takes), [1, 0.9, 1.4, 2]);
  // What it can't do is left out and said.
  assert.ok(missing.some(({ thing, ability, when }) => thing === 'pendulum' && ability === 'swing' && when === 'always'));
  assert.ok(!missing.some(({ ability }) => ability === 'heal'));
});

test('building again changes nothing, check finds what is out of date, and files the translator dropped go', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, all);
  write('Game/extra', {});
  buildLibrary(game);
  buildLibrary(game, { check: true });
  write('Game/data/library/photos/card-salve.png', {});
  rmSync(join(game, 'extra'));
  assert.throws(() => buildLibrary(game, { check: true }), /more\/extra\.json/);
  assert.ok(existsSync(join(game, 'data/library/more/extra.json')));
  buildLibrary(game);
  assert.ok(!existsSync(join(game, 'data/library/more/extra.json')));
  assert.ok(existsSync(join(game, 'data/library/photos/card-salve.png')));
});

test('a library change reaches a game only once accepted, and keeps the game\'s changes', t => {
  const { library, game, write, shared } = setup(t);
  acceptThings(library, game, ['salve']);
  write('Game/library/things/salve.json', { extends: 'salve', name: 'Balm' });
  const before = shared('salve');
  saveThing(library, before, merge(before, { does: { heal: { values: { amount: 60 } } } }));
  assert.deepEqual(diffLibrary(library, game), [{ id: 'salve', changes: [{ field: 'does › heal › values › amount', before: 40, after: 60 }] }]);
  const amount = () => readGame(game)[0].thing.does.heal.values.amount;
  assert.equal(amount(), 40);
  acceptThings(library, game, ['salve']);
  assert.deepEqual(diffLibrary(library, game), [{ id: 'salve', changes: [] }]);
  assert.deepEqual([amount(), readGame(game)[0].thing.name], [60, 'Balm']);
});

test('mistakes are refused by name', t => {
  const { library, game, write, shared } = setup(t);
  acceptThings(library, game, all);
  const salve = shared('salve');
  const refused = (change, message) => assert.throws(() => saveThing(library, salve, merge(salve, change)), message);
  refused({ wieght: 2 }, /unknown field wieght/);
  refused({ does: { heal: { values: { amuont: 2 } } } }, /unknown field amuont/);
  refused({ does: { heal: { values: { amount: null } } } }, /amount must be a number/);
  refused({ does: { heal: { ability: 'cure' } } }, /ability cure, which the library does not have/);
  refused({ does: { heal: { when: '' } } }, /needs a when/);
  refused({ holds: { thing: 'sword' } }, /holds must be a list/);
  refused({ holds: [{ thing: 'sword' }, {}] }, /holds 2 must name one thing/);
  refused({ holds: [{ thing: 'sword', count: 0 }] }, /whole count of 1 or more/);
  refused({ holds: [{ loot: 'loot.common' }] }, /belongs to one game/);
  assert.deepEqual(shared('salve'), salve);
  assert.throws(() => saveThing(library, null, salve), /already a salve/);
  assert.throws(() => saveThing(library, null, { id: '../out', name: 'Out' }), /keeps its id/);
  assert.throws(() => acceptThings(library, game, ['nothing']), /No nothing/);
  write('Game/library/things/balm.json', { extends: 'balm' });
  assert.throws(() => buildLibrary(game), /has not accepted/);
  rmSync(join(game, 'library/things/balm.json'));
  write('Game/supplydrop.json', { library: { translator: 'nothing.mjs' } });
  assert.throws(() => buildLibrary(game), /nothing\.mjs/);
  write('Game/supplydrop.json', { library: {} });
  assert.throws(() => buildLibrary(game), /has no library\.translator/);
});

test('a new thing with a new ability works in a game once its translator does it', t => {
  const { library, game } = setup(t);
  acceptThings(library, game, ['salve']);
  assert.deepEqual(missingAbilities(library, game, 'Game').map(({ ability }) => ability).sort(), ['alive', 'draw', 'fight', 'see', 'shoot', 'swing', 'use-thing']);
  saveAbility(library, { id: 'petrify', name: 'Turn to stone', means: 'They turn grey and stand still.', fields: { lasts: { name: 'Lasts', unit: 's', start: 4 } } });
  assert.throws(() => saveAbility(library, { id: 'petrify', name: 'Turn to stone', means: 'Again.' }), /already/);
  saveThing(library, null, { id: 'stare', name: 'Stare', does: { petrify: { when: 'it hits', ability: 'petrify', values: { lasts: 6 } } } });
  const { brief, ...missing } = missingAbilities(library, game, 'Game').find(({ ability }) => ability === 'petrify');
  assert.deepEqual(missing, { ability: 'petrify', name: 'Turn to stone', whens: ['it hits'], things: ['stare'] });
  for (const told of ['They turn grey', 'Stare (stare), when it hits, lasts 6 s']) assert.ok(brief.includes(told), told);
  acceptThings(library, game, ['stare']);
  buildLibrary(game);
  const translator = join(game, 'translate.mjs');
  writeFileSync(translator, readFileSync(translator, 'utf8').replace("heal: ['used']", "heal: ['used'], petrify: ['it hits']"));
  assert.ok(!missingAbilities(library, game, 'Game').some(({ ability }) => ability === 'petrify'));
});

test('the commands make, change and take in a thing', async t => {
  const { root, library, game, read, write } = setup(t);
  write('config/supplydrop/config.json', { library });
  write('Game/Game.uproject', {});
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
    [fileURLToPath(new URL('../src/cli.js', import.meta.url)), 'library', ...args], { env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') } })).stdout);
  const project = ['--project', join(game, 'Game.uproject')];
  assert.deepEqual((await run()).things.map(({ id }) => id), all);
  // The page shows a command in this form.
  const bomb = await run('create', 'Frost bomb', '--group', 'Item', '--does', 'used: throw speed=12', '--does', 'it lands: freeze lasts=4 range=3', '--does', 'used: heal as warm', '--holds', 'salve=2', '--holds', 'sword');
  assert.deepEqual(bomb.holds, [{ thing: 'salve', count: 2 }, { thing: 'sword' }]);
  assert.deepEqual(bomb.does, { throw: { when: 'used', ability: 'throw', values: { speed: 12 } }, freeze: { when: 'it lands', ability: 'freeze', values: { lasts: 4, range: 3 } },
    warm: { when: 'used', ability: 'heal', values: { amount: 40 } } });
  await run('set', 'frost-bomb', 'does.warm.values.amount=20', 'does.freeze=null', 'holds=null', 'description=Cold to hold.');
  await run('accept', 'frost-bomb', ...project);
  assert.deepEqual(read('data/library/cards.json'), [{ of: 'frost-bomb', gives: 1 }]);
  await run('set', 'frost-bomb', 'does.warm.values.amount=40', ...project);
  await run('build', '--check', ...project);
  assert.deepEqual(read('library/things/frost-bomb.json'), { extends: 'frost-bomb', does: { warm: { values: { amount: 40 } } } });
  assert.deepEqual(await run('diff', ...project), { things: [{ id: 'frost-bomb', changes: [] }] });
  assert.equal((await run('ability', 'Turn to stone', '--means', 'They stand still.', '--field', 'Lasts = 4 s')).fields.lasts.unit, 's');
  assert.ok((await run('abilities')).abilities.some(({ id }) => id === 'turn-to-stone'));
  assert.ok((await run('missing', ...project)).missing.some(({ ability }) => ability === 'throw'));
  await assert.rejects(run('create', 'Jar', '--does', 'used: sing'), /No ability sing/);
  const scroll = await run('create', 'Scroll', '--pack', 'mine', '--path', 'scroll.png', '--picture');
  assert.deepEqual(scroll.look, { picture: { pack: 'mine', path: 'scroll.png' } });
  await assert.rejects(run('build'), /needs --project/);
  await assert.rejects(run('set', 'salve'), /Invalid arguments/);
});

test('agent.interactives: the agent in the app does the same, and the page hears of it', async t => {
  const { root, library, game, read, write } = setup(t);
  write('config/supplydrop/config.json', { library });
  write('Game/Game.uproject', {});
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(root, 'config');
  t.after(() => { if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before; });
  const db = openCatalog(join(root, 'catalog.sqlite'));
  t.after(() => db.close());
  addProject(db, join(game, 'Game.uproject'));
  const heard = [];
  const tools = Object.fromEntries(catalogTools(db, root, null, { current: [] }, {}).map(tool => [tool.name, tool]));
  const use = (name, input = {}) => tools[name].run(input, { notify: event => heard.push(event) });
  use('create_ability', { name: 'Turn to stone', means: 'They stand still.', fields: [{ name: 'Lasts', unit: 's', start: 4 }] });
  use('create_interactive', { name: 'Stare', does: [{ when: 'Used', ability: 'heal' }, { when: 'it hits', ability: 'turn-to-stone' }], model: '[Eye](asset:pack/%2FGame%2FEye.Eye)' });
  assert.deepEqual(readLibrary(library).things.find(({ id }) => id === 'stare').look.mesh, { pack: 'pack', path: '/Game/Eye.Eye' });
  use('accept_interactives', { ids: ['stare'], game: 'Game' });
  const { after } = use('change_interactive', { id: 'stare', game: 'Game', changes: { does: { heal: { values: { amount: 100 } } } } });
  assert.equal(after.does.heal.values.amount, 100);
  assert.deepEqual(read('data/library/cards.json'), [{ of: 'stare', gives: 5 }]);
  assert.deepEqual(use('list_interactives', { query: 'stone' }).things.map(({ id, usedIn }) => [id, usedIn]), [['stare', ['Game']]]);
  assert.ok(use('missing_abilities', { game: 'Game' }).missing.some(({ ability }) => ability === 'turn-to-stone'));
  assert.throws(() => use('change_interactive', { id: 'salve', game: 'Game', changes: {} }), /Accept it first/);
  assert.deepEqual(heard.map(({ type, thing }) => [type, thing]), [['interactives', undefined], ['interactives', 'stare'], ['interactives', undefined], ['interactives', 'stare']]);
});

test('a game\'s data assets take the library\'s values, and its own assets go first', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, all);
  write('Game/supplydrop.json', { packsFolder: '/Game/Packs', library: { translator: 'translate.mjs', assets: {
    'card-salve': { class: '/Script/Game.ItemLook', id: 'ItemId', write: { 'look.mesh': 'Mesh', 'look.scale': 'Scale', 'sounds.use': 'UseSound' } },
    npc: { class: '/Script/Game.NpcTuning', id: 'NpcId', read: { speed: 'PatrolSpeed' } } } } });
  const translator = join(game, 'translate.mjs');
  writeFileSync(translator, readFileSync(translator, 'utf8').replace('`card-${id}`', '`card-${id}.${id}`'));
  const project = join(game, 'Game.uproject');
  assert.deepEqual(planAssets(project).missing.map(({ path }) => path.split('/').at(-1)), ['SM_Pot_B_Complete.SM_Pot_B_Complete', 'someone-gulps-a-drink-from_2436159741.wav']);
  write('Game/Content/Packs/MedievalDungeon/Meshes/Props/SM_Pot_B_Complete.uasset', {});
  write('Game/library/things/salve.json', { extends: 'salve', look: { scale: 2 }, unreal: { UseSound: '/Game/Audio/S_Gulp' } });
  const { kinds: [item, npc], missing } = planAssets(project);
  assert.deepEqual(missing, []);
  assert.deepEqual(item.things, { 'card-salve.salve': { Mesh: '/Game/Packs/MedievalDungeon/Meshes/Props/SM_Pot_B_Complete', Scale: 2, UseSound: '/Game/Audio/S_Gulp' } });
  assert.deepEqual(npc.things, {});
});

test('the page says what each game makes of a thing, and when its picture is old', t => {
  const { library, game, read, write } = setup(t);
  acceptThings(library, game, ['salve']);
  write('Game/data/library/photos/card-salve.png', {});
  write('Game/library/unreal.json', { 'card-salve': { framed: { angle: [0, 0, 0], zoom: 1, shift: [0, 0] } } });
  const page = () => libraryPage(library, [{ name: 'Game', folder: game }]).games[0];
  const { can, choices, things: [salve] } = page();
  assert.deepEqual([can.heal, choices['holds.loot'], salve.photo.id, salve.behind], [['used'], ['loot.common'], 'card-salve', true]);
  write('Game/library/unreal.json', { 'card-salve': { framed: read('library/base/salve.json').look.photo } });
  assert.equal(page().things[0].behind, false);
  // A game that can't be read keeps showing what is shared, and says why.
  write('Game/library/things/salve.json', {});
  assert.match(page().error, /must say which library thing/);
});

test('saving a game\'s version keeps only what differs, builds, and puts a refused one back', t => {
  const { library, game, read } = setup(t);
  acceptThings(library, game, all);
  const guard = readGame(game).find(({ id }) => id === 'guard').thing;
  const looted = merge(guard, { holds: [{ thing: 'salve', count: 2 }, { item: 'coin' }, { loot: 'loot.common' }], does: { alive: { values: { health: 80 } }, fight: null } });
  saveGameThing(library, game, guard, looted);
  assert.deepEqual(read('library/things/guard.json'), { extends: 'guard', does: { alive: { values: { health: 80 } }, fight: null }, holds: looted.holds });
  assert.deepEqual(read('data/library/cards.json').find(({ holds }) => holds), { of: 'guard', holds: ['2 card-salve', '1 coin', 'a roll of loot.common'] });
  assert.throws(() => saveGameThing(library, game, guard, guard), /changed since you opened it/);
  assert.throws(() => saveGameThing(library, game, looted, merge(looted, { holds: [{ loot: 'loot.gone' }] })), /loot\.gone/);
  assert.throws(() => saveGameThing(library, game, looted, merge(looted, { does: { alive: { values: { haelth: 1 } } } })), /haelth/);
  assert.deepEqual(read('library/things/guard.json').holds, looted.holds);
  saveGameThing(library, game, looted, guard);
  assert.deepEqual(read('library/things/guard.json'), { extends: 'guard' });
});
