import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { planAssets } from '../src/library-assets.js';
import { acceptThings, buildLibrary, diffLibrary, libraryPage, merge, readGame, readLibrary, saveChanges, saveThing } from '../src/library.js';

const all = ['item.salve', 'npc.guard', 'trap.pendulum', 'trap.wall-dart', 'weapon.sword'];

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'supplydrop-library-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const library = join(root, 'library');
  const game = join(root, 'Game');
  cpSync(fileURLToPath(new URL('./fixtures/library', import.meta.url)), library, { recursive: true });
  const read = (...path) => JSON.parse(readFileSync(join(game, ...path), 'utf8'));
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(value));
  };
  write('Game/data/world.json', { items: { 'item.coin': { kind: 'currency' } }, breakables: { 'crate.nailed': { sturdy: true } } });
  write('Game/data/text/messages.json', { names: { 'item.coin': 'Coin' } });
  write('Game/data/loot.json', { loot: { 'loot.common': { 'item.salve': 10 } } });
  return { root, library, game, read, write };
}

test('objects merge, lists replace and null removes', () => {
  assert.deepEqual(merge({ a: { b: 1, c: 2 }, list: [1, 2], gone: 1 }, { a: { b: 3 }, list: [4], gone: null, added: { x: 1 } }),
    { a: { b: 3, c: 2 }, list: [4], added: { x: 1 } });
});

test('a game builds what it accepted with its own changes', t => {
  const { library, game, read, write } = setup(t);
  acceptThings(library, game, all);
  write('Game/library/item.salve.json', { extends: 'item.salve', name: "Monk's salve", rules: { heals: 25 } });
  write('Game/library/npc.guard.json', { extends: 'npc.guard', rules: { loot: 'loot.common' } });
  buildLibrary(game);
  assert.deepEqual(read('data/library/kinds/item.salve.json'), { items: { 'item.salve': { kind: 'consumable', heals: 25 } } });
  const sword = read('data/library/kinds/weapon.sword.json');
  assert.equal(sword.weapons['weapon.sword'].heavy, 'attack.sword-heavy');
  assert.equal(sword.attacks['attack.sword-heavy'].windup, 700);
  assert.equal(read('data/library/text.json').names['item.salve'], "Monk's salve");
  assert.ok(!existsSync(join(game, 'data/library/kinds/trap.pendulum.json')));
  const things = Object.fromEntries(read('data/library/catalog.json').things.map(thing => [thing.id, thing]));
  assert.deepEqual(things['npc.guard'], { id: 'npc.guard', kind: 'npc', name: 'Guard', body: { height: 1.82, radius: 0.34 },
    sight: { distance: 6.5, degrees: 120 }, loot: 'loot.common' });
  assert.equal(things['trap.wall-dart'].trap.speed, 14);
  assert.deepEqual(things['item.coin'], { id: 'item.coin', kind: 'item', name: 'Coin' });
  assert.deepEqual(things['crate.nailed'], { id: 'crate.nailed', kind: 'breakable', name: 'crate.nailed' });
});

test('building again gives the same bytes, and check finds what is out of date', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, all);
  const files = buildLibrary(game);
  const bytes = () => files.map(file => readFileSync(join(game, file), 'utf8'));
  const first = bytes();
  buildLibrary(game);
  assert.deepEqual(bytes(), first);
  buildLibrary(game, { check: true });
  write('Game/library/item.salve.json', { extends: 'item.salve', rules: { heals: 1 } });
  assert.throws(() => buildLibrary(game, { check: true }), /kinds\/item\.salve\.json/);
  assert.deepEqual(bytes(), first);
  rmSync(join(game, 'library/item.salve.json'));
  buildLibrary(game);
  assert.ok(!existsSync(join(game, 'data/library/kinds/item.salve.json')));
});

