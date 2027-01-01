import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fitting, links } from '../src/catalog.js';
import { briefStore } from '../src/briefs.js';
import { anyShape, creatureBuilds, wanted } from '../src/drafts.js';
import { addProject, planFetch, setProjectSettings } from '../src/fetch.js';
import { meshJobs } from '../src/mesh-generate.js';
import { brief } from '../src/openai-images.js';
import { fakeAgy, fakeCodex, fixture, lid, mesh, run, seeingCodex, startJobs } from './mesh-fixture.js';
import sharp from 'sharp';

test('generate.steps: stop after the pictures and the mesh, keep every take, and redo only what follows a change', async t => {
  const { db, meshes, pack, packs } = fixture(t);
  const draft = async input => { const made = await meshes.draft(input); await meshes.wait(); return made.id && meshes.drafts().drafts.find(({ id }) => id === made.id); };
  let asset = await draft({ action: 'new', kind: 'prop', prompt: 'an old chest', size: 0.6, style: 'Bright cartoon', imageModel: 'flux2', takes: 3 });
  assert.deepEqual(Object.values(asset.takes).map(takes => takes.length), [3, 0, 0, 0]);
  assert.equal(readFileSync(meshes.draftFile(asset.id, asset.pick.image, 'picture')).subarray(1, 4).toString(), 'PNG');

  const { id } = asset;
  asset = await draft({ action: 'run', id });
  assert.deepEqual(Object.values(asset.takes).map(takes => takes.length), [3, 1, 1, 0]);
  asset = await draft({ action: 'run', id });
  const [first, second] = asset.takes.image;
  const finished = asset.pick;
  assert.ok(finished.finish);

  // Another picture leaves everything after it open; going back brings it all back without running anything.
  asset = await draft({ action: 'pick', id, step: 'image', take: second.id });
  assert.deepEqual(asset.pick, { image: second.id, cutout: null, mesh: null, finish: null });
  asset = await draft({ action: 'pick', id, step: 'image', take: first.id });
  assert.deepEqual(asset.pick, finished);

  // Other triangles only redo the last step, and the same ones again make nothing new.
  await draft({ action: 'set', id, triangles: 20000 });
  for (let i = 0; i < 2; i++) asset = await draft({ action: 'run', id, step: 'finish' });
  assert.deepEqual(Object.values(asset.takes).map(takes => takes.length), [3, 1, 1, 2]);
  await assert.rejects(meshes.draft({ action: 'save', id }), /Choose a pack/);
  asset = await draft({ action: 'save', id, pack: pack.pack });
  assert.equal(asset.error, undefined);
  const saved = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${asset.saved[0].path}.json`), 'utf8'));
  assert.equal(saved.delivery.requestedTriangles, 20000);
  assert.deepEqual([saved.style, saved.imageModel, saved.size], ['Bright cartoon', 'FLUX.2 klein', 0.6]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM assets').get().n, 1);

  // The last style carries over. An automatic asset waits to be saved, unless a pack was given.
  const waiting = await draft({ action: 'new', kind: 'prop', prompt: 'a bench', size: 0.5, imageModel: 'flux2', auto: true });
  assert.ok(waiting.pick.finish);
  assert.equal(waiting.saved.length, 0);
  await draft({ action: 'delete', id: waiting.id });
  const next = await draft({ action: 'new', kind: 'prop', prompt: 'a stool', pack: pack.pack, size: 0.5, imageModel: 'flux2', auto: true });
  assert.equal(next.style, 'Bright cartoon');
  assert.equal(next.saved.length, 1);
  await draft({ action: 'delete', id });
  assert.deepEqual(meshes.drafts().drafts.map(({ id }) => id), [next.id]);
});

test('generate.opens: a chest opens where its lid was found or said to begin, and a new skin opens at the same place', async t => {
  const { db, directory, meshes, pack } = fixture(t);
  const draft = async body => { const made = await meshes.draft(body); await meshes.wait(); return meshes.drafts().drafts.find(({ id }) => id === made.id); };
  const { id } = await draft({ action: 'new', kind: 'prop', prompt: 'a chest', size: 0.8, imageModel: 'flux2', auto: true });
  const finish = async opens => {
    await meshes.draft({ action: 'set', id, opens });
    const { takes, pick } = await draft({ action: 'run', id, step: 'finish' });
    return [takes.mesh.length, takes.finish.length, takes.finish.find(take => take.id === pick.finish)];
  };
  const [, , found] = await finish({});
  assert.deepEqual([found.pivot, found.clips, found.lid.seam, found.lid.front], ['stands', ['Open'], 0.62, 'x']);
  const [meshCount, takeCount, said] = await finish({ seam: 0.5 });
  assert.deepEqual([meshCount, takeCount, said.lid.seam], [1, 3, 0.5]);
  assert.equal((await finish(null))[2].lid, undefined);
  assert.equal((await finish({}))[2].id, found.id);

  const { saved } = await draft({ action: 'save', id, pack: pack.title });
  writeFileSync(join(directory, 'Breakwater.uproject'), '{}');
  addProject(db, directory);
  const imported = () => planFetch(db, [saved[0]], join(directory, 'Breakwater.uproject')).generated[0];
  assert.deepEqual([Boolean(imported().opens), imported().chest], [true, undefined]);
  setProjectSettings(db, { project: 'Breakwater', chest: '/Game/World/BP_Chest' });
  assert.equal(imported().chest, '/Game/World/BP_Chest', "it becomes the game's own chest");

  const skin = await draft({ action: 'new', skinOf: saved[0], prompt: 'polished gold', auto: true });
  assert.deepEqual(skin.settings.opens, { seam: 0.62, front: 'x' });

  await assert.rejects(meshes.draft({ action: 'set', id, opens: { seam: 1 } }), /begins at 0.2 to 0.95/);
  await assert.rejects(meshes.draft({ action: 'set', id, opens: {}, pivot: 'hangs' }), /that stands/);
  await assert.rejects(meshes.draft({ action: 'new', kind: 'character', prompt: 'a knight', imageModel: 'flux2', opens: {} }), /that stands/);
});

test('generate.metal-glass: turning metal into glass only remakes the game mesh of a prop, and turning it off brings the first one back', async t => {
  const { meshes } = fixture(t);
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'a potion', size: 0.15, imageModel: 'flux2', auto: true });
  await meshes.wait();
  const finish = async glassy => {
    await meshes.draft({ action: 'set', id, glassy });
    await meshes.draft({ action: 'run', id, step: 'finish' });
    await meshes.wait();
    const { takes, pick } = meshes.drafts().drafts.find(draft => draft.id === id);
    return [takes.mesh.length, takes.finish.map(take => take.glassy), takes.finish.findIndex(take => take.id === pick.finish)];
  };
  assert.deepEqual(await finish(true), [1, [undefined, true], 1]);
  assert.deepEqual(await finish(false), [1, [undefined, true], 0]);
  await assert.rejects(meshes.draft({ action: 'new', kind: 'character', prompt: 'a knight', imageModel: 'flux2', glassy: true }), /Only props can be glass/);
});

test('generate.pictures: each picture can be seen while the next is drawn, and stays when the rest is stopped', async t => {
  const { meshes } = fixture(t);
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'wait after one', size: 1, imageModel: 'flux2', takes: 3 });
  const asset = () => meshes.drafts().drafts[0];
  while (meshes.list().jobs[0].progress !== 'Waiting') await new Promise(done => setTimeout(done, 10));
  const [first] = asset().takes.image;
  assert.equal(asset().pick.image, first.id);
  assert.ok(existsSync(meshes.draftFile(id, first.id, 'picture')));
  meshes.stop(meshes.list().jobs[0].id);
  await meshes.wait();
  assert.deepEqual(asset().takes.image, [first]);
});

test('generate.retry: goes on where it failed as it was asked, and builds a rejected mesh again', async t => {
  const { directory, meshes, pack } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'fail', size: 1, imageModel: 'flux2', takes: 1, auto: true, pack: pack.pack });
  await meshes.wait();
  assert.equal(asset().error.step, 'image');
  await meshes.draft({ action: 'set', id, prompt: 'a chest' });
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  assert.deepEqual([asset().error, asset().saved.length], [undefined, 1]);
  await assert.rejects(meshes.draft({ action: 'retry', id }), /Nothing went wrong/);

  await meshes.draft({ action: 'review', id, take: asset().pick.finish, ok: false, reason: 'a hole' });
  await meshes.draft({ action: 'set', id, check: true });
  seeingCodex(t, directory, [mesh(true)]);
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  assert.deepEqual([asset().takes.image.length, asset().takes.mesh.length, asset().takes.finish.at(-1).review.ok], [1, 2, true]);
});

test('generate.set: a language model plans it for the game, and nothing is made yet', async t => {
  const { directory, db, packs, meshes } = fixture(t);
  writeFileSync(join(directory, 'Breakwater.uproject'), '{}');
  addProject(db, directory);
  briefStore(db, packs.briefRoot).saveProject({ project: 'Breakwater', general: 'Coastal fortress', cues: {}, style: 'Hand-painted' });
  const answer = { style: 'Worn', assets: [{ prompt: 'Hydra: a swamp hydra', size: 6, use: 'stands', glows: false, underside: '', build: 'hydra' }] };
  seeingCodex(t, directory, [answer, answer]);
  const asked = { kind: 'creature', brief: 'one hydra', count: 1 };
  await assert.rejects(meshes.plan({ ...asked, brief: ' ' }), /Describe the set/);
  await assert.rejects(meshes.plan({ ...asked, count: 40 }), /1 to 32/);
  const assets = [{ prompt: 'Hydra: a swamp hydra', size: 6, build: 'hydra', heads: 3 }];
  assert.deepEqual(await meshes.plan(asked), { style: 'Worn', assets });
  assert.deepEqual(await meshes.plan({ ...asked, project: 'Breakwater' }), { style: undefined, assets }, 'the project has a style of its own');
  seeingCodex(t, directory, [{ style: 'Worn', assets: [{ prompt: 'Hydra: a swamp hydra', size: 6, use: 'stands', glows: false, underside: '' }] }]);
  assert.deepEqual((await meshes.plan({ ...asked, written: true })).assets, [{ prompt: 'Hydra: a swamp hydra', size: 6 }], 'a language model needs no body to rig');
  assert.deepEqual(meshes.drafts().drafts, []);
});

test('generate.notify: once nothing is left to do, one note says how it all went', async t => {
  const { db, previews, packs, pack } = fixture(t);
  const told = [];
  const meshes = meshJobs(db, previews, packs, {}, undefined, note => told.push(note));
  t.after(() => meshes.shutdown());
  const make = (prompt, more) => meshes.draft({ action: 'new', kind: 'prop', prompt, size: 1, imageModel: 'flux2', takes: 1, ...more });
  await Promise.all([make('Key: iron', { auto: true, pack: pack.pack }), make('fail'), make('Stool: oak')]);
  await meshes.wait();
  await make('Lamp: brass');
  await meshes.wait();
  assert.deepEqual(told, [{ title: '3 generation jobs are done', body: '1 saved to a pack, 1 ready to look at, 1 failed.' }, { title: 'Lamp', body: 'Ready to look at.' }]);
});

test('generate.hybrid: parts of other animals are drawn, rigged and kept with a creature', async t => {
  const { meshes, pack, packs } = fixture(t);
  const hybrid = { action: 'new', kind: 'creature', prompt: 'a manticore', size: 3, imageModel: 'flux2', build: 'lion', parts: ['scorpion-tail', 'goat-horns'] };
  await assert.rejects(meshes.draft({ ...hybrid, parts: ['tentacles'] }), /Choose its parts/);
  await assert.rejects(meshes.draft({ ...hybrid, parts: ['bat-wings', 'feathered-wings'] }), /one kind of wings/);
  await assert.rejects(meshes.draft({ ...hybrid, build: 'spider' }), /Only these can have the tail of a scorpion: wolf/);
  await assert.rejects(meshes.draft({ ...hybrid, build: 'minotaur' }), /Only these can have the tail of a scorpion/);
  assert.match(brief.creature('a demon', '', 'satyr', 1, ['bat-wings']), /two animal legs.*On its back it has its two bat wings.*with two wings, two arms, two legs/);
  const { id } = await meshes.draft({ ...hybrid, auto: true, pack: pack.pack });
  await meshes.wait();
  const asset = () => meshes.drafts().drafts.find(draft => draft.id === id);
  assert.equal(asset().error, undefined);
  assert.deepEqual(asset().takes.finish[0].parts, hybrid.parts);
  // The game mesh loses the tail it was born with, so the check of its picture must not refuse that one.
  assert.match(wanted(asset()), /leave it out when counting tails/);
  const saved = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${asset().saved[0].path}.json`), 'utf8'));
  assert.deepEqual(saved.delivery.parts, hybrid.parts);

  // The picture shows them, so they stay. The body can still become a similar one.
  await assert.rejects(meshes.draft({ action: 'set', id, parts: [] }), /drawn with other parts/);
  await meshes.draft({ action: 'set', id, build: 'horse', parts: hybrid.parts.toReversed() });
});

