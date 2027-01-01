import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeCodex, fixture, lid, mesh, seeingCodex } from './mesh-fixture.js';

// Of up to four pictures, which is how many are drawn once the first wasn't right.
const seen = (usable, more) => ({ pictures: [1, 2, 3, 4].map(image => ({ image, shows: '', usable, reason: usable ? 'whole' : 'cropped' })), pick: Number(usable), redraw: usable ? '' : 'a flat slab', glows: false, ...more });

// A picture from behind that fits the one from the front.
const back = mesh(true);

test('generate.colors: a new asset gets the colors of its picture until they are turned off', async t => {
  const { meshes } = fixture(t);
  const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'Stool', size: 0.5, imageModel: 'flux2', auto: true });
  await meshes.wait();
  await meshes.draft({ action: 'set', id, match: false });
  for (let i = 0; i < 2; i++) { await meshes.draft({ action: 'run', id, step: 'finish' }); await meshes.wait(); }
  assert.deepEqual(meshes.drafts().drafts[0].takes.finish.map(take => take.match), [true, undefined]);
  await assert.rejects(meshes.draft({ action: 'set', id, match: 'yes' }), /true or false/);
});

test('generate.holes: a build in one go tries again while the mesh has holes and goes on with the most closed one', async t => {
  process.env.FAKE_OPEN_EDGES = '40,12,90,50';
  t.after(() => { delete process.env.FAKE_OPEN_EDGES; });
  const { meshes } = fixture(t);
  const start = async auto => {
    const { id } = await meshes.draft({ action: 'new', kind: 'prop', prompt: 'Crate', size: 1, imageModel: 'flux2', auto });
    await meshes.wait();
    return meshes.drafts().drafts.find(draft => draft.id === id);
  };
  const crate = await start(true);
  assert.deepEqual(crate.takes.mesh.map(take => take.openEdges), [12, 40, 90]);
  assert.equal(crate.takes.finish[0].from, crate.takes.mesh[0].id);
  assert.match(crate.takes.mesh[0].warnings[0], /^12 open edges/);
  const { id } = await start(false);
  await meshes.draft({ action: 'run', id });
  await meshes.wait();
  assert.equal(meshes.drafts().drafts[0].takes.mesh.length, 1, 'step by step, you decide');
});

test('generate.check, generate.estimate: in one go, a wrong picture is drawn again and a wrong mesh is built again', async t => {
  const { directory, meshes, pack } = fixture(t);
  seeingCodex(t, directory, [seen(false), seen(true, { glows: true }), { glows: 'the runes', colors: [1] }, mesh(false), back,
    { glows: 'the runes', colors: [1] }, mesh(true, 'The handle is far paler')]);
  await meshes.draft({ ...lid, auto: true, pack: pack.pack });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual(draft.takes.image.map(take => [take.prompt, take.review.ok]), [['Chest Lid', false], ...Array(4).fill(['a flat slab', true])]);
  assert.equal(draft.prompt, 'Chest Lid');
  assert.equal(draft.takes.mesh.length, 2);
  assert.deepEqual(draft.takes.finish.at(-1).review, { ok: true, reason: 'fine', colors: 'The handle is far paler' });
  assert.deepEqual(draft.settings.glow.colors, ['#202020']);
  assert.equal(draft.saved.length, 1);
  const { steps } = meshes.list().jobs[0];
  assert.ok(steps.every(({ endedAt }) => endedAt), 'nothing it planned is left over');
});

test('generate.check: a build in one go still finishes when nothing can check it, and says so', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, []);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.match(draft.takes.finish[0].warnings.at(-1), /^Nothing checked this: .*No answer left/);
});

test('generate.check: without an answer about its colors, nothing glows', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, [seen(true, { glows: true })]);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  const finish = draft.takes.finish.find(({ id }) => id === draft.pick.finish);
  assert.equal(finish.glow, null);
  assert.match(finish.warnings.at(-1), /^Nothing checked this, and nothing glows/);
});

