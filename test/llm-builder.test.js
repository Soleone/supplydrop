import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addProject, planFetch } from '../src/fetch.js';
import { modelHost } from '../src/model-host.js';
import sharp from 'sharp';
import { briefStore } from '../src/briefs.js';
import { onlineQueue } from '../src/generation-queue.js';
import { assetRequest, buildPrompt, modelHints, parseAgentUsage } from '../src/llm-builder.js';
import { buildingClaude, fixture, seeingCodex } from './mesh-fixture.js';

const chest = { action: 'new', kind: 'prop', prompt: 'An oak chest', llm: 'claude:claude-sonnet-5-6:medium', triangles: 6000, size: 0.8, style: 'Bright cartoon' };

test('generate.llm: a language model builds an asset in one step, and it goes to a pack and a project with its moving parts', async t => {
  const { db, directory, meshes, pack, packs } = fixture(t);
  const asked = buildingClaude(t, directory, [{ code: 'Open', look: ['sides', 'clips', 'final'] }]);
  const { id } = await meshes.draft(chest);
  await meshes.wait();
  let [asset] = meshes.drafts().drafts;
  assert.equal(asset.error, undefined);
  assert.deepEqual(Object.values(asset.takes).map(takes => takes.length), [0, 0, 0, 1]);
  const [take] = asset.takes.finish;
  assert.deepEqual([take.model, take.clips, take.size, take.usd, take.warnings], [chest.llm, ['Open'], 0.8, 0.5, []]);
  assert.ok(existsSync(meshes.draftFile(id, take.id, 'scene')) && existsSync(meshes.draftFile(id, take.id, 'picture')));

  const [{ prompt, args, answers }] = asked();
  assert.match(prompt, /An oak chest[\s\S]*Bright cartoon[\s\S]*0\.8 m[\s\S]*At most 6000 triangles/);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Write,Edit');
  assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
  for (const { content: [report, picture] } of answers) {
    assert.match(report.text, /^REPORT /);
    assert.equal(picture.mimeType, 'image/jpeg');
  }
  // Nothing of the work folder stays.
  assert.deepEqual(readdirSync(join(directory, 'generated.drafts', id)).sort(), ['draft.json', 'finish', 'image']);

  await meshes.draft({ action: 'save', id, pack: pack.pack });
  await meshes.wait();
  [asset] = meshes.drafts().drafts;
  assert.equal(asset.error, undefined);
  const [{ path }] = asset.saved;
  const saved = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${path}.json`), 'utf8'));
  assert.deepEqual([saved.model, saved.llm, saved.delivery.requestedTriangles], ['claude-sonnet-5-6', chest.llm, 6000]);
  assert.equal(db.prepare('SELECT kind FROM assets WHERE path = ?').get(path).kind, 'skeletal-mesh');
  const project = join(directory, 'Game', 'Game.uproject');
  mkdirSync(join(directory, 'Game', 'Content'), { recursive: true });
  writeFileSync(project, JSON.stringify({ EngineAssociation: '5.9' }));
  const plan = planFetch(db, [{ pack: pack.pack, path }], project);
  assert.deepEqual([plan.blockers, plan.generated[0].clips], [[], ['Open']]);
  // Its triangles can't be exported anew, since there is no denser mesh behind it.
  meshes.master({ action: 'export', pack: pack.pack, path, triangles: 9000 });
  await meshes.wait();
  assert.match(meshes.list().jobs[0].error, /language model built this/);
});

test('generate.llm: what is still weak or would be ignored is refused before anything runs', async t => {
  const { meshes } = fixture(t);
  await assert.rejects(meshes.draft({ ...chest, kind: 'character', triangles: 60000 }), /too weak for characters/);
  await assert.rejects(meshes.draft({ ...chest, imageData: 'x' }), /only looks at a picture/);
  await assert.rejects(meshes.draft({ ...chest, llm: 'pi:some/model:low' }), /Only Claude Code and Codex/);
  assert.deepEqual(meshes.drafts().drafts, []);
});

test('generate.llm-again: a build that was cut off goes on from its code, and another request starts over', async t => {
  const { directory, meshes } = fixture(t);
  const limit = "You've hit your 5-hour limit · resets 2:10pm (America/New_York)";
  const asked = buildingClaude(t, directory, [{ code: 'half', look: [], problem: limit }, { look: ['final'] }, { code: 'other', look: [], problem: 'overloaded' }, { code: 'fresh' }]);
  const { id } = await meshes.draft(chest);
  await meshes.wait();
  assert.match(meshes.drafts().drafts[0].error.message, /Claude is at its usage limit until/);
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  const [asset] = meshes.drafts().drafts;
  assert.equal(asset.error, undefined);
  assert.equal(asked()[1].found, 'half');
  assert.match(asked()[1].prompt, /cut off/);
  assert.equal(asset.takes.finish[0].usd, 1);

  await meshes.draft({ action: 'run', id, step: 'finish' });
  await meshes.wait();
  assert.match(meshes.drafts().drafts[0].error.message, /overloaded/);
  assert.equal(asked()[2].found, null);
  await meshes.draft({ action: 'set', id, prompt: 'A pine chest' });
  await meshes.draft({ action: 'run', id, step: 'finish' });
  await meshes.wait();
  assert.equal(asked()[3].found, null);
  assert.equal(meshes.drafts().drafts[0].takes.finish.length, 2);
});

test('generate.llm-fix: a fix changes the code of the version on screen, which stays as a take', async t => {
  const { directory, meshes } = fixture(t);
  const asked = buildingClaude(t, directory, [{ code: 'first' }, { code: 'broken', look: ['sides'], problem: 'gave up' }, { code: 'second' }]);
  const { id } = await meshes.draft(chest);
  await meshes.wait();
  const [first] = meshes.drafts().drafts[0].takes.finish;
  await meshes.draft({ action: 'fix', id, change: 'Rounder lid' });
  await meshes.wait();
  assert.equal(asked()[1].found, 'first');
  assert.match(asked()[1].prompt, /Rounder lid/);
  // The model reads what went wrong in its code.
  assert.deepEqual([asked()[1].answers[0].isError, asked()[1].answers[0].content[0].text], [true, 'NameError: broken']);
  assert.equal(meshes.drafts().drafts[0].pick.finish, first.id);
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  const [asset] = meshes.drafts().drafts;
  assert.match(asked()[2].prompt, /Rounder lid/);
  assert.equal(asset.takes.finish.length, 2);
  assert.deepEqual(asset.takes.finish[1].changes, ['Rounder lid']);
  assert.equal(asset.pick.finish, asset.takes.finish[1].id);
});

test('generate.llm-picture: it can look at a reference as often as it wants', async t => {
  const { directory, meshes } = fixture(t);
  const asked = buildingClaude(t, directory, [{ code: 'first', look: ['pictures', 'final'] }]);
  const picture = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#a04020' } }).png().toBuffer();
  const { id } = await meshes.draft({ ...chest, kind: 'creature', triangles: 40000, referenceData: picture.toString('base64') });
  await meshes.wait();
  const [asset] = meshes.drafts().drafts;
  assert.equal(asset.error, undefined);
  assert.ok(existsSync(meshes.draftReferenceFile(id)));
  const [{ prompt, answers: [seen] }] = asked();
  assert.match(prompt, /gave a picture to go by/);
  const { width, height } = await sharp(Buffer.from(seen.content[0].data, 'base64')).metadata();
  assert.deepEqual([seen.content.length, width, height], [1, 40, 20]);
});

test('generate.llm-project: it sees the example pictures of its project', async t => {
  const { directory, db, packs, meshes } = fixture(t);
  writeFileSync(join(directory, 'Breakwater.uproject'), '{}');
  addProject(db, directory);
  const briefs = briefStore(db, packs.briefRoot);
  const example = await sharp({ create: { width: 30, height: 30, channels: 3, background: '#204060' } }).png().toBuffer();
  briefs.saveProject({ project: 'Breakwater', general: 'Coastal fortress', cues: {}, style: 'Hand-painted', pictures: [briefs.addPicture(example), briefs.addPicture(example)] });
  const asked = buildingClaude(t, directory, [{ code: 'first', look: ['pictures', 'final'] }]);
  await meshes.draft({ ...chest, style: undefined, project: 'Breakwater' });
  await meshes.wait();
  const [{ prompt, answers: [seen] }] = asked();
  assert.match(prompt, /finished assets of the same game/);
  assert.match(prompt, /Coastal fortress[\s\S]*Hand-painted/);
  assert.equal(seen.content.length, 2);
});

test('generate.llm-check: a build that fails its check is corrected once, and only goes to the pack when that helped', async t => {
  const { directory, meshes, pack } = fixture(t);
  const asked = buildingClaude(t, directory, [{ code: 'Open' }, { code: 'better' }, { code: 'first' }, { code: 'worse' }, { code: 'good' }, { code: 'unseen' }]);
  const verdict = (usable, reason) => ({ design: '', mesh: '', usable, reason });
  seeingCodex(t, directory, [verdict(false, 'junk'), verdict(false, 'The lid floats'), verdict(true, 'fine'), verdict(false, 'junk'), verdict(false, 'No lid'), verdict(false, 'junk'), verdict(false, 'Two lids'),
    // The second look doesn't agree.
    verdict(false, 'junk'), verdict(true, 'fine')]);
  // Claude is the one that builds here.
  meshes.useAgents({ small: ['codex:gpt-6-luna:medium'], smart: [], taste: ['codex:gpt-6-luna:medium'] });
  const checked = { ...chest, check: true, auto: true, pack: pack.pack };
  const asset = id => meshes.drafts().drafts.find(draft => draft.id === id);
  const good = await meshes.draft(checked);
  await meshes.wait();
  assert.equal(asset(good.id).error, undefined);
  assert.deepEqual(asset(good.id).takes.finish.map(({ review }) => [review.ok, review.reason]), [[false, 'The lid floats'], [true, 'fine']]);
  assert.equal(asked()[1].found, 'Open');
  assert.match(asked()[1].prompt, /The lid floats/);
  assert.deepEqual(asset(good.id).saved.map(({ take }) => take), [asset(good.id).takes.finish[1].id]);

  const bad = await meshes.draft(checked);
  await meshes.wait();
  assert.match(asset(bad.id).error.message, /Two lids/);
  assert.deepEqual(asset(bad.id).saved, []);
  await meshes.draft({ action: 'retry', id: bad.id });
  await meshes.wait();
  assert.equal(asked()[4].found, 'worse');
  assert.match(asked()[4].prompt, /Two lids/);
  assert.equal(asset(bad.id).saved.length, 1);

  // Codex has no answer left.
  const unseen = await meshes.draft({ ...chest, check: true });
  await meshes.wait();
  assert.equal(asset(unseen.id).error, undefined);
  assert.match(asset(unseen.id).takes.finish[0].warnings[0], /Nothing checked this/);
});

test('generate.llm-walk: a gait keeps the speed its feet are made for', async t => {
  const { directory, meshes, pack, packs } = fixture(t);
  buildingClaude(t, directory, [{ code: 'Walk' }]);
  await meshes.draft({ ...chest, kind: 'creature', triangles: 40000, auto: true, pack: pack.pack });
  await meshes.wait();
  const [{ saved: [{ path }] }] = meshes.drafts().drafts;
  const { clips } = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${path}.json`), 'utf8'));
  assert.deepEqual(clips, { Walk: { frames: 24, metres_per_second: 0.7 } });
});