test('generate.creature, generate.weight: a creature is drawn over its own pose, rigged by its build, and saved with its clips', async t => {
  const { db, directory, meshes, pack, packs } = fixture(t);
  const creature = { kind: 'creature', prompt: 'a gaunt wolf', size: 1.6, imageModel: 'flux2' };
  await assert.rejects(meshes.draft({ action: 'new', ...creature, build: 'kraken' }), /built like/);
  await assert.rejects(meshes.draft({ action: 'new', ...creature, kind: 'prop', build: 'bear' }), /Only creatures/);
  const { id } = await meshes.draft({ action: 'new', ...creature, build: 'lion', auto: true });
  await meshes.wait();
  const asset = () => meshes.drafts().drafts.find(draft => draft.id === id);
  assert.equal(asset().error, undefined);
  assert.deepEqual([asset().takes.finish[0].build, asset().takes.finish[0].clips], ['lion', ['Idle', 'Walk']]);

  // Another build only redoes the game mesh, unless it has a body the picture wasn't drawn for.
  await assert.rejects(meshes.draft({ action: 'set', id, build: 'snake' }), /Make a new creature/);
  await meshes.draft({ action: 'set', id, build: 'horse' });
  await meshes.draft({ action: 'run', id, step: 'finish' });
  await meshes.wait();
  assert.deepEqual(Object.values(asset().takes).map(takes => takes.length), [asset().takes.image.length, 1, 1, 2]);
  await meshes.draft({ action: 'save', id, pack: pack.pack });
  await meshes.wait();
  const [{ path }] = asset().saved;
  const saved = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${path}.json`), 'utf8'));
  assert.deepEqual([saved.kind, saved.delivery.build, Object.keys(saved.clips)], ['creature', 'horse', ['Idle', 'Walk']]);
  assert.match(saved.credit, /CC BY 4\.0/);
  assert.equal(db.prepare('SELECT kind FROM assets').get().kind, 'skeletal-mesh');

  // More heads are copied from the one in the picture, so they only redo the game mesh.
  await meshes.draft({ action: 'set', id, heads: 3 });
  await meshes.draft({ action: 'run', id, step: 'finish' });
  await meshes.wait();
  assert.deepEqual([asset().takes.mesh.length, asset().takes.finish.length, asset().takes.finish[2].heads], [1, 3, 3]);
  await assert.rejects(meshes.draft({ action: 'set', id, heads: 4 }), /how many heads/);
  await assert.rejects(meshes.draft({ action: 'new', ...creature, build: 'spider', heads: 2 }), /how many heads/);

  // How heavy one of any shape moves only redoes the game mesh too. An animal of the list has no weight to choose.
  const { id: beast } = await meshes.draft({ action: 'new', ...creature, prompt: 'a six-legged beast', build: 'walker', auto: true });
  await meshes.wait();
  await meshes.draft({ action: 'set', id: beast, weight: 'heavy' });
  await meshes.draft({ action: 'run', id: beast, step: 'finish' });
  await meshes.wait();
  const { takes } = meshes.drafts().drafts.find(draft => draft.id === beast);
  assert.deepEqual([takes.mesh.length, takes.finish.map(({ weight }) => weight)], [1, [undefined, 'heavy']]);
  assert.match(takes.finish[1].warnings.at(-1), /all of it bends/);
  await assert.rejects(meshes.draft({ action: 'set', id: beast, weight: 'huge' }), /how heavy/);
  await assert.rejects(meshes.draft({ action: 'new', ...creature, build: 'horse', weight: 'heavy' }), /how heavy/);

  // A snake's skeleton and movements are our own, so nobody needs credit.
  const { id: snake } = await meshes.draft({ action: 'new', ...creature, prompt: 'a viper', build: 'snake', auto: true, pack: pack.pack });
  await meshes.wait();
  const [viper] = meshes.drafts().drafts.find(draft => draft.id === snake).saved;
  assert.equal(JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${viper.path}.json`), 'utf8')).credit, undefined);

  // Unreal gets its skeleton and clips from its own FBX, so the project needs no character skeleton.
  mkdirSync(join(directory, 'Game', 'Content'), { recursive: true });
  const project = join(directory, 'Game', 'Game.uproject');
  writeFileSync(project, JSON.stringify({ EngineAssociation: '5.9' }));
  const plan = planFetch(db, [{ pack: pack.pack, path }], project);
  assert.deepEqual([plan.blockers, plan.generated[0].clips, plan.generated[0].skeleton], [[], ['Idle', 'Walk'], undefined]);
});