test('generate.check: the only good picture, found in the last round, gets all the meshes that are left', async t => {
  const { directory, meshes } = fixture(t);
  const last = seen(true);
  for (const other of last.pictures.slice(1)) other.usable = false;
  seeingCodex(t, directory, [seen(false), seen(false), last, mesh(false), back, mesh(false), mesh(false), mesh(false)]);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  assert.match(meshes.drafts().drafts[0].error.message, /^No mesh passed the check. The last one: a hole/);
  assert.equal(meshes.drafts().drafts[0].takes.mesh.length, 4);
});

test('generate.check: once nothing more can be drawn, an earlier good picture is built again', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, [seen(true), mesh(false), back, mesh(false), seen(false), seen(false), mesh(true)]);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual([draft.takes.image.length, draft.takes.mesh.length], [9, 3]);
});

test('generate.check: pictures that only slipped are drawn again in the same words, with other seeds', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, [seen(false, { redraw: '' }), seen(true), mesh(true)]);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual(draft.takes.image.map(take => take.prompt), Array(5).fill('Chest Lid'));
  assert.equal(new Set(draft.takes.image.map(take => take.seed)).size, 5);
});

test('generate.check: a creature drawn with too many legs is painted over a figure with the right ones', async t => {
  const { directory, meshes } = fixture(t);
  const leg = { name: 'leg', mirrored: true, points: [[0.2, 0, 1, 0.1], [0.5, 0, 0, 0.05]] };
  const counted = (usable, miscounted) => seen(usable, { redraw: '', miscounted });
  seeingCodex(t, directory, [counted(false, false), counted(false, true), { look: 'a chest on long legs.', tubes: [leg], boxes: [] }, counted(false, false)]);
  await meshes.draft({ action: 'new', kind: 'creature', prompt: 'A chest on six legs', size: 1, imageModel: 'flux2', build: 'walker', check: true, takes: 1, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.match(draft.error.message, /No picture passed/);
  assert.deepEqual(draft.takes.image.map(take => take.prompt), ['A chest on six legs', ...Array(4).fill('A chest on six legs'), ...Array(4).fill('a chest on long legs')]);
});

test('generate.check: a picture the user picked stays, and step by step the check is only a hint', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, [seen(false, { glows: true }), mesh(false), back, mesh(false), mesh(false), mesh(false)]);
  const { id } = await meshes.draft(lid);
  await meshes.wait();
  while (meshes.drafts().checking.length) await new Promise(done => setTimeout(done, 10));
  const [hinted] = meshes.drafts().drafts;
  assert.deepEqual([hinted.takes.image[0].review, hinted.settings.glow, hinted.takes.cutout.length], [{ ok: false, reason: 'cropped' }, { strength: 3 }, 0]);
  await meshes.draft({ action: 'set', id, glow: null });
  await meshes.draft({ action: 'run', id, step: 'cutout', auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.match(draft.error.message, /No mesh passed the check. The last one: a hole/);
  assert.deepEqual([draft.takes.image.length, draft.takes.mesh.length], [1, 4]);
});

test('generate.back: what was drawn from behind is checked too, and without a right one the next mesh has another seed', async t => {
  const { directory, meshes } = fixture(t);
  seeingCodex(t, directory, [seen(true), mesh(false), mesh(false), mesh(false), mesh(true)]);
  await meshes.draft({ ...lid, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  const [, second] = draft.takes.cutout;
  assert.equal(second.back, undefined);
  assert.match(second.warnings[0], /no drawing of it was right. a hole/);
  assert.equal(new Set(draft.takes.mesh.map(take => take.seed)).size, 2);
  assert.equal(draft.takes.finish.at(-1).review.ok, true);
});

test('generate.lanes: a picture is drawn online while the GPU builds another asset', async t => {
  const { directory, meshes } = fixture(t);
  await fakeCodex(t, directory);
  await meshes.draft({ ...lid, check: false, prompt: 'wait. forever' });
  const { id } = await meshes.draft({ ...lid, check: false, imageModel: 'openai' });
  while (!meshes.drafts().drafts.find(draft => draft.id === id).takes.image.length) await new Promise(done => setTimeout(done, 10));
  const [drawn, stuck] = meshes.list().jobs;
  assert.equal(stuck.state, 'running');
  meshes.stop(stuck.id);
  await meshes.wait();
  assert.deepEqual([drawn.state, stuck.state], ['done', 'stopped']);
});

test('generate.check: a character that breaks in its test poses is built again', async t => {
  const { directory, meshes } = fixture(t);
  const held = problem => ({ poses: [1, 2, 3, 4].map(pose => ({ pose, sides: '', joints: '', broken: false, problem: '' })),
    hands: ['left', 'right'].map(hand => ({ hand, fingers: '', closed: !problem, torn: false, problem: problem ?? '' })), grips: true, drawnFace: {}, face: {}, headTorn: false, headProblem: '' });
  process.env.FAKE_PREVIEW_SIZE = '1024';
  t.after(() => { delete process.env.FAKE_PREVIEW_SIZE; });
  seeingCodex(t, directory, [seen(true), back, mesh(true), held('the fingers stay open'), mesh(true), held()]);
  await meshes.draft({ action: 'new', kind: 'character', prompt: 'A giant', size: 3, imageModel: 'flux2', takes: 1, check: true, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual(draft.takes.finish.map(take => [take.review.ok, take.review.reason]), [[false, "Its left hand doesn't make a fist: the fingers stay open"], [true, 'fine']]);
  assert.ok(draft.takes.finish.every(take => take.poses && !take.warnings.some(text => /Nothing checked/.test(text))));
});

test('generate.moves: a creature that breaks when it moves is built again, and one that hardly strikes says so', async t => {
  const { directory, meshes } = fixture(t);
  const moving = (broken, flat = '') => ({ body: 'wood', clips: ['Idle', 'Walk', 'Attack', 'Death'].map(clip =>
    ({ clip, shows: '', broken: clip === broken, problem: clip === broken ? 'its planks bend' : '', flat: clip === flat })) });
  // A fault needs a second look, and here the first mesh fails it, the next one only a first.
  seeingCodex(t, directory, [seen(true), mesh(true), moving('Attack'), moving('Attack'), back, mesh(true), moving('Walk'), moving(undefined, 'Attack')]);
  await meshes.draft({ action: 'new', kind: 'creature', prompt: 'a mimic', size: 1, build: 'wolf', imageModel: 'flux2', takes: 1, check: true, auto: true });
  await meshes.wait();
  const [draft] = meshes.drafts().drafts;
  assert.equal(draft.error, undefined);
  assert.deepEqual(draft.takes.finish.map(take => [take.review.ok, take.review.reason]), [[false, 'In Attack: its planks bend'], [true, 'fine It hardly moves in Attack.']]);
  // The second mesh is shown the side that the first had to make up.
  assert.deepEqual(draft.takes.cutout.map(({ back }) => Boolean(back)), [false, true]);
});

test('generate.hard: the parts of a creature that cannot bend are found once for each mesh', async t => {
  const { directory, meshes } = fixture(t);
  const shell = { body: 'a snail', faces: 'left', parts: [{ name: 'shell', patches: [2, 3], hingedOn: '' }], skull: [5], metal: [2], shiny: [] };
  seeingCodex(t, directory, [shell, shell, shell]);
  const { id } = await meshes.draft({ action: 'new', kind: 'creature', prompt: 'a snail', size: 1, build: 'crawler', imageModel: 'flux2', check: false });
  await meshes.wait();
  for (const step of ['cutout', 'finish', 'finish']) {
    if (step === 'finish') await meshes.draft({ action: 'set', id, weight: meshes.drafts().drafts[0].takes.finish.length ? 'heavy' : 'light' });
    await meshes.draft({ action: 'run', id, step });
    await meshes.wait();
  }
  const { takes } = meshes.drafts().drafts[0];
  assert.deepEqual(takes.mesh[0].hard, { of: takes.mesh[0].id, parts: [{ name: 'shell', patches: [2, 3] }], faces: 'left', skull: [5], metal: [2], shiny: [] });
  assert.deepEqual(takes.finish.map(({ built, warnings }) => [built.delivery.hard, warnings.some(text => /bends/.test(text))]), [['shell', false], ['shell', false]]);
});
