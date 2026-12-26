import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { useUnrealBones } from '../src/mesh-preview.js';

test('preview.manny: a character keeps the pose it was fitted in, in metres and on Unreal bone axes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'supplydrop-preview-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'character.glb');
  const doc = new Document();
  const buffer = doc.createBuffer();
  const h = Math.SQRT1_2;
  const thigh = doc.createNode('thigh_l').setTranslation([0, 10, 20]);
  const pelvis = doc.createNode('pelvis').setTranslation([0, 96, 2]).setRotation([-h, 0, 0, h]).addChild(thigh);
  const armature = doc.createNode('root').setScale([0.01, 0.01, 0.01]).addChild(pelvis);
  // A joint's inverse bind undoes its place: in centimetres, turned a quarter about X.
  const binds = new Float32Array([100, 0, 0, 0, 0, 0, 100, 0, 0, -100, 0, 0, 0, 2, -96, 1, 100, 0, 0, 0, 0, 0, 100, 0, 0, -100, 0, 0, 0, -8, -116, 1]);
  const skin = doc.createSkin().addJoint(pelvis).addJoint(thigh)
    .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(binds).setBuffer(buffer));
  const corners = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer);
  const mesh = doc.createMesh('Body').addPrimitive(doc.createPrimitive().setAttribute('POSITION', corners));
  armature.addChild(doc.createNode('Body').setMesh(mesh).setSkin(skin));
  doc.createScene().addChild(armature);
  await new NodeIO().write(file, doc);
  const place = joint => joint.getWorldTranslation();
  const before = [pelvis, thigh].map(place);
  await useUnrealBones(file);
  const [fixed] = (await new NodeIO().read(file)).getRoot().listSkins();
  const near = (a, b) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-6, `${a} is not ${b}`));
  fixed.listJoints().forEach((joint, i) => {
    near(place(joint), before[i]);
    const bind = fixed.getInverseBindMatrices().getElement(i, []);
    near(bind.slice(12, 15), before[i].map(value => -value));
    near(joint.getWorldRotation(), [0, 0, 0, 1]);
  });
});

test('generate.tentacles: each example plays and keeps adjacent arms on separate joints', async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (const [form, arms] of Object.entries({ octopus: 8, eldritch: 5, ground: 1, ceiling: 1, jellyfish: 9, tail: 1 })) {
    const root = (await io.read(join(import.meta.dirname, '../web/src/creature-previews', `${form}.glb`))).getRoot();
    const joints = root.listSkins()[0].listJoints();
    const seen = new Set();
    for (const part of root.listMeshes()[0].listPrimitives()) {
      const weights = part.getAttribute('WEIGHTS_0'), ids = part.getAttribute('JOINTS_0');
      for (let i = 0; i < weights.getCount(); i++) {
        const w = weights.getElement(i, []);
        assert.ok(Math.abs(w.reduce((sum, value) => sum + value, 0) - 1) < .001);
        const owners = ids.getElement(i, []).filter((_, k) => w[k] > 0)
          .map(id => /^Arm_(\d+)_/.exec(joints[id].getName())?.[1]).filter(Boolean);
        assert.ok(new Set(owners).size <= 1);
        for (const arm of owners) seen.add(arm);
      }
    }
    assert.equal(seen.size, arms);
    for (const name of ['Idle', 'Lash']) {
      const clip = root.listAnimations().find(clip => clip.getName() === name);
      assert.ok(clip.listChannels().some(track => track.getTargetPath() === 'rotation' && track.getSampler().getInput().getCount() > 2));
    }
  }
});
