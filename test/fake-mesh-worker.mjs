// Stands in for mesh/make.py serve: same commands, steps and JSON lines, tiny files instead of models.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const png = color => sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer();
let loaded;
const openEdges = {};
function load(name) {
  if (loaded === name) return;
  if (loaded) console.log('model: off');
  console.log(`model: loading ${name}`);
  loaded = name;
  console.log(`model: ready ${name}`);
}

async function scene() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const position = doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const prim = doc.createPrimitive().setAttribute('POSITION', position).setMaterial(doc.createMaterial('M_fake'));
  doc.createScene().addChild(doc.createNode('fake').setMesh(doc.createMesh().addPrimitive(prim)));
  return new NodeIO().writeBinary(doc);
}

async function motion(out, options) {
  load('kimodo');
  if (options.includes('--prompt=wait')) { console.log('step: Waiting'); await new Promise(() => {}); }
  if (options.includes('--prompt=Loop') !== options.includes('--loop')) throw new Error('Expected --loop only for a loop');
  if (options.includes('--prompt=fail')) throw new Error('Fake motion failure');
  const doc = new Document();
  const buffer = doc.createBuffer();
  const [root, ...bones] = ['root', 'pelvis', 'spine_05', 'head', 'hand_l', 'hand_r', 'ball_l', 'ball_r'].map(name => doc.createNode(name));
  const skin = doc.createSkin().addJoint(root);
  for (const bone of bones) { skin.addJoint(bone); root.addChild(bone); }
  doc.createScene().addChild(root).addChild(doc.createNode('Body').setSkin(skin));
  const sampler = doc.createAnimationSampler().setInput(doc.createAccessor().setArray(new Float32Array([0, 1])).setBuffer(buffer))
    .setOutput(doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 0, 0, 1])).setBuffer(buffer));
  doc.createAnimation('0').addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(root).setTargetPath('translation').setSampler(sampler));
  mkdirSync(out, { recursive: true });
  const option = name => Number(options[options.indexOf(name) + 1]);
  console.log('phase: generate');
  for (let i = 0; i < option('--takes'); i++) {
    if (i && options.includes('--prompt=wait after one')) { console.log('step: Waiting'); await new Promise(() => {}); }
    const glb = join(out, `${i}.glb`);
    writeFileSync(glb, await new NodeIO().writeBinary(doc));
    console.log(JSON.stringify({ seed: option('--seed') + i, warnings: i ? ['Barely moves.'] : [], glb }));
  }
  console.log('phase: fit');
}

