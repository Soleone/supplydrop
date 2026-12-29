import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCatalog } from '../src/catalog.js';
import { factoryBlueprints, factoryPrompt } from '../src/factory-blueprints.js';
import { addProject } from '../src/fetch.js';

test('factoryBlueprints lists GPU generation blueprints and upgrades Project to single select with >=2 projects', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-factory-'));
  const db = openCatalog(join(dir, 'catalog.sqlite'));
  try {
    const initial = factoryBlueprints(db, false);
    assert.deepEqual(
      initial.map((blueprint) => blueprint.name),
      ['generate-prop', 'generate-character', 'generate-creature', 'generate-motion', 'generate-sound'],
    );
    const creature = initial.find((blueprint) => blueprint.name === 'generate-creature');
    assert.deepEqual(creature.needs, ['gpu']);
    assert.equal(creature.parameters.find((param) => param.label === 'Project').kind, 'text');

    const pirates = join(dir, 'Pirates.uproject');
    const dungeon = join(dir, 'Dungeon.uproject');
    writeFileSync(pirates, '{}');
    writeFileSync(dungeon, '{}');
    addProject(db, pirates);
    addProject(db, dungeon);
    const withProjects = factoryBlueprints(db, false);
    const projectParam = withProjects
      .find((blueprint) => blueprint.name === 'generate-creature')
      .parameters.find((param) => param.label === 'Project');
    assert.equal(projectParam.kind, 'single');
    assert.deepEqual(projectParam.options.sort(), ['Dungeon', 'Pirates']);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('factoryPrompt builds supplydrop CLI and HTTP instructions with parameters', () => {
  const prompt = factoryPrompt(
    {
      blueprint: 'generate-creature',
      parameters: { Description: ['moss golem'], Project: ['Dungeon'], Style: ['stylized'] },
    },
    'http://127.0.0.1:4317',
  );
  assert.match(prompt, /supplydrop draft new "moss golem" --kind creature --auto --server 4317/);
  assert.match(prompt, /--project "Dungeon"/);
  assert.match(prompt, /--style "stylized"/);

  const motion = factoryPrompt(
    { blueprint: 'generate-motion', parameters: { Description: ['slow heavy walk'], Duration: ['6'] } },
    'http://127.0.0.1:4317',
  );
  assert.match(motion, /supplydrop generate motion "slow heavy walk" --server 4317 --duration "6"/);

  const sound = factoryPrompt(
    { blueprint: 'generate-sound', parameters: { Description: ['wooden door creak'] } },
    'http://127.0.0.1:4317',
  );
  assert.match(sound, /POST http:\/\/127\.0\.0\.1:4317\/api\/generate/);
});