test('generate.models: nothing goes to OpenAI until someone chose it', async t => {
  const { directory, meshes } = fixture(t);
  await fakeCodex(t, directory);
  const stool = { action: 'new', kind: 'prop', prompt: 'a stool', size: 0.5 };
  const model = async input => {
    const { id } = await meshes.draft({ ...stool, ...input });
    await meshes.wait();
    return meshes.drafts().drafts.find(draft => draft.id === id).settings.imageModel;
  };
  await assert.rejects(model(), /Choose an image model/);
  assert.equal(await model({ imageModel: 'openai', takes: 1 }), 'openai');
  assert.equal(await model(), 'openai');
});

test('generate.creature: every animal has a body to be drawn over', () => {
  for (const [build, body] of Object.entries(creatureBuilds)) {
    // A creature of any shape is drawn from its description alone.
    if (!anyShape(build)) assert.ok(existsSync(new URL(`../mesh/creature/pose-${body}.png`, import.meta.url)), body);
    assert.doesNotMatch(brief.creature('a beast', 'plain', body), /undefined/, body);
  }
});

test('generate.creature: a bull has the horns of its description, or none', () => {
  const drawn = (subject, parts) => brief.creature(subject, 'plain', 'bull', 1, parts);
  assert.match(drawn('a bison with small curved horns'), /into a bison with small curved horns\..*exactly two horns/);
  assert.match(drawn('a bison', ['bat-wings']), /one single pair of horns.*bat wings.*exactly two horns/);
  assert.match(drawn('a hornless black bull'), /into a black bull\./);
  for (const parts of [[], ['bat-wings']]) assert.doesNotMatch(drawn('a black bull without horns', parts), /horn/);
  assert.match(drawn('a hornless bull', ['goat-horns']), /two goat horns/);
});

