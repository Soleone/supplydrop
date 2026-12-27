import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { openCatalog, packs, search } from '../src/catalog.js';
import { noteStore, takeInteractives } from '../src/interactives.js';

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
  // A game has the plugin's repo as a submodule, so the plugin is a folder deeper there.
  const game = project('Game', 'Plugins/Interactives/Plugins/Interactives', '2026-12-27T10:00:00+00:00', 1000);
  await takeInteractives(db, root, game);
  assert.equal(await span(), 1000);
  assert.deepEqual(packs(db).map(({ title }) => title), ['Interactives']);
  await takeInteractives(db, root, project('Newer', 'Plugins/Interactives', '2026-12-27T11:00:00+00:00', 1200));
  assert.equal(await span(), 1200);
  await takeInteractives(db, root, game);
  assert.equal(await span(), 1200);
});

test('a demo finds its shared Interactives plugin beside the project', async t => {
  const { root, db, project, span } = setup(t);
  project('Shared', 'Plugins/Interactives', '2026-12-27T10:00:00+00:00', 950);
  const file = join(root, 'Shared', 'Project', 'Demo.uproject');
  mkdirSync(dirname(file));
  writeFileSync(file, JSON.stringify({ AdditionalPluginDirectories: ['../Plugins'] }));
  await takeInteractives(db, root, file);
  assert.equal(await span(), 950);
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
