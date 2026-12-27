import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { ingest, openCatalog, packs, renderTargets, saveRenders, scene, search } from '../src/catalog.js';
import { record, steps } from '../src/steps.js';
import { addProject, projects } from '../src/fetch.js';
import { fetchJobs } from '../src/fetch-jobs.js';
import { planInteractives, usePlugin } from '../src/game-interactives.js';
import { gameExport, noteStore, takeInteractives } from '../src/interactives.js';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'supplydrop-interactives-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const db = openCatalog(join(root, 'catalog.sqlite'));
  t.after(() => db.close());
  const project = (name, folder, exportedAt, span) => {
    const file = join(root, name, folder, 'Preview', 'catalog.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ pack: 'Interactives', assets: [{ path: '/Interactives/BP_Bridge.BP_Bridge', name: 'BP_Bridge',
      kind: 'interactive', metadata: { description: 'A rope bridge that sags', exportedAt,
        interactive: { type: 'HangingBridge', settings: [{ name: 'Span', type: 'number', value: span }] } } }] }));
    return join(root, name, `${name}.uproject`);
  };
  const span = async () => (await search(db, '', { kind: 'interactive', limit: 5, offset: 0 }, root)).results[0]?.metadata.interactive.settings[0].value;
  return { root, db, project, span };
}

test('a project shows the interactives of its plugins, and the newest version stays', async t => {
  const { root, db, project, span } = setup(t);
  await takeInteractives(db, root, join(root, 'Empty', 'Empty.uproject'));
  assert.equal(await span(), undefined);
  // A game names the plugin's own folder.
  project('Shared', 'Plugins/Interactives', '2026-12-27T10:00:00+00:00', 1000);
  const game = join(root, 'Game', 'Game.uproject');
  mkdirSync(dirname(game));
  writeFileSync(game, JSON.stringify({ AdditionalPluginDirectories: ['../Shared/Plugins'] }));
  await takeInteractives(db, root, game);
  assert.equal(await span(), 1000);
  assert.deepEqual(packs(db).map(({ title }) => title), ['Interactives']);
  await takeInteractives(db, root, project('Newer', 'Plugins/Interactives', '2026-12-27T11:00:00+00:00', 1200));
  assert.equal(await span(), 1200);
  await takeInteractives(db, root, game);
  assert.equal(await span(), 1200);
});

function exportGame(project, assets, pack = 'Game') {
  const file = gameExport(project);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pack, assets }));
}

test('a fresh game export redraws just the changed Blueprint unless its supporting meshes changed', async t => {
  const { root, db } = setup(t);
  const game = join(root, 'Game.uproject');
  const scan = async (hour, span, size = 10) => {
    const assets = ['A', 'B'].map(name => ({ path: '/Game/' + name, name, kind: 'interactive',
      metadata: { exportedAt: `2026-12-27T${hour}:00:00Z`, interactive: { slots: [{ mesh: '/Interactives/Bar.Bar' }], settings: [{ name: 'Span', value: name === 'A' ? span : 800 }] } } }));
    exportGame(game, [...assets, { path: '/Game/Plank', name: 'Plank', kind: 'static-mesh', metadata: { plugin: 'Interactives', sizeCm: [size, 10, 10] } }]);
    await takeInteractives(db, root, game);
  };
  await scan(10, 800);
  const [first, second] = renderTargets(db);
  const render = [{ role: 'render', file: 'bridge.webp', bytes: 6 }];
  writeFileSync(join(root, 'bridge.webp'), 'sample');
  for (const target of [first, second]) {
    assert.ok(saveRenders(db, target, render, true));
    record(db, 'render', target, steps.render.version);
  }
  await scan(11, 900);
  assert.deepEqual(renderTargets(db).map(row => row.path), ['/Game/A']);
  assert.equal(saveRenders(db, first, render, true), false, 'a late render must not replace the new settings');
  const retained = db.prepare('SELECT previewKey, source FROM assets WHERE id = ?').get(second.id);
  assert.equal(retained.previewKey, 'bridge.webp');
  assert.equal(JSON.parse(retained.source).exportedAt, '2026-12-27T11:00:00Z');
  await scan(12, 900, 20);
  assert.deepEqual(renderTargets(db).map(row => row.path), ['/Game/A', '/Game/B']);
  const target = renderTargets(db)[1];
  assert.ok(saveRenders(db, target, render, true));
  record(db, 'render', target, steps.render.version);
  exportGame(game, [
    { path: '/Interactives/Bar.Bar', name: 'Bar', kind: 'static-mesh' },
    { path: '/Interactives/Door.Door', name: 'Door', kind: 'interactive' },
  ], 'Interactives');
  await ingest(db, gameExport(game), root);
  assert.deepEqual(renderTargets(db, { pack: 'Game' }).map(row => row.path), ['/Game/A', '/Game/B']);
});