test('generate.size, generate.pivot: a prop without a size is estimated once, and one made with a height keeps the size it has', async t => {
  const { db, directory, meshes, packs, previews } = fixture(t);
  const env = process.env.SUPPLYDROP_CODEX;
  t.after(() => { process.env.SUPPLYDROP_CODEX = env; });
  const prop = { kind: 'prop', prompt: 'a key', imageModel: 'flux2' };
  const { id } = await meshes.draft({ action: 'new', ...prop, auto: true });
  await meshes.wait();
  const asset = () => meshes.drafts().drafts.find(draft => draft.id === id);
  assert.match(asset().error.message, /Couldn't estimate the size/);

  process.env.SUPPLYDROP_CODEX = join(directory, 'codex-size');
  writeFileSync(process.env.SUPPLYDROP_CODEX, `#!/usr/bin/env node
if (process.argv[2] === 'login') console.log('Logged in using ChatGPT');
else require('node:fs').writeFileSync('answer.json', JSON.stringify({ object: 'door key', longest: 'shaft', meters: 0.1, use: 'hangs' }));`, { mode: 0o755 });
  await meshes.draft({ action: 'run', id });
  await meshes.wait();
  assert.deepEqual([asset().size, asset().takes.finish[0].size, asset().settings.pivot, asset().takes.finish[0].pivot, asset().error], [0.1, 0.1, 'hangs', 'hangs', undefined]);
  await meshes.draft({ action: 'set', id, size: 0.2 });
  assert.equal(asset().size, 0.2);

  const stored = join(packs.draftRoot, id, 'draft.json');
  const { size, ...old } = JSON.parse(readFileSync(stored, 'utf8'));
  writeFileSync(stored, JSON.stringify({ ...old, height: 0.1 }));
  const [upgraded] = startJobs(t, db, previews, packs).drafts().drafts;
  assert.deepEqual([upgraded.size, upgraded.takes.finish[0].size, upgraded.height], [1, 1, undefined]);
});

test('generate.skins: a new look goes through the same steps, also after its mesh is gone, and joins the other looks', async t => {
  const { db, meshes, pack, previews } = fixture(t);
  const draft = async input => { const { id } = await meshes.draft(input); await meshes.wait(); return meshes.drafts().drafts.find(draft => draft.id === id); };
  const { results: [key] } = await run(meshes, { kind: 'prop', prompt: 'Iron key: a single key', size: 1, pack: pack.title, triangles: 20000 });
  const skin = { action: 'new', skinOf: { pack: pack.title, path: key.path }, prompt: 'polished gold' };
  let gold = await draft(skin);
  assert.deepEqual([gold.error, gold.settings.imageModel, gold.settings.triangles, gold.size], [undefined, 'flux2', 20000, 1]);
  assert.ok(gold.pick.image && !gold.pick.cutout, 'it waits for a look at the picture');
  await assert.rejects(meshes.draft({ action: 'set', id: gold.id, imageModel: 'openai' }), /flux2/);
  await run(meshes, { pack: pack.title, path: key.path, action: 'purge' });
  gold = await draft({ action: 'run', id: gold.id, auto: true, pack: pack.title });
  assert.equal(gold.saved[0].path, 'iron-key-polished-gold_1.glb');
  await assert.rejects(meshes.draft(skin), /were removed/);

  // A skin of a skin belongs to the same original.
  const bloody = await draft({ ...skin, skinOf: gold.saved[0], prompt: 'bloody', auto: true, pack: pack.title });
  for (const { path } of [key, gold.saved[0], bloody.saved[0]]) {
    assert.deepEqual(links(db, pack.pack, path, previews).skins.map(look => look.path), [key.path, gold.saved[0].path, 'iron-key-bloody_1.glb']);
  }
});

test('generate.change: one thing about the picked picture is changed, as another take', async t => {
  const { directory, meshes } = fixture(t);
  await fakeCodex(t, directory);
  const { id } = await meshes.draft({ ...lid, check: false });
  await meshes.wait();
  for (const [imageModel, change] of [['flux2', 'a flatter lid'], ['openai', 'gold bands ']]) {
    await meshes.draft({ action: 'set', id, imageModel });
    await meshes.draft({ action: 'change', id, change });
    await meshes.wait();
  }
  const [{ error, takes, pick }] = meshes.drafts().drafts;
  assert.equal(error, undefined);
  assert.deepEqual(takes.image.map(({ prompt, changes }) => [prompt, changes]), [['Chest Lid', undefined], ['Chest Lid', ['a flatter lid']], ['Chest Lid', ['a flatter lid', 'gold bands']]]);
  assert.equal(pick.image, takes.image[2].id);
  await assert.rejects(meshes.draft({ action: 'change', id, change: ' ' }), /Say what to change/);
});

test('generate.fix: another mesh of a right picture is judged by what was wrong, and a wrong picture is changed first', async t => {
  const { directory, meshes, pack } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ ...lid, check: false, auto: true, pack: pack.pack });
  await assert.rejects(meshes.draft({ action: 'fix', id, change: 'a torn handle' }), /Wait until/);
  await meshes.wait();
  await meshes.draft({ action: 'set', id, check: true });
  const [first] = asset().takes.finish;

  // The first new mesh still has it, and the second doesn't. That one is made with a back, which is checked first.
  const back = mesh(true);
  seeingCodex(t, directory, [mesh(false), back, mesh(true)]);
  await meshes.draft({ action: 'fix', id, change: ' a torn handle ' });
  await meshes.wait();
  let { error, takes, pick, saved } = asset();
  assert.equal(error, undefined);
  assert.deepEqual([takes.image.length, takes.mesh.length], [1, 3]);
  assert.deepEqual(takes.finish.map(({ review }) => [review.ok, review.reason]), [[false, 'a torn handle'], [false, 'a hole'], [true, 'fine']]);
  assert.match(wanted(asset()), /has to be right now: a torn handle$/);
  assert.equal(pick.finish, takes.finish[2].id);
  assert.deepEqual(saved.map(({ take }) => take), [first.id], 'the new one waits to be saved');

  seeingCodex(t, directory, [back, mesh(true)]);
  await meshes.draft({ action: 'change', id, change: 'a flatter lid', auto: true });
  await meshes.wait();
  ({ error, takes, pick } = asset());
  assert.equal(error, undefined);
  assert.deepEqual([takes.image.length, takes.image[1].changes, pick.image], [2, ['a flatter lid'], takes.image[1].id]);
  assert.equal(pick.finish, takes.finish[3].id);
  assert.ok(meshes.list().jobs[0].steps.every(({ endedAt }) => endedAt), 'nothing it planned is left over');

  // Without a new game mesh, the one there was is shown again, and trying again starts over.
  await meshes.draft({ action: 'set', id, check: false, underside: 'fail' });
  for (const [input, step] of [[{ action: 'change', auto: true }, 'image'], [{ action: 'fix' }, 'mesh']]) {
    await meshes.draft({ ...input, id, change: 'silver bands' });
    await meshes.wait();
    assert.deepEqual([asset().pick, asset().error.step], [pick, step]);
  }
  await meshes.draft({ action: 'set', id, underside: '' });
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  assert.equal(asset().error, undefined);
  assert.equal(asset().pick.finish, asset().takes.finish[4].id);
});

test('generate.touch: marked spots are removed or smoothed as another mesh, which waits to be looked at', async t => {
  const { meshes, pack } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ ...lid, check: false, auto: true, pack: pack.pack });
  await meshes.wait();
  const { pick: finished } = asset();
  const marks = [[0.1, 0.2, 0.3, 0.05]];
  for (const wrong of [{ mode: 'paint', marks }, { mode: 'remove', marks: [] }, { mode: 'remove', marks: [[0, 0, 0, 0]] }]) {
    await assert.rejects(meshes.draft({ action: 'touch', id, ...wrong }), /Choose what|Mark 1 to 100/);
  }

  await meshes.draft({ action: 'touch', id, mode: 'remove', marks });
  await meshes.wait();
  await meshes.draft({ action: 'touch', id, mode: 'smooth', marks });
  await meshes.wait();
  let { error, takes, pick } = asset();
  assert.equal(error, undefined);
  assert.deepEqual(takes.mesh.map(({ touched }) => touched), [undefined, ['remove'], ['remove', 'smooth']]);
  assert.deepEqual([pick.mesh, pick.finish, takes.finish.length], [takes.mesh[2].id, null, 1]);
  assert.ok(existsSync(meshes.draftFile(id, pick.mesh, 'scene')));
  assert.ok(meshes.list().jobs[0].steps.every(({ endedAt }) => endedAt), 'nothing it planned is left over');

  // One that fails leaves what there was, and trying again does the same.
  await meshes.draft({ action: 'pick', id, step: 'mesh', take: finished.mesh });
  assert.deepEqual(asset().pick, finished);
  for (const action of ['touch', 'retry']) {
    await meshes.draft({ action, id, ...(action === 'touch' && { mode: 'remove', marks: [[0, 0, 0, 9]] }) });
    await meshes.wait();
    ({ error, takes, pick } = asset());
    assert.match(error.message, /most of the mesh/);
    assert.deepEqual([pick, takes.mesh.length], [finished, 3]);
  }
});