test('generate.llm-animate: animations are added without touching the rest, also after it was cut off', async t => {
  const { directory, meshes } = fixture(t);
  const asked = buildingClaude(t, directory, [{ code: 'lamp' }, { code: 'reshaped', clips: 'half', look: [], problem: 'overloaded' }, { code: 'reshaped', clips: 'Walk', look: ['final'] }, { code: 'later' }]);
  const { id } = await meshes.draft(chest);
  await meshes.wait();
  const asset = () => meshes.drafts().drafts[0];
  await meshes.draft({ action: 'animate', id, change: 'Make it walk' });
  await meshes.wait();
  assert.match(asset().error.message, /overloaded/);
  await meshes.draft({ action: 'retry', id });
  await meshes.wait();
  assert.equal(asset().error, undefined);
  assert.deepEqual([asked()[2].found, asked()[2].foundClips], ['lamp', 'half']);
  assert.match(asked()[2].prompt, /Write clips\.py instead[\s\S]*Make it walk/);
  const [first, second] = asset().takes.finish;
  assert.deepEqual([first.review, first.clips, second.clips], [undefined, undefined, ['Walk']]);
  // The next change starts from both, and from the asset as it was.
  await meshes.draft({ action: 'fix', id, change: 'Bigger' });
  await meshes.wait();
  assert.match(asked()[3].found, /^lamp[\s\S]*Walk/);
  assert.doesNotMatch(asked()[3].found, /reshaped/);
});