async function execute([step, kind, out, ...rest]) {
  if (step === 'load') return load(kind);
  if (step === 'tentacles') {
    const dir = kind;
    writeFileSync(join(dir, 'rigged.glb'), await scene());
    writeFileSync(join(dir, 'rigged.fbx'), 'fbx');
    writeFileSync(join(dir, 'rigged-preview.png'), await png('#803040'));
    return console.log(JSON.stringify({ triangles: 1, clips: { Idle: { frames: 97 }, Reach: { frames: 61 } } }));
  }
  if (step === 'motion') return motion(kind, rest);
  if (step === 'figure') { JSON.parse(out); return writeFileSync(kind, await png('#b0b0b0')); }
  if (step === 'cutout') {
    console.log('step: Cutting out the reference');
    mkdirSync(dirname(out), { recursive: true });
    return writeFileSync(out, await png('#805040'));
  }
  if (step === 'mesh') {
    load(rest.includes('--model') ? rest[rest.indexOf('--model') + 1] : 'trellis2');
    console.log('step: Building the mesh');
    const [stem] = rest;
    mkdirSync(dirname(stem), { recursive: true });
    writeFileSync(`${stem}.glb`, await scene());
    // Set to the open edges of each mesh in turn, like "40,12,90".
    if (!(stem in openEdges)) {
      const [next = '0', ...later] = (process.env.FAKE_OPEN_EDGES ?? '').split(',').filter(Boolean);
      process.env.FAKE_OPEN_EDGES = later.join();
      openEdges[stem] = Number(next);
    }
    const painted = rest[rest.indexOf('--paint-of') + 1];
    if (rest.includes('--paint-of') && existsSync(`${painted}-heads`)) cpSync(`${painted}-heads`, `${stem}-heads`, { recursive: true });
    const change = rest.indexOf('--change-of');
    if (change > 0) { readFileSync(`${rest[change + 1]}.glb`); readFileSync(rest[rest.indexOf('--was') + 1]); }
    if (rest.includes('--view')) { readFileSync(rest[rest.indexOf('--side') + 1]); JSON.parse(rest[rest.indexOf('--view') + 1]); }
    const after = name => rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined;
    if (rest.includes('--heads')) {
      mkdirSync(`${stem}-heads`);
      for (const name of ['picture', 0, 1, 2, 3, 4, 5, 6, 7]) writeFileSync(join(`${stem}-heads`, `${name}.png`), await png('#c09070'));
    }
    // A radius of 8 stands for a marked head.
    const radius = change > 0 && JSON.parse(after('--marks'))[0][3];
    const headChanged = radius === 8;
    return console.log(JSON.stringify({ open_edges: openEdges[stem], ...(change > 0 && { grew: radius === 6 ? 1.5 : 1 }), ...(!headChanged && (after('--head') || rest.includes('--heads')) && { head: Number(after('--head') ?? 2) }) }));
  }
  if (step === 'place') {
    const [marks, picture, marked] = rest;
    for (const file of [kind, `${out}.glb`, picture]) readFileSync(file);
    if (JSON.parse(marks)[0][3] === 9) throw new Error("The picture doesn't show the marked spot");
    // A radius of 7 stands for a spot on its back, and one of 6 for one at the edge of the picture.
    const radius = JSON.parse(marks)[0][3];
    if ([6, 7].includes(radius)) {
      for (const name of ['side', 'was']) writeFileSync(marked.replace('-marked', `-${name}`), await png('#706050'));
      console.log(JSON.stringify({ view: radius === 7 ? [3.1, 0.2, 0.3] : null, ...(radius === 6 && { border: 0.2 }) }));
    }
    return writeFileSync(marked, await png('#ff0000'));
  }
  if (step === 'touch') {
    readFileSync(`${out}.glb`);
    const [stem, , marks] = rest;
    const radius = JSON.parse(marks)[0][3];
    if (radius === 9) throw new Error('That would remove most of the mesh. Mark a smaller spot.');
    console.log('step: Touching it up');
    writeFileSync(`${stem}.glb`, await scene());
    // A radius of 6 stands for what sticks out: half as long again when it is changed, and as it was once removed.
    return console.log(JSON.stringify({ grew: radius === 6 ? 0.6667 : 1 }));
  }
  if (step === 'patches') {
    for (const i of [1, 2, 3, 4]) writeFileSync(`${kind}.patches-${i}.png`, await png('#806040'));
    return console.log(JSON.stringify({ patches: 9 }));
  }
  mkdirSync(out, { recursive: true });
  if (step === 'images') {
    const [description] = rest;
    if (rest.includes('--examples')) readFileSync(rest[rest.indexOf('--examples') + 1]);
    if (rest.includes('--over')) { readFileSync(rest[rest.indexOf('--over') + 1]); console.log(`step: ${description}`); }
    if (rest.includes('--marked')) { readFileSync(rest[rest.indexOf('--marked') + 1]); if (!description.startsWith('Change this close-up')) throw new Error('Expected the wording for a close-up'); }
    if (/(^|into )wait\./.test(description)) { console.log('step: Waiting'); await new Promise(() => {}); }
    if (description.includes('tell.')) throw new Error(description);
    if (/(^|into )fail\./.test(description)) throw new Error('Fake model failure');
    const takes = Number(rest[rest.indexOf('--takes') + 1]);
    console.log('step: Drawing images');
    for (let i = 0; i < takes; i++) {
      console.log(`phase: image ${i + 1}`);
      if (i && /(^|into )wait after one\./.test(description)) { console.log('step: Waiting'); await new Promise(() => {}); }
      const image = join(out, `fake-${i}.png`);
      const bytes = await png('#806040');
      writeFileSync(image, bytes);
      writeFileSync(join(out, `fake-${i}.json`), JSON.stringify({ model: 'black-forest-labs/FLUX.2-klein-4B',
        seed: i, sha256: createHash('sha256').update(bytes).digest('hex') }));
      console.log(JSON.stringify({ image }));
    }
  } else {
    const [image] = rest;
    if (rest.includes('--underside=fail')) throw new Error('Fake finish failure');
    console.log('step: Building the game mesh');
    const low = join(out, 'fake_5000');
    writeFileSync(`${low}.glb`, process.env.FAKE_INVALID_GLB ? 'invalid' : await scene());
    writeFileSync(`${low}.fbx`, 'fbx');
    writeFileSync(`${low}-preview.png`, await sharp(await png('#404040')).resize(Number(process.env.FAKE_PREVIEW_SIZE ?? 8)).png().toBuffer());
    const result = { kind, delivery: { triangles: 1, seed: 42, warnings: ['Test warning'] }, image: join(out, basename(image)), open_edges: 3,
      glb: `${low}.glb`, preview: `${low}-preview.png`, fbx: `${low}.fbx` };
    const option = name => rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined;
    result.delivery.requestedTriangles = Number(option('--triangles') ?? (kind === 'character' ? 30000 : 5000));
    result.delivery.route = 'grid';
    result.palette = ['#202020', '#40e0d0'];
    result.delivery.underside = rest.find(value => String(value).startsWith('--underside='))?.slice(12);
    if (option('--glow')) result.delivery.glow = { strength: Number(option('--glow')), colors: rest.includes('--glow-colors') ? rest.slice(rest.indexOf('--glow-colors') + 1) : ['#40e0d0'] };
    if (rest.includes('--opens')) {
      const given = name => rest.find(value => String(value).startsWith(`--${name}=`))?.slice(name.length + 3);
      result.delivery.opens = { seam: Number(given('seam') ?? 0.62), front: given('front') ?? 'x', hinge: { point: [0, 0.4, 0.42] } };
    }
    if (step === 'finish') {
      result.master = join(out, 'winner.master');
      writeFileSync(result.master, 'winning master');
    }
    if (step === 'export') {
      result.delivery.requestedTriangles = Number(rest[1]);
      result.delivery.route = rest[2];
      writeFileSync(result.fbx, `export ${rest[1]} ${rest[2]}`);
    }
    if (kind === 'creature') {
      const hard = rest.find(value => String(value).startsWith('--hard='));
      if (hard) result.delivery.hard = JSON.parse(hard.slice(7)).parts.map(({ name }) => name).join();
      result.clips = { Idle: { frames: 82, metres_per_second: 0 }, Walk: { frames: 24, metres_per_second: 0.8 } };
      if (step === 'finish') {
        result.poses = join(out, 'moves.png');
        result.travel = { Idle: 0.01, Walk: 0.2, Attack: 0.4, Death: 0.8 };
        writeFileSync(result.poses, await sharp(await png('#505050')).resize(64).png().toBuffer());
      }
      result.delivery.build = option('--build');
      result.delivery.heads = Number(option('--heads') ?? 1);
      const parts = rest.indexOf('--parts') + 1;
      if (parts) result.delivery.parts = rest.slice(parts).slice(0, rest.slice(parts).findIndex(value => value.startsWith('--')) >>> 0);
    }
    if (kind === 'character') {
      result.reference_detail = false;
      result.pose = { forearm_cm: 0.8, max_stretch_mm: 31, stretched_edges: 16, stiff_hands: [] };
      result.rig = join(out, 'rig.json');
      result.poses = join(out, 'poses.png');
      writeFileSync(result.poses, await sharp(await png('#505050')).resize(64).png().toBuffer());
      writeFileSync(result.rig, JSON.stringify({ span_ratio: 1.01, limb_offset_cm: { lowerarm_l: 0.8 } }));
    }
    console.log(JSON.stringify(result));
  }
}