test('a library change reaches a game only once accepted, and keeps the game\'s changes', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, ['item.salve']);
  write('Game/library/item.salve.json', { extends: 'item.salve', name: 'Balm' });
  const salve = readLibrary(library).find(({ id }) => id === 'item.salve');
  write('library/item/salve/thing.json', { ...salve, rules: { kind: 'consumable', heals: 60 } });
  assert.deepEqual(diffLibrary(library, game), [{ id: 'item.salve', changes: [{ field: 'rules › heals', before: 40, after: 60 }] }]);
  assert.equal(readGame(game)[0].thing.rules.heals, 40);
  acceptThings(library, game, ['item.salve']);
  assert.deepEqual(diffLibrary(library, game), [{ id: 'item.salve', changes: [] }]);
  assert.deepEqual([readGame(game)[0].thing.rules.heals, readGame(game)[0].thing.name], [60, 'Balm']);
});

test('one library thing can become two in a game, also when its changes were written first', t => {
  const { library, game, read, write } = setup(t);
  write('Game/library/item.strong-salve.json', { extends: 'item.salve', name: 'Strong salve', rules: { heals: 80 } });
  write('Game/library/item.salve.json', { extends: 'item.salve' });
  acceptThings(library, game, ['item.salve']);
  buildLibrary(game);
  assert.equal(read('data/library/kinds/item.strong-salve.json').items['item.strong-salve'].heals, 80);
  assert.equal(diffLibrary(library, game).length, 1);
});

test('mistakes are refused by name', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, all);
  const refused = (path, value, message, action = () => buildLibrary(game)) => {
    const file = join(dirname(game), path);
    const before = existsSync(file) && readFileSync(file, 'utf8');
    write(path, value);
    assert.throws(action, message);
    if (before === false) rmSync(file);
    else writeFileSync(file, before);
  };
  refused('Game/library/npc.guard.json', { extends: 'npc.guard', rules: { loot: 'loot.gold' } }, /drops loot\.gold, which data\/loot\.json does not have/);
  refused('Game/library/item.salve.json', { extends: 'item.salve', wieght: 2 }, /unknown field wieght/);
  refused('Game/library/item.balm.json', { extends: 'item.balm' }, /has not accepted/);
  refused('Game/library/item.balm.json', { extends: 'weapon.sword' }, /which library item it extends/);
  refused('Game/library/trap.pendulum.json', { extends: 'trap.pendulum', trap: { arm: -1 } }, /trap arm must be a number above 0/);
  refused('Game/library/weapon.saber.json', { extends: 'weapon.sword' }, /attack\.sword-slash of weapon\.sword is in weapon\.saber too/);
  refused('Game/data/world.json', { items: { 'item.salve': { kind: 'consumable' } } }, /item\.salve is in data\/world\.json too/);
  refused('library/item/jar/thing.json', { id: 'item.salve', name: 'Jar', rules: {} }, /belongs in item\/salve/, () => readLibrary(library));
  assert.throws(() => acceptThings(library, game, ['item.nothing']), /No item\.nothing/);
  buildLibrary(game);
});