test('reading a game after its last interactive was removed clears the old preview', async t => {
  const { root, db, span } = setup(t);
  const game = join(root, 'Game.uproject');
  exportGame(game, [{ path: '/Game/BP_Bridge.BP_Bridge', name: 'BP_Bridge', kind: 'interactive',
    metadata: { plugin: 'Interactives', exportedAt: '2026-12-27T10:00:00+00:00', interactive: { settings: [{ value: 800 }] } } }]);
  await takeInteractives(db, root, game);
  assert.equal(await span(), 800);
  exportGame(game, []);
  await takeInteractives(db, root, game);
  assert.equal(await span(), undefined);
});

test('a game export cannot replace another pack, even when the names match', async t => {
  const { root, db } = setup(t);
  const game = join(root, 'Game.uproject');
  const file = join(root, 'catalog.json');
  writeFileSync(file, JSON.stringify({ pack: 'Game', assets: [{ path: '/Game/Rock.Rock', name: 'Rock', kind: 'static-mesh' }] }));
  await ingest(db, file, root);
  exportGame(game, []);
  await assert.rejects(takeInteractives(db, root, game), /Game.*already/);
  assert.equal(db.prepare('SELECT name FROM assets').get().name, 'Rock');
  exportGame(game, [], 'Other');
  await assert.rejects(takeInteractives(db, root, game), /Other.*Game/);
});

test('a mesh with its materials baked in keeps their pictures', async t => {
  const { root, db } = setup(t);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const position = doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const color = doc.createTexture('color').setMimeType('image/png')
    .setImage(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#a63' } }).png().toBuffer());
  const primitive = doc.createPrimitive().setAttribute('POSITION', position).setMaterial(doc.createMaterial('M_Wood').setBaseColorTexture(color));
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
  writeFileSync(join(root, 'door.glb'), await new NodeIO().writeBinary(doc));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ pack: 'Game', assets: [{ path: '/Game/SM_Door.SM_Door', name: 'SM_Door', kind: 'static-mesh',
    media: [{ role: 'model', file: 'door.glb' }], metadata: { embeddedMaterials: true } }] }));
  await ingest(db, join(root, 'catalog.json'), root);
  const glb = readFileSync(join(root, scene(db, 'Game', '/Game/SM_Door.SM_Door', root).model.split('/').at(-1)));
  assert.equal(JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12))).images.length, 1);
});