test('generate.creature-animate: a language model adds animations to a creature the app rigged, from the same start each time', async t => {
  const { directory, meshes, pack, packs } = fixture(t);
  const asked = buildingClaude(t, directory, [{ clips: 'Open' }, { clips: 'Walk' }]);
  const { id } = await meshes.draft({ action: 'new', kind: 'creature', prompt: 'a gaunt wolf', size: 1.6, imageModel: 'flux2', build: 'wolf', auto: true });
  await meshes.wait();
  const asset = () => meshes.drafts().drafts[0];
  const animate = { action: 'animate', id, change: 'It opens its mouth' };
  await assert.rejects(meshes.draft(animate), /Choose the language model/);
  const llm = 'claude:claude-opus-5-6:medium';
  await meshes.draft({ ...animate, llm });
  await meshes.wait();
  await meshes.draft({ ...animate, change: 'It limps', llm });
  await meshes.wait();
  assert.equal(asset().error, undefined);
  const [plain, opens, limps] = asset().takes.finish;
  assert.deepEqual([opens.clips, limps.clips, limps.changes], [['Idle', 'Walk', 'Open'], ['Idle', 'Walk'], ['It opens its mouth', 'It limps']]);
  assert.deepEqual([opens.from, opens.build, opens.files.master, opens.animated.rigged, limps.animated.rigged], [plain.from, 'wolf', plain.files.master, plain.files.glb, plain.files.glb]);
  assert.match(asked()[0].prompt, /bones\.txt/);
  assert.match(asked()[1].found, /creature\.glb[\s\S]*Open/);
  // A gait it changed has the speed of the new one.
  assert.deepEqual(limps.built.clips.Walk, { frames: 24, metres_per_second: 0.7 });

  await meshes.draft({ action: 'save', id, pack: pack.pack });
  await meshes.wait();
  const { path } = asset().saved[0];
  const saved = JSON.parse(readFileSync(join(packs.target(pack.pack).directory, `${path}.json`), 'utf8'));
  assert.deepEqual([saved.animatedBy, saved.llm], [llm, undefined]);
  assert.match(saved.credit, /CC BY 4\.0/);
  meshes.master({ action: 'export', pack: pack.pack, path, triangles: 30000 });
  await meshes.wait();
  assert.match(meshes.list().jobs[0].error, /would lose/);
});