test('generate.paint: a mesh gets new colors as another take, with the head it has', async t => {
  const { meshes } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ action: 'new', kind: 'creature', build: 'naga', prompt: 'a naga', size: 4, check: false, imageModel: 'flux2', takes: 1, auto: true });
  await assert.rejects(meshes.draft({ action: 'paint', id }), /Wait until/);
  await meshes.wait();
  const { pick: finished } = asset();
  await meshes.draft({ action: 'head', id, head: 5 });
  await meshes.wait();
  const headed = asset().pick.mesh;
  for (let i = 0; i < 2; i++) {
    await meshes.draft({ action: 'paint', id });
    await meshes.wait();
  }
  const { error, takes, pick } = asset();
  assert.equal(error, undefined);
  const [, , first, second] = takes.mesh;
  assert.deepEqual([first, second].map(({ painted, before, head, headOf }) => [painted, before, head, headOf]), [[1, headed, 5, undefined], [2, first.id, 5, undefined]]);
  assert.deepEqual([pick.mesh, pick.finish], [second.id, null]);
  assert.ok(existsSync(meshes.draftHeadFile(id, second.id, '7')), 'its other heads can still go on');

  // The one before is still there, and another mesh from the picture is not taken for one with new colors.
  assert.deepEqual((await meshes.draft({ action: 'pick', id, step: 'mesh', take: finished.mesh })).pick, finished);
  await meshes.draft({ action: 'run', id, step: 'mesh' });
  await meshes.wait();
  assert.equal(asset().takes.mesh.at(-1).painted, undefined);
});

test('generate.refinish: the same mesh and settings make another game mesh, which then counts', async t => {
  const { meshes } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ action: 'new', kind: 'creature', build: 'wolf', prompt: 'a wolf', size: 2, check: false, imageModel: 'flux2', takes: 1 });
  await meshes.wait();
  await assert.rejects(meshes.draft({ action: 'refinish', id }), /no game mesh/);
  await meshes.draft({ action: 'run', id, auto: true });
  await meshes.wait();
  const { mesh, finish: first } = asset().pick;
  await meshes.draft({ action: 'refinish', id });
  await meshes.wait();
  const { takes, pick, error } = asset();
  assert.equal(error, undefined);
  assert.deepEqual([takes.finish.length, pick.mesh, pick.finish], [2, mesh, takes.finish[1].id]);
  assert.notEqual(pick.finish, first);

  await meshes.draft({ action: 'pick', id, step: 'finish', take: first });
  await meshes.draft({ action: 'run', id, step: 'finish' });
  await meshes.wait();
  assert.deepEqual([asset().takes.finish.length, asset().pick.finish], [2, pick.finish]);
});

test('generate.spot: a marked spot changes in the picture and in the mesh, and the mesh before stays', async t => {
  const { meshes, pack } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ ...lid, check: false, auto: true, pack: pack.pack });
  await meshes.wait();
  const { pick: finished } = asset();
  const marks = [[0.1, 0.2, 0.3, 0.05]];
  await assert.rejects(meshes.draft({ action: 'change', id, change: 'a brass lock', marks: [] }), /Mark 1 to 100/);

  await meshes.draft({ action: 'change', id, change: 'a brass lock', marks, auto: true });
  assert.deepEqual(meshes.list().jobs[0].steps.map(({ id }) => id).filter(id => !id.startsWith('load')), ['place', 'image 1', 'cutout', 'mesh', 'finish']);
  await meshes.wait();
  let { error, takes, pick } = asset();
  assert.equal(error, undefined);
  assert.deepEqual([takes.image.at(-1).changes, takes.image.at(-1).place], [['a brass lock'], { mesh: finished.mesh, marks }]);
  assert.deepEqual([takes.mesh.length, takes.mesh[1].before, takes.mesh[1].from], [2, finished.mesh, pick.cutout]);
  assert.deepEqual([pick.mesh, pick.finish], [takes.mesh[1].id, takes.finish[1].id]);
  assert.ok(meshes.list().jobs[0].steps.every(({ endedAt }) => endedAt), 'nothing it planned is left over');

  // Another mesh from that picture holds on to the same one, and a change of the whole picture lets go of it.
  await meshes.draft({ action: 'run', id, step: 'mesh' });
  await meshes.wait();
  assert.equal(asset().takes.mesh[2].before, finished.mesh);
  await meshes.draft({ action: 'change', id, change: 'all in silver', auto: true });
  await meshes.wait();
  assert.equal(asset().takes.mesh[3].before, undefined);

  // A spot the picture doesn't show leaves what there was, and trying again does the same.
  ({ pick } = asset());
  for (const input of [{ action: 'change', change: 'a hinge', marks: [[0, 0, 0, 9]], auto: true }, { action: 'retry' }]) {
    await meshes.draft({ ...input, id });
    await meshes.wait();
    assert.match(asset().error.message, /doesn't show the marked spot/);
    assert.deepEqual(asset().pick, pick);
  }

  // A spot on its back is changed in a picture from there, beside the one it has.
  const front = asset().takes.image.find(({ id }) => id === pick.image).picture;
  await meshes.draft({ action: 'change', id, change: 'a brass handle', marks: [[0, 0, 0, 7]], auto: true });
  await meshes.wait();
  ({ error, takes, pick } = asset());
  assert.equal(error, undefined);
  const [picture, cutout] = ['image', 'cutout'].map(step => takes[step].find(take => take.id === pick[step]));
  assert.equal(picture.picture, front);
  assert.ok([picture, cutout].every(take => existsSync(meshes.draftFile(id, take.id, 'side')) && existsSync(meshes.draftFile(id, take.id, 'picture'))));
  assert.equal(takes.mesh.at(-1).from, cutout.id);

  // Also after something was removed.
  await meshes.draft({ action: 'touch', id, mode: 'remove', marks });
  await meshes.wait();
  const touched = asset().pick.mesh;
  await meshes.draft({ action: 'change', id, change: 'a brass lock', marks, auto: true });
  await meshes.wait();
  assert.equal(asset().takes.mesh.at(-1).before, touched);
});

test('generate.spot: the rest stays as big as it was when a change makes the asset longer', async t => {
  const { meshes } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ ...lid, size: 0.6, check: false, auto: true });
  await meshes.wait();
  const { pick } = asset();
  const sizes = () => { const { size, takes, pick } = asset(); return [size, takes.finish.find(({ id }) => id === pick.finish)?.size]; };
  await meshes.draft({ action: 'change', id, change: 'a long handle', marks: [[0, 0, 0, 6]], auto: true });
  await meshes.wait();
  assert.deepEqual(sizes(), [0.9, 0.9]);
  const drawn = asset().takes.image.at(-1);
  assert.deepEqual([drawn.side, drawn.picture, drawn.scale, existsSync(join(meshes.draftFile(id, drawn.id, 'picture'), '../..', drawn.was))], [undefined, `image/${drawn.id}.png`, 1.4, true]);
  await meshes.draft({ action: 'change', id, change: 'a brass lock', marks: [[0, 0, 0, 0.1]], auto: true });
  await meshes.wait();
  assert.equal(asset().takes.image.at(-1).scale, 1.4);
  assert.deepEqual(sizes(), [0.9, 0.9]);
  await meshes.draft({ action: 'touch', id, mode: 'remove', marks: [[0, 0, 0, 6]] });
  await meshes.wait();
  assert.equal(asset().size, 0.6);
  // The first mesh has the size it had, also after another one was given by hand.
  await meshes.draft({ action: 'pick', id, step: 'mesh', take: asset().takes.mesh[2].id });
  await meshes.draft({ action: 'set', id, size: 1.2 });
  await meshes.draft({ action: 'pick', id, step: 'mesh', take: pick.mesh });
  assert.equal(asset().size, 0.8);
});