test('a note keeps its settings and picture until it is done', async t => {
  const { root, db, project } = setup(t);
  await takeInteractives(db, root, project('Game', 'Plugins/Interactives', '2026-12-27T10:00:00+00:00', 1000));
  const on = { pack: 'Interactives', path: '/Interactives/BP_Bridge.BP_Bridge' };
  const notes = noteStore(db);
  assert.deepEqual(notes.list(), []);
  const note = notes.add({ ...on, text: ' Sags too much ', settings: { Span: 1500 }, picture: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.deepEqual([note.name, note.text, note.settings], ['BP_Bridge', 'Sags too much', { Span: 1500 }]);
  assert.equal(readFileSync(note.picture).toString('base64'), 'iVBORw0KGgo=');
  assert.deepEqual(noteStore(db).list(on).map(({ id }) => id), [note.id]);
  assert.throws(() => notes.add({ ...on, text: ' ' }), /Write what/);
  assert.throws(() => notes.add({ ...on, path: '/Game/None', text: 'Hi' }), /No such asset/);
  assert.throws(() => notes.done('../../x'), /No note/);
  notes.done(note.id);
  assert.deepEqual(notes.list(), []);
});

function closedEditor(t, root) {
  writeFileSync(join(root, 'powershell.exe'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  writeFileSync(join(root, 'wslpath'), '#!/bin/sh\necho "D:$2"\n', { mode: 0o755 });
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = root + ':' + path;
}

test('enabling the plugin chooses a matching Unreal version and keeps other plugin directories', { skip: process.platform === 'win32' }, async t => {
  const { root, db } = setup(t);
  closedEditor(t, root);
  const add = (name, engine) => {
    const file = join(root, name, name + '.uproject');
    mkdirSync(join(root, name, 'Plugins/Interactives'), { recursive: true });
    if (name !== 'Target') writeFileSync(join(root, name, 'Plugins/Interactives/Interactives.uplugin'), '{}');
    writeFileSync(file, JSON.stringify({ EngineAssociation: engine, AdditionalPluginDirectories: ['../Existing'] }) + '\r\n');
    addProject(db, file);
    return file;
  };
  const file = add('Target', '5.9');
  add('Earlier', '5.8');
  const before = readFileSync(file, 'utf8');
  await assert.rejects(usePlugin(db, 'Target'), /Unreal 5.9/);
  assert.equal(readFileSync(file, 'utf8'), before);
  add('Matching', '5.9');
  await usePlugin(db, 'Target');
  const text = readFileSync(file, 'utf8');
  assert.ok(text.endsWith('\r\n'));
  assert.deepEqual(JSON.parse(text).AdditionalPluginDirectories, ['../Existing', '../Matching/Plugins']);
  assert.equal(projects(db).find(p => p.name === 'Target').interactives, true);
});

test('an explicitly disabled plugin stays out of scans and saves until re-enabled', async t => {
  const { root, db, project, span } = setup(t);
  const file = project('Game', 'Plugins/Interactives', '2026-12-27T10:00:00+00:00', 1000);
  writeFileSync(join(root, 'Game/Plugins/Interactives/Interactives.uplugin'), '{}');
  writeFileSync(file, JSON.stringify({ EngineAssociation: '5.9', Plugins: [{ Name: 'Interactives', Enabled: false, Optional: true }] }));
  assert.equal(addProject(db, file)[0].interactives, false);
  await takeInteractives(db, root, file);
  assert.equal(await span(), undefined);
  assert.throws(() => planInteractives(db, { project: 'Game', interactives: {} }), /Add the Interactives plugin/);
  if (process.platform === 'win32') return;
  closedEditor(t, root);
  assert.equal((await usePlugin(db, 'Game'))[0].interactives, true);
  const game = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(game.Plugins, [{ Name: 'Interactives', Enabled: true, Optional: true }]);
  assert.equal(game.AdditionalPluginDirectories, undefined);
  await takeInteractives(db, root, file);
  assert.equal(await span(), 1000);
});

test('what was tried is saved in a game that uses the plugin, with a name of its own', async t => {
  const { root, db, project } = setup(t);
  const listed = (name, settings) => {
    const file = join(root, name, `${name}.uproject`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ EngineAssociation: '5.9', ...settings }));
    addProject(db, file);
    return file;
  };
  await assert.rejects(usePlugin(db, (listed('Bare'), 'Bare')), /InteractivesDemo\.uproject/);
  project('Shared', 'Plugins/Interactives', '2026-12-27T10:00:00+00:00', 1000);
  writeFileSync(join(root, 'Shared', 'Plugins', 'Interactives', 'Interactives.uplugin'), '{}');
  const game = listed('Game', { AdditionalPluginDirectories: ['../Shared/Plugins'] });
  assert.deepEqual(projects(db).map(({ name, interactives }) => [name, interactives]), [['Bare', false], ['Game', true]]);
  await assert.rejects(usePlugin(db, 'Game'), /has the Interactives plugin already/);
  await takeInteractives(db, root, game);

  const save = { pack: 'Interactives', path: '/Interactives/BP_Bridge.BP_Bridge', to: '/Game/World/BP_Rope', values: { Span: 1500 } };
  const plan = (change, name = 'Game') => planInteractives(db, { project: name, interactives: { save: { ...save, ...change } } });
  assert.deepEqual([plan().blockers, plan().interactives.save.to], [[], '/Game/World/BP_Rope']);
  assert.throws(() => plan({}, 'Bare'), /Add the Interactives plugin to Bare/);
  assert.throws(() => plan({ to: undefined }), /name of its own/);
  assert.throws(() => plan({ to: '/Game/../BP_Rope' }), /Give a place/);
  assert.throws(() => plan({ path: '/Interactives/BP_None.BP_None' }), /No interactive/);
  mkdirSync(join(root, 'Game', 'Content', 'World'), { recursive: true });
  writeFileSync(join(root, 'Game', 'Content', 'World', 'BP_Rope.uasset'), '');
  assert.throws(() => plan(), /exists already/);
});

test('preview.interactive-read: local Unreal jobs do not require the Fab worker, but copying missing meshes does', async t => {
  const { root, db } = setup(t);
  const jobs = fetchJobs(db, root, null);
  const target = { project: 'Game', interactives: {} };
  // A blocked save reaches the Unreal job without launching an editor.
  const plan = { project: join(root, 'Game.uproject'), packs: [], blockers: ['not writable'], interactives: { name: 'Game' } };
  const job = jobs.enqueue(target, () => plan);
  assert.throws(() => jobs.enqueue(target, () => ({ ...plan, fetch: {} })), /stage-worker/);
  await jobs.shutdown();
  assert.match(job.error, /not writable/);
});