test('generate.llm-parallel: several are written at once, and the rest wait their turn', async () => {
  const add = onlineQueue(2);
  const events = [];
  const gates = [0, 1, 2].map(() => Promise.withResolvers());
  const works = gates.map(({ promise }, i) => add(async () => { events.push(i); await promise; if (!i) throw new Error('broke'); }).catch(error => error.message));
  await new Promise(setImmediate);
  assert.deepEqual(events, [0, 1]);
  gates[0].resolve();
  assert.equal(await works[0], 'broke');
  await new Promise(setImmediate);
  assert.deepEqual(events, [0, 1, 2]);
  gates.forEach(({ resolve }) => resolve());
  await Promise.all(works);
});

const noSandbox = process.platform !== 'linux' || spawnSync('bwrap', ['--unshare-all', '--ro-bind', '/', '/', 'true']).status !== 0;
test('generate.llm-sandbox: its code reaches only its own folder and no network', { skip: noSandbox && 'needs bubblewrap' }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'supplydrop-sandbox-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const work = join(directory, 'work');
  mkdirSync(join(directory, 'models'));
  mkdirSync(work);
  writeFileSync(join(directory, 'secret'), 'secret');
  writeFileSync(join(directory, 'models', 'blender'), `#!/bin/sh
cat ${directory}/secret; ls ${homedir()}; touch ${directory}/models/new; cat /proc/net/dev | grep -v lo: | grep :
echo made > made`, { mode: 0o755 });
  const [program, args] = await modelHost(join(directory, 'models')).sandboxedBlender(work);
  assert.equal(execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), '');
  assert.equal(readFileSync(join(work, 'made'), 'utf8'), 'made\n');
  assert.deepEqual(readdirSync(join(directory, 'models')), ['blender']);
});