test('generate.part: a part of a picture becomes an asset of its own, in the size and style of the whole', async t => {
  const { directory, meshes } = fixture(t);
  await fakeCodex(t, directory);
  const { id } = await meshes.draft({ ...lid, check: false, size: 0.9, style: 'Hand-painted' });
  await assert.rejects(meshes.draft({ action: 'new', partOf: id, prompt: 'the lid' }), /needs a prop with a picture/);
  await meshes.wait();
  const part = await meshes.draft({ action: 'new', partOf: id, prompt: 'the lid' });
  await meshes.wait();
  const { error, takes, ...made } = meshes.drafts().drafts.find(draft => draft.id === part.id);
  assert.equal(error, undefined);
  assert.deepEqual([made.partOf, made.size, made.style, takes.image[0].prompt], [id, 0.9, 'Hand-painted', 'the lid']);
});

test('generate.back: a character is drawn from behind too, and a back that fails is left to the mesh model', async t => {
  const { directory, meshes } = fixture(t);
  await fakeCodex(t, directory);
  const { id } = await meshes.draft({ action: 'new', kind: 'character', prompt: 'A guard', check: false, imageModel: 'flux2' });
  await meshes.wait();
  await meshes.draft({ action: 'run', id });
  await meshes.wait();
  const [{ takes }] = meshes.drafts().drafts;
  assert.ok(existsSync(meshes.draftFile(id, takes.cutout[0].id, 'back')));
  assert.equal(takes.mesh.length, 1);
  writeFileSync(process.env.SUPPLYDROP_CODEX, '#!/usr/bin/env node\nprocess.exit(1);');
  await meshes.draft({ action: 'set', id, imageModel: 'openai' });
  await meshes.draft({ action: 'run', id, step: 'cutout' });
  await meshes.wait();
  const [after] = meshes.drafts().drafts;
  assert.equal(after.error, undefined);
  assert.match(after.takes.cutout[1].warnings[0], /back will be made up/);
  assert.equal(after.takes.mesh.length, 2);
});

test('generate.project: a project draws its assets in its style, with its notes and beside its examples', async t => {
  const { db, directory, packs, meshes } = fixture(t);
  await fakeCodex(t, directory);
  const briefs = briefStore(db, packs.briefRoot);
  writeFileSync(join(directory, 'Breakwater.uproject'), '{}');
  addProject(db, directory);
  const picture = briefs.addPicture(readFileSync(join(directory, 'drawn.png')));
  const fort = { project: 'Breakwater', general: 'Coastal fortress', cues: {} };
  briefs.saveProject({ ...fort, style: 'Hand-painted', pictures: [picture] });
  await meshes.draft({ ...lid, check: false, project: 'Breakwater' });
  await meshes.wait();
  // An asset keeps the examples it was drawn with.
  briefs.saveProject(fort);
  const [{ id }] = meshes.drafts().drafts;
  await meshes.draft({ action: 'set', id, imageModel: 'openai', takes: 1 });
  await meshes.draft({ action: 'run', id, step: 'image' });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual([draft.style, draft.examples.length, draft.takes.image.map(take => take.prompt)], ['Hand-painted', 1, Array(2).fill('Chest Lid\nGame: Coastal fortress')]);
  const { args } = JSON.parse(readFileSync(join(directory, 'asked.json')));
  assert.match(args.at(-1), /Image 1 shows another asset of the same game.*style: Hand-painted/s);
  assert.equal(args[args.indexOf('-i') + 1], 'image-1.png');

  // A project without its own style starts blank instead of copying an earlier asset's style, and blank style is omitted from the prompt.
  const { id: plainId } = await meshes.draft({ ...lid, check: false, project: 'Breakwater', imageModel: 'openai', takes: 1 });
  await meshes.wait();
  const plain = meshes.drafts().drafts.find(item => item.id === plainId);
  assert.equal(plain.style, '');
  const plainPrompt = JSON.parse(readFileSync(join(directory, 'asked.json'))).args.at(-1);
  assert.doesNotMatch(plainPrompt, /style:/);
  assert.doesNotMatch(brief.creature('a cobra', ''), /style:/);
  assert.deepEqual(['walker', 'crawler'].map(build => /legs are long/.test(brief.creature('a mimic', '', 'any', 1, [], build))), [true, false]);
  assert.match(brief.creature('a cobra', ''), /Game creature\. Realistic PBR materials\./);
});

test('generate.human-assembly: an outfit for a MetaHuman is drawn on a bare mannequin', async t => {
  const { meshes } = fixture(t);
  const knight = { action: 'new', kind: 'character', prompt: 'a knight', imageModel: 'flux2', takes: 1, check: false };
  const drawn = [];
  for (const assembly of ['freeform', 'metahuman-garment']) {
    const { id } = await meshes.draft({ ...knight, prompt: 'tell. a knight', assembly });
    await meshes.wait();
    drawn.push(meshes.drafts().drafts.find(draft => draft.id === id).error.message);
  }
  assert.match(drawn[0], /Turn the grey mannequin into tell. a knight.*all five fingers/);
  assert.match(drawn[1], /Dress the grey mannequin in the outfit of tell. a knight.*no face, hair/);
});

test('generate.cutout: a cutout made by hand replaces the automatic one', async t => {
  const { meshes } = fixture(t);
  const { id } = await meshes.draft({ ...lid, check: false });
  await meshes.wait();
  const png = background => sharp({ create: { width: 8, height: 8, channels: 4, background } }).png().toBuffer();
  await assert.rejects(meshes.draft({ action: 'cutout', id, imageData: (await png('#fff')).toString('base64') }), /transparent background/);
  const own = await png({ r: 0, g: 0, b: 0, alpha: 0.5 });
  await meshes.draft({ action: 'cutout', id, imageData: own.toString('base64') });
  await meshes.draft({ action: 'run', id });
  await meshes.wait();
  const [{ takes, pick }] = meshes.drafts().drafts;
  assert.deepEqual(readFileSync(meshes.draftFile(id, pick.cutout, 'picture')), own);
  assert.deepEqual([takes.cutout.length, takes.mesh[0].from], [1, pick.cutout]);
});

test('generate.steps: a failed step says where, and running again goes on from there', async t => {
  const { meshes } = fixture(t);
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'fail', size: 1, imageModel: 'openai' });
  await meshes.wait();
  const [failed] = meshes.drafts().drafts;
  assert.equal(failed.error.step, 'image');
  await assert.rejects(meshes.draft({ action: 'run', id, step: 'mesh' }), /image step comes first/);
  await meshes.draft({ action: 'set', id, imageModel: 'flux2', prompt: 'a chest' });
  await meshes.draft({ action: 'run', id });
  await assert.rejects(meshes.draft({ action: 'delete', id }), /finished its step/);
  await meshes.wait();
  const [asset] = meshes.drafts().drafts;
  assert.equal(asset.error, undefined);
  assert.equal(asset.takes.image.length, 4);
  await assert.rejects(meshes.draft({ action: 'delete', id: '../x' }), /no longer exists/);
});

test('generate.head: another of the heads built for a half-human goes on the same body, as another take', async t => {
  const { meshes } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ action: 'new', kind: 'creature', build: 'naga', prompt: 'a naga', size: 4, imageModel: 'flux2', takes: 1, auto: true });
  await meshes.wait();
  const swap = async head => { await meshes.draft({ action: 'head', id, head }); await meshes.wait(); return asset(); };
  const { mesh: body, finish } = asset().pick;
  assert.ok(existsSync(meshes.draftHeadFile(id, body, '7')) && existsSync(meshes.draftHeadFile(id, body, 'picture')));
  assert.equal(meshes.draftHeadFile(id, body, '8'), undefined);

  const swapped = (await swap(5)).pick;
  assert.equal(swapped.finish, null);
  await swap(6);
  assert.deepEqual(asset().takes.mesh.map(({ head, headOf }) => [head, headOf]), [[2, undefined], [5, body], [6, body]]);
  assert.equal((await swap(5)).pick.mesh, swapped.mesh);
  assert.deepEqual([(await swap(2)).pick.finish, asset().takes.mesh.length], [finish, 3]);
  await assert.rejects(meshes.draft({ action: 'head', id, head: 8 }), /Choose one of its 8 heads/);
});

