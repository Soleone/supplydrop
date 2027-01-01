import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { agreed, hardParts, judgeMesh, judgePictures } from '../src/checks.js';

test('generate.hands: of the pictures that passed, one with a wrong hand is refused and the next one picked, unless all have one', async () => {
  const picture = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'grey' } }).png().toBuffer();
  const shown = [];
  const decide = async (question, schema, images) => {
    shown.push(images.length);
    if (schema.properties.pick) return { pictures: [true, false, true].map((usable, i) => ({ image: i + 1, shows: '', usable, reason: 'whole' })), pick: 1, redraw: '', glows: false };
    return { hands: images.map((_, i) => ({ image: i + 1, tips: [], hidden: 0, natural: i !== 1, problem: i === 1 ? 'six fingers' : '' })) };
  };
  const pictures = [picture, picture, picture];
  const { verdicts, pick } = await judgePictures(decide, { kind: 'creature', prompt: 'a naga', build: 'naga' }, pictures);
  assert.deepEqual(shown, [3, 4]);
  assert.deepEqual(verdicts.map(({ usable }) => usable), [false, false, true]);
  assert.equal(verdicts[0].reason, 'A hand is wrong: six fingers');
  assert.equal(pick, 2);
  const allWrong = async (question, schema, images) => schema.properties.pick
    ? { pictures: [1, 2, 3].map(image => ({ image, shows: '', usable: true, reason: 'whole' })), pick: 2, redraw: '', glows: false }
    : { hands: images.map((_, i) => ({ image: i + 1, tips: [], hidden: 0, natural: false, problem: 'six fingers' })) };
  assert.equal((await judgePictures(allWrong, { kind: 'creature', prompt: 'a naga', build: 'naga' }, pictures)).pick, 1);
  shown.length = 0;
  assert.equal((await judgePictures(decide, { kind: 'creature', prompt: 'a wolf', build: 'wolf' }, pictures)).pick, 0);
  assert.deepEqual(shown, [3]);
  shown.length = 0;
  assert.equal((await judgePictures(decide, { kind: 'character', prompt: 'a mechanic' }, pictures)).pick, 2);
  assert.deepEqual(shown, [3, 4]);
  shown.length = 0;
  assert.equal((await judgePictures(decide, { kind: 'character', prompt: 'a mechanic', assembly: 'metahuman-garment' }, pictures)).pick, 0);
  assert.deepEqual(shown, [3]);
});

const posed = ({ broken, left = {}, grips = true, pupils = 1, headTorn = false } = {}) => ({
  poses: [1, 2, 3, 4].map(pose => ({ pose, sides: '', joints: '', broken: pose === broken, problem: pose === broken ? 'the tunic is a wing' : '' })),
  hands: ['left', 'right'].map(hand => ({ hand, fingers: 'curled in', closed: true, torn: false, problem: '', ...(hand === 'left' && left) })),
  grips, drawnFace: { eyes: 1, pupils: 1, mouths: 1 }, face: { eyes: 1, pupils, mouths: 1 }, headTorn, headProblem: headTorn ? 'a hole in the brow' : '',
});

test('generate.check: a creature is picked by how well its body can move, before how fine it looks', async () => {
  const fields = {};
  const decide = async (question, schema, images) => {
    fields[/one game (\w+)/.exec(question)[1]] = Object.keys(schema.properties);
    return { pictures: images.map((_, i) => ({ image: i + 1, usable: true, reason: '' })), pick: 2, redraw: '', glows: false };
  };
  const pictures = await Promise.all([1, 2].map(() => sharp({ create: { width: 64, height: 64, channels: 3, background: 'grey' } }).png().toBuffer()));
  assert.equal((await judgePictures(decide, { kind: 'creature', prompt: 'a snail', build: 'crawler' }, pictures)).pick, 1);
  await judgePictures(decide, { kind: 'prop', prompt: 'a mug' }, pictures);
  assert.ok(fields.creature.includes('moves') && fields.creature.includes('compared') && !fields.prop.includes('moves'));
});

test('generate.check: a character that looks right standing is refused for what breaks in its test poses', async () => {
  const sheet = (width, height) => sharp({ create: { width, height, channels: 3, background: 'grey' } }).png().toBuffer();
  const [drawing, preview, poses] = await Promise.all([sheet(64, 64), sheet(1024, 1024), sheet(2048, 2048)]);
  const judge = async (answer, stiff = []) => {
    const sizes = [];
    const decide = async (question, schema, images) => {
      if (!schema.properties.poses) return { usable: true, reason: 'fine', colors: 'paler' };
      for (const image of images) { const { width, height } = await sharp(image).metadata(); sizes.push(`${width}x${height}`); }
      return answer;
    };
    const { usable, reason, colors } = await judgeMesh(decide, { kind: 'character', prompt: 'a giant' }, drawing, preview, answer && { sheet: poses, stiff });
    assert.equal(colors, 'paler');
    assert.deepEqual(sizes, answer ? ['64x64', ...Array(4).fill('2048x512')] : []);
    return [usable, reason];
  };
  assert.deepEqual(await judge(), [true, 'fine']);
  assert.deepEqual(await judge(posed()), [true, 'fine']);
  assert.deepEqual(await judge(posed({ broken: 3 })), [false, 'In the pose "arms raised": the tunic is a wing']);
  assert.deepEqual(await judge(posed({ left: { closed: false, problem: 'it stays open' } })), [false, "Its left hand doesn't make a fist: it stays open"]);
  assert.equal((await judge(posed(), ['right']))[0], false, 'what was measured counts');
  assert.equal((await judge(posed({ left: { closed: false }, grips: false }), ['left']))[0], true, 'claws need no fist');
  assert.deepEqual(await judge(posed({ pupils: 2 })), [false, 'Its face has 2 pupils, drawn with 1']);
  assert.deepEqual(await judge(posed({ headTorn: true })), [false, 'Its head is broken: a hole in the brow']);
});

test('generate.hard: a patch is hard when most answers say so, whatever they call its part', async () => {
  const chest = { name: 'chest', patches: [1, 2, 3], hingedOn: '' };
  const lid = { name: 'lid', patches: [4, 5], hingedOn: 'chest' };
  const parts = agreed([[{ ...chest, patches: [1, 2, 3, 9] }, lid], [{ ...lid, name: 'top', hingedOn: 'box', patches: [4, 5, 6] }, { ...chest, name: 'box' }], [chest, { ...lid, patches: [4, 5, 6] }]], 9);
  assert.deepEqual(parts, [{ name: 'chest', patches: [1, 2, 3] }, { name: 'lid', patches: [4, 5, 6], hingedOn: 'chest' }]);
  assert.deepEqual(agreed([[], [chest], []], 9), []);
  const answers = [new Error('busy'), { body: '', faces: 'back', parts: [chest], skull: [7], metal: [], shiny: [4] }, new Error('busy')];
  const decide = async () => { const answer = answers.shift(); if (answer instanceof Error) throw answer; return answer; };
  assert.deepEqual(await hardParts(decide, 'a chest', Buffer.alloc(0), [], 9), { parts: [{ name: 'chest', patches: [1, 2, 3] }], faces: 'back', skull: [7], metal: [], shiny: [4] });
  await assert.rejects(hardParts(async () => { throw new Error('busy'); }, 'a chest', Buffer.alloc(0), [], 9), /busy/);
});