// With a folder it stands in for Blender in its sandbox, which only a language model's build starts.
if (process.argv[2]) {
  const [folder, ...args] = process.argv.slice(2);
  const file = name => join(folder, name);
  if (args.includes('to_fbx.py')) writeFileSync(file(`${args.at(-1)}.fbx`), 'fbx');
  else if (args.includes('check.py')) {
    const mode = args[args.indexOf('--') + 2];
    const clips = existsSync(file('clips.py')) ? readFileSync(file('clips.py'), 'utf8') : '';
    const code = (existsSync(file('creature.glb')) ? '' : readFileSync(file('build.py'), 'utf8')) + clips;
    if (code.includes('broken')) { console.error('NameError: broken'); process.exit(1); }
    const report = { triangles: 5200, size_m: [0.8, 0.6, 0.5], clips: code.includes('Open') ? { Open: { frames: [1, 25] } } : code.includes('Walk') ? { Walk: { frames: [1, 25], metres_per_second: 0.7 } } : {}, glows: false, ...(existsSync(file('creature.glb')) && { unchanged_clips: ['Idle', 'Walk'].filter(name => !code.includes(name)) }) };
    writeFileSync(file(`${mode}.png`), await sharp(await png('#404040')).resize(64).composite([{ input: await png('#a08040'), left: 44, top: 44 }]).png().toBuffer());
    if (mode === 'final') {
      writeFileSync(file('asset.glb'), await scene());
      writeFileSync(file('report.json'), JSON.stringify(report));
    }
    console.log(`REPORT ${JSON.stringify(report)}`);
  }
  process.exit();
}

process.stdin.on('end', () => process.exit());
for await (const line of createInterface({ input: process.stdin })) {
  const end = await execute(JSON.parse(line)).then(() => null, error => error.message);
  console.log(JSON.stringify({ end }));
}