test('generate.spot: a marked spot keeps the head of its mesh, unless the head is marked', async t => {
  const { meshes } = fixture(t);
  const asset = () => meshes.drafts().drafts[0];
  const { id } = await meshes.draft({ action: 'new', kind: 'character', prompt: 'a guard', check: false, imageModel: 'flux2', takes: 1, auto: true });
  await meshes.wait();
  await meshes.draft({ action: 'head', id, head: 5 });
  await meshes.wait();
  for (const radius of [1, 8]) {
    await meshes.draft({ action: 'change', id, change: 'a horned helmet', marks: [[0, 1, 0, radius]], auto: true });
    await meshes.wait();
    assert.equal(asset().error, undefined);
  }
  const [, , kept, marked] = asset().takes.mesh;
  assert.deepEqual([kept.head, marked.head], [5, 2]);
  assert.ok(existsSync(meshes.draftHeadFile(id, marked.id, 'picture')), 'its new heads are there to choose from');
});

test('generate.head: a character gets one too, but only its best mesh, and an outfit or a rough mesh none', async t => {
  const { meshes } = fixture(t);
  process.env.FAKE_OPEN_EDGES = '90,70,80';
  t.after(() => delete process.env.FAKE_OPEN_EDGES);
  const made = async settings => {
    const { id } = await meshes.draft({ action: 'new', kind: 'character', prompt: 'a guard', imageModel: 'flux2', takes: 1, back: false, ...settings });
    await meshes.wait();
    if (!settings.auto) { await meshes.draft({ action: 'run', id, step: 'cutout' }); await meshes.wait(); }
    const { takes, pick } = meshes.drafts().drafts.find(draft => draft.id === id);
    return takes.mesh.map(take => [take.openEdges, take.id === pick.mesh, take.headChoices]);
  };
  assert.deepEqual((await made({ auto: true })).sort(), [[70, true, 8], [80, false, undefined], [90, false, undefined]]);
  assert.deepEqual(await made({ quality: 'draft' }), [[0, true, undefined]]);
  assert.deepEqual(await made({ assembly: 'metahuman-garment' }), [[0, true, undefined]]);
});

test('generate.direction: a changed description keeps the notes of its brief and drops wording edited by hand', async t => {
  const { meshes } = fixture(t);
  const make = async effective => {
    const direction = { medium: 'Prop', raw: 'an oak chest', effective, resolver: 'medium-note-1', overridden: false, layers: [{ layer: 'Project', id: 'p', revision: 1 }] };
    const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'an oak chest', size: 1, imageModel: 'flux2', takes: 1, direction });
    await meshes.wait();
    await meshes.draft({ action: 'set', id, prompt: 'a red sofa' });
    await meshes.draft({ action: 'run', id, step: 'image' });
    await meshes.wait();
    const draft = meshes.drafts().drafts.find(draft => draft.id === id);
    return [draft.takes.image.map(take => take.prompt), draft.direction?.raw];
  };
  assert.deepEqual(await make('an oak chest\nrusty iron'), [['an oak chest\nrusty iron', 'a red sofa\nrusty iron'], 'a red sofa']);
  assert.deepEqual(await make('a chest of oak, rusted'), [['a chest of oak, rusted', 'a red sofa'], undefined]);
});

test('generate.quality: a mesh model without a rough mode is refused before anything is drawn', async t => {
  const { meshes } = fixture(t);
  const prop = { action: 'new', kind: 'prop', prompt: 'a chest', size: 1, imageModel: 'flux2', meshModel: 'pixal3d' };
  await assert.rejects(meshes.draft({ ...prop, quality: 'draft' }), /Pixal3D has no rough detail/);
  assert.deepEqual(meshes.drafts().drafts, []);
  const { id } = await meshes.draft(prop);
  await meshes.wait();
  await assert.rejects(meshes.draft({ action: 'set', id, quality: 'draft' }), /no rough detail/);
});

test('generate.models: a picture OpenAI refuses does not take the others with it', async t => {
  const { meshes, directory } = fixture(t);
  await fakeCodex(t, directory);
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'a chest', size: 1, imageModel: 'openai', takes: 3 });
  await meshes.wait();
  const { takes, error } = meshes.drafts().drafts.find(draft => draft.id === id);
  assert.equal(error, undefined);
  assert.equal(takes.image.length, 1);
});

test('generate.reference: OpenAI looks at the picture while drawing a prop, and nothing else draws from one', async t => {
  const { meshes, directory } = fixture(t);
  await fakeCodex(t, directory);
  const picture = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#274' } }).png().toBuffer();
  const input = { action: 'new', kind: 'prop', prompt: 'A lantern for this room', imageModel: 'openai', takes: 1, referenceData: picture.toString('base64') };
  await assert.rejects(meshes.draft({ ...input, kind: 'character' }), /only props/);
  await assert.rejects(meshes.draft({ ...input, imageModel: 'flux2' }), /Only OpenAI/);
  await assert.rejects(meshes.draft({ ...input, referenceData: 'SGVsbG8=' }), /readable PNG/);
  const { id } = await meshes.draft(input);
  await meshes.wait();
  const [made] = meshes.drafts().drafts;
  assert.equal(made.error, undefined);
  assert.equal(made.takes.image[0].model, 'openai');
  assert.deepEqual(readFileSync(meshes.draftReferenceFile(id)), picture);
  const asked = JSON.parse(readFileSync(join(directory, 'asked.json')));
  assert.deepEqual(asked.images, [picture.toString('base64')]);
  assert.match(asked.args.at(-1), /Image 1 is only a reference.*A lantern for this room/);
  await assert.rejects(meshes.draft({ action: 'set', id, imageModel: 'flux2' }), /Only OpenAI/);
});

test('generate.picture: a picture brought along is built from as it is, and a broken one starts nothing', async t => {
  const { meshes, pack } = fixture(t);
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#246' } }).png().toBuffer();
  const input = { kind: 'prop', prompt: 'Old chest', pack: pack.title, imageData: bytes.toString('base64') };
  const [{ file }] = (await run(meshes, input)).results;
  assert.deepEqual(readFileSync(file.replace(/\.glb$/, '-reference.png')), bytes);
  assert.equal(JSON.parse(readFileSync(file + '.json')).imageOrigin, 'supplied');
  await assert.rejects(run(meshes, { ...input, imageData: 'iVBORw0KGgo=' }), /readable PNG/);
  await assert.rejects(run(meshes, { ...input, imageData: 'a'.repeat(23_000_000) }), /16 MiB/);
  assert.equal(meshes.drafts().drafts.length, 1);
});

test('generate.build-preview: every build has a grey model that moves', () => {
  const previews = join(import.meta.dirname, '../web/src/creature-previews');
  const clips = JSON.parse(readFileSync(join(previews, 'clips.json'), 'utf8'));
  for (const build of Object.keys(creatureBuilds)) {
    assert.ok(existsSync(join(previews, `${build}.glb`)), build);
    assert.ok(clips[build]?.length, build);
  }
});