test('the command works on a project file', async t => {
  const { root, library, game, write } = setup(t);
  write('config/supplydrop/config.json', { library });
  write('Game/Game.uproject', {});
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
    [fileURLToPath(new URL('../src/cli.js', import.meta.url)), 'library', ...args], { env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') } })).stdout);
  const project = ['--project', join(game, 'Game.uproject')];
  assert.deepEqual((await run()).things.map(({ id }) => id), all);
  await run('accept', 'item.salve', ...project);
  await assert.rejects(run('build', '--check', ...project), /Out of date/);
  assert.ok((await run('build', ...project)).files.includes('data/library/catalog.json'));
  await run('build', '--check', ...project);
  assert.deepEqual(await run('diff', ...project), { things: [{ id: 'item.salve', changes: [] }] });
  assert.deepEqual((await run('list', ...project)).things, [{ id: 'item.salve', extends: 'item.salve', name: 'Salve', changes: {} }]);
  await assert.rejects(run('build'), /needs --project/);
});

test('a game\'s data assets take the library\'s values, and its own assets go first', t => {
  const { library, game, write } = setup(t);
  acceptThings(library, game, all);
  write('Game/supplydrop.json', { packsFolder: '/Game/Packs', library: {
    item: { class: '/Script/Game.ItemLook', id: 'ItemId', write: { 'look.mesh': 'Mesh', 'look.scale': 'Scale', 'sounds.use': 'UseSound' } },
    npc: { class: '/Script/Game.NpcTuning', id: 'NpcId', read: { speed: 'PatrolSpeed' } } } });
  const project = join(game, 'Game.uproject');
  assert.deepEqual(planAssets(project).missing.map(({ path }) => path.split('/').at(-1)), ['SM_Pot_B_Complete.SM_Pot_B_Complete', 'someone-gulps-a-drink-from_2436159741.wav']);
  write('Game/Content/Packs/MedievalDungeon/Meshes/Props/SM_Pot_B_Complete.uasset', {});
  write('Game/library/item.salve.json', { extends: 'item.salve', look: { scale: 2 }, unreal: { UseSound: '/Game/Audio/S_Gulp' } });
  const { kinds: [item, npc], missing } = planAssets(project);
  assert.deepEqual(missing, []);
  assert.deepEqual(item.things, { 'item.salve': { Mesh: '/Game/Packs/MedievalDungeon/Meshes/Props/SM_Pot_B_Complete', Scale: 2, UseSound: '/Game/Audio/S_Gulp' } });
  assert.deepEqual(npc.things, {});
});

test('the catalog shows what the game\'s assets last said', t => {
  const { library, game, read, write } = setup(t);
  acceptThings(library, game, ['npc.guard', 'item.salve']);
  write('Game/library/unreal.json', { 'npc.guard': { speed: 1.4 }, 'item.salve': { size: [0.3, 0.3, 0.28], framed: { angle: [0, 0, 0], zoom: 1, shift: [0, 0] } } });
  write('Game/data/library/photos/item.salve.png', {});
  buildLibrary(game);
  const things = Object.fromEntries(read('data/library/catalog.json').things.map(thing => [thing.id, thing]));
  assert.equal(things['npc.guard'].speed, 1.4);
  assert.deepEqual([things['item.salve'].size, things['item.salve'].photo], [[0.3, 0.3, 0.28], 'photos/item.salve.png']);
  assert.equal(things['item.salve'].framed, undefined);
  const behind = () => libraryPage(library, [{ name: 'Game', folder: game }]).games[0].things.find(({ id }) => id === 'item.salve').behind;
  assert.equal(behind(), true);
  write('Game/library/unreal.json', { 'item.salve': { framed: read('library/base/item.salve.json').look.photo } });
  assert.equal(behind(), undefined);
});

test('the page saves a game\'s changes and shared things, and puts a refused one back', t => {
  const { library, game, read } = setup(t);
  acceptThings(library, game, all);
  const games = [{ name: 'Game', folder: game }];
  // What the page sends back is what it read.
  const guard = libraryPage(library, games).games[0].things.find(({ id }) => id === 'npc.guard').changes;
  saveChanges(game, 'npc.guard', guard, { ...guard, rules: { loot: 'loot.common', health: 80 } });
  assert.equal(read('data/library/kinds/npc.guard.json').npcs['npc.guard'].health, 80);
  assert.throws(() => saveChanges(game, 'npc.guard', guard, guard), /changed since you opened it/);
  const saved = read('library/npc.guard.json');
  assert.throws(() => saveChanges(game, 'npc.guard', saved, { ...guard, rules: { loot: 'loot.gone' } }), /loot.gone/);
  assert.deepEqual(read('library/npc.guard.json'), saved);

  const salve = readLibrary(library).find(({ id }) => id === 'item.salve');
  const photo = { angle: [-20, 40, 0], zoom: 1.5, shift: [0.1, 0] };
  saveThing(library, salve, { ...salve, look: { ...salve.look, photo } });
  assert.throws(() => saveThing(library, { ...salve, look: { ...salve.look, photo } }, { ...salve, look: { ...salve.look, photo: { ...photo, zoom: 9 } } }), /zoom/);
  const page = libraryPage(library, games);
  assert.deepEqual(page.games[0].tables, ['loot.common']);
  assert.deepEqual(page.games[0].things.find(({ id }) => id === 'item.salve').news.map(({ field }) => field), ['look › photo › angle', 'look › photo › zoom', 'look › photo › shift']);
});