test('parseAgentUsage extracts Claude and Codex token counts', () => {
  assert.deepEqual(
    parseAgentUsage('claude', {
      type: 'result',
      usage: { input_tokens: 1200, output_tokens: 450, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500 },
    }),
    { input: 1200, output: 450, cached: 8500 },
  );
  assert.deepEqual(
    parseAgentUsage('codex', {
      type: 'turn.completed',
      usage: { input_tokens: 3400, cached_input_tokens: 2100, output_tokens: 610 },
    }),
    { input: 3400, output: 610, cached: 2100 },
  );
  assert.equal(parseAgentUsage('claude', { type: 'result' }), undefined);
});

test('modelHints keeps flagship models uncluttered and adds targeted guardrails for lighter models', () => {
  assert.deepEqual(modelHints('claude-opus-5-6').lines, []);
  const gemini = modelHints('gemini-4-neon');
  assert.ok(gemini.keys.includes('gemini'));
  assert.ok(gemini.lines.some(line => line.includes('paired hinge axes')));
});

test('buildPrompt includes brief, gotchas playbook, optional hints, and explicit context list', () => {
  const opus = buildPrompt({ request: 'A swamp toad', model: 'claude-opus-5-6', reference: '/tmp/toad.png' });
  assert.ok(opus.prompt.includes('Blender Asset Playbook'));
  assert.ok(opus.prompt.includes('A swamp toad'));
  assert.ok(!opus.prompt.includes('Additional checks for this model'));
  assert.deepEqual(
    opus.context.map(item => item.source),
    ['mesh/llm/brief.md', 'mesh/llm/gotchas.md', 'toad.png'],
  );

  const neon = buildPrompt({ request: 'A censer scarab', model: 'gemini-4-neon' });
  assert.ok(neon.prompt.includes('Additional checks for this model'));
  assert.ok(neon.context.some(item => item.source === 'mesh/llm/hints.json'));
});

test('assetRequest asks creatures for Idle, Walk, Attack, and one characteristic bonus clip', () => {
  const text = assetRequest({ kind: 'creature', prompt: 'A censer scarab', triangles: 40000 });
  assert.ok(text.includes('`Idle`'));
  assert.ok(text.includes('`Walk`'));
  assert.ok(text.includes('`Attack`'));
  assert.ok(text.includes('characteristic bonus clip'));
});