test('generate.tentacles: validate the body and save playable clips directly to a pack', async t => {
  const { meshes, db, pack, previews } = fixture(t);
  const recipe = { form: 'octopus', arms: 8, palette: 'coral', detail: 'cups', size: 2, reach: 1.45, pack: pack.pack };
  for (const invalid of [{ arms: 7 }, { form: 'ground' }, { form: 'tail' }, { form: 'eldritch', arms: 11 }, { detail: 'fur' }, { size: 0 }, { reach: 2 }]) {
    assert.throws(() => meshes.tentacles({ ...recipe, ...invalid }));
  }
  const job = meshes.tentacles(recipe);
  await meshes.wait();
  assert.equal(job.state, 'done', job.error);
  const [saved] = job.results;
  assert.equal(saved.kind, 'skeletal-mesh');
  assert.ok(existsSync(saved.fbx));
  const metadata = JSON.parse(readFileSync(`${saved.file}.json`, 'utf8'));
  assert.deepEqual([metadata.delivery.arms, metadata.delivery.reach, metadata.master], [8, 1.45, undefined]);
  assert.deepEqual(fitting(db, saved.pack, saved.path, previews).fits.map(clip => [clip.name, clip.seconds]), [['Idle', 4], ['Reach', 2.5]]);
});

test('generate.image: an image draft draws in its aspect ratio, edits, saves as a texture, and plans Unreal import', async t => {
  const { db, meshes, pack, directory } = fixture(t);
  const { planFetch } = await import('../src/fetch.js');
  const created = await meshes.draft({ action: 'new', kind: 'image', prompt: 'Tavern wanted poster', aspect: 'portrait', imageModel: 'flux2', takes: 2 });
  await meshes.wait();
  const [drawn] = meshes.drafts().drafts;
  assert.equal(drawn.id, created.id);
  assert.equal(drawn.error, undefined);
  assert.equal(drawn.settings.aspect, 'portrait');
  assert.equal(drawn.takes.image.length, 2);
  await assert.rejects(meshes.draft({ action: 'run', id: created.id, step: 'mesh' }), /only has a picture step/);

  await meshes.draft({ action: 'change', id: created.id, change: 'Make the ink darker' });
  await meshes.wait();
  const edited = meshes.drafts().drafts.find(draft => draft.id === created.id);
  assert.equal(edited.takes.image.length, 3);

  await meshes.draft({ action: 'save', id: created.id, pack: pack.title });
  await meshes.wait();
  const saved = meshes.drafts().drafts.find(draft => draft.id === created.id);
  assert.equal(saved.saved.length, 1);
  assert.equal(saved.saved[0].take, saved.pick.image);
  const [{ path }] = saved.saved;
  assert.match(path, /\.png$/);
  const row = db.prepare('SELECT kind, source FROM assets WHERE pack = ? AND path = ?').get(pack.pack, path);
  assert.equal(row.kind, 'texture');
  const source = JSON.parse(row.source);
  assert.equal(source.generated.kind, 'image');
  assert.equal(source.generated.aspect, 'portrait');
  assert.equal(source.generated.prompt, 'Tavern wanted poster');

  const project = join(directory, 'Game.uproject');
  writeFileSync(project, JSON.stringify({ EngineAssociation: '5.5' }));
  const plan = planFetch(db, [{ pack: pack.pack, path }], project);
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.generated.length, 1);
  assert.equal(plan.generated[0].kind, 'texture');
  assert.equal(plan.generated[0].texture, source.file);
});

test('generate.image-compare: Gemini draws through agy, reports quota exhaustion, and saves with gemini origin', async t => {
  const { db, meshes, pack, directory } = fixture(t);
  await fakeAgy(t, directory, { limitAfter: 1 });
  const created = await meshes.draft({ action: 'new', kind: 'image', prompt: 'Brass compass rose', aspect: 'square', imageModel: 'gemini', takes: 1 });
  await meshes.wait();
  const drawn = meshes.drafts().drafts.find(draft => draft.id === created.id);
  assert.equal(drawn.error, undefined);
  assert.equal(drawn.takes.image.length, 1);
  assert.equal(drawn.takes.image[0].model, 'gemini');
  assert.equal(readFileSync(meshes.draftFile(drawn.id, drawn.pick.image, 'picture')).subarray(1, 4).toString(), 'PNG');

  await meshes.draft({ action: 'save', id: created.id, pack: pack.title });
  await meshes.wait();
  const saved = meshes.drafts().drafts.find(draft => draft.id === created.id);
  const row = db.prepare('SELECT source FROM assets WHERE pack = ? AND path = ?').get(pack.pack, saved.saved[0].path);
  assert.equal(JSON.parse(row.source).generated.imageOrigin, 'gemini');

  // Next Gemini call hits image generation quota.
  const second = await meshes.draft({ action: 'new', kind: 'image', prompt: 'Another compass', imageModel: 'gemini', takes: 1 });
  await meshes.wait();
  const failed = meshes.drafts().drafts.find(draft => draft.id === second.id);
  assert.match(failed.error.message, /usage limit/i);
});

test('generate.image-compare: draws local and remote providers side by side, keeps partial wins, and builds mesh from picked provider', async t => {
  const { db, meshes, pack, directory } = fixture(t);
  await fakeCodex(t, directory);
  await fakeAgy(t, directory, { limitAfter: 1 });
  const created = await meshes.draft({
    action: 'new', kind: 'prop', prompt: 'An ornate brass lantern', size: 0.4,
    imageModels: ['flux2', 'openai', 'gemini'],
  });
  await meshes.wait();
  const drawn = meshes.drafts().drafts.find(draft => draft.id === created.id);
  assert.equal(drawn.error, undefined);
  assert.deepEqual(drawn.settings.imageModels, ['flux2', 'openai', 'gemini']);
  assert.equal(drawn.settings.takes, 1);
  assert.deepEqual(drawn.takes.image.map(take => take.model).sort(), ['flux2', 'gemini', 'openai']);

  // Pick the Gemini picture and build the mesh off of it.
  const geminiTake = drawn.takes.image.find(take => take.model === 'gemini');
  await meshes.draft({ action: 'pick', id: drawn.id, step: 'image', take: geminiTake.id });
  await meshes.draft({ action: 'run', id: drawn.id, auto: true, pack: pack.title });
  await meshes.wait();
  const built = meshes.drafts().drafts.find(draft => draft.id === drawn.id);
  assert.equal(built.error, undefined);
  assert.equal(built.saved.length, 1);
  const row = db.prepare('SELECT source FROM assets WHERE pack = ? AND path = ?').get(pack.pack, built.saved[0].path);
  assert.equal(JSON.parse(row.source).generated.imageOrigin, 'gemini');

  // If remote providers hit quota while local succeeds, the local take is still kept.
  const partial = await meshes.draft({
    action: 'new', kind: 'prop', prompt: 'A rusted key', size: 0.2,
    imageModels: ['flux2', 'openai', 'gemini'],
  });
  await meshes.wait();
  const kept = meshes.drafts().drafts.find(draft => draft.id === partial.id);
  assert.equal(kept.error, undefined);
  assert.deepEqual(kept.takes.image.map(take => take.model), ['flux2']);
});
