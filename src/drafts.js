import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import sharp from 'sharp';
import { imageModels, meshModels } from './generation-models.js';
import { pivots, validSize } from './checks.js';
import { meshSizeCm } from './mesh-size.js';
import { triangleLimits } from './mesh-master.js';
import { assetRequest, llmOf } from './llm-builder.js';
import { creatureParts, defaultStyle, imageAspects, isGarment } from './openai-images.js';
import { approvedDirection } from './direction.js';

// An asset on its way to a pack is a folder: draft.json and every take of every step. Each take names the take it was
// made from, so picking an earlier one brings back what was already made from it, and only the rest runs again.
export const steps = ['image', 'cutout', 'mesh', 'finish'];
// A language model that writes Blender code makes the game mesh right away.
export const stepsFor = ({ kind, settings }) => kind === 'image' ? ['image'] : settings.llm ? ['finish'] : steps;
// These two need someone's eye. The others follow from them.
const stops = ['image', 'mesh'];
const referenceName = 'reference.png';
// How many heads mesh_trellis.py builds from a close-up.
const headChoices = 8;
const seeds = [42, 1, 2, 3, 4, 5];
const uuid = /^[a-f0-9-]{36}$/;
// Until someone picks the colors, the brightest parts glow.
const glowStrength = [0.1, 100];
const lidSeam = [0.2, 0.95];
// Edges with a face on one side only are holes or ragged rims. More of them than this can be seen: most meshes have none,
// and a dense one has some in its creases.
const ragged = triangles => triangles >= 20000 ? 60 : 10;
const mostBuilds = 3;
const humanAssemblies = ['freeform', 'metahuman-garment'];
// What a creature can be built like, and the body that goes with it: how it is drawn, rigged and animated.
// mesh/make.py knows the proportions. The last four are no animals but ways to get around, for a creature of any shape.
export const creatureBuilds = { wolf: 'hanging', lion: 'hanging', bear: 'bear', horse: 'hanging', deer: 'legs', bull: 'bull', boar: 'heavy', badger: 'heavy', rat: 'legs', lizard: 'lizard', snake: 'snake', spider: 'spider', scorpion: 'scorpion', crab: 'crab', ant: 'ant', beetle: 'beetle', wasp: 'wasp', dragonfly: 'dragonfly', moth: 'moth', bird: 'bird', bat: 'bat', wyvern: 'wyvern', pterosaur: 'pterosaur', shark: 'shark', fish: 'fish', dolphin: 'dolphin', whale: 'whale', griffin: 'griffin', pegasus: 'pegasus', dragon: 'dragon', raptor: 'raptor', rex: 'rex', ostrich: 'ostrich', triceratops: 'triceratops', stegosaurus: 'stegosaurus', ankylosaurus: 'ankylosaurus', sauropod: 'sauropod', hydra: 'hydra', centaur: 'centaur', naga: 'naga', arachne: 'arachne', satyr: 'satyr', minotaur: 'minotaur', werewolf: 'werewolf', walker: 'any', crawler: 'any', swimmer: 'any', flyer: 'winged' };
export const anyShape = build => ['any', 'winged'].includes(creatureBuilds[build]);
// The bodies that can have parts of other animals, and where. The rest have wings or moves of their own.
const anywhere = ['head', 'back', 'tail'];
export const partPlaces = { legs: anywhere, hanging: anywhere, heavy: anywhere, bear: anywhere, bull: anywhere, satyr: ['back'], minotaur: ['back'], werewolf: ['back'] };
export const buildsWith = place => Object.keys(creatureBuilds).filter(name => partPlaces[creatureBuilds[name]]?.includes(place)).join(', ');
// How heavy a creature of any shape moves. Auto goes by its size.
export const weights = ['auto', 'light', 'normal', 'heavy'];
export const partNames = Object.keys(creatureParts);
export function checkParts(build, parts) {
  if (!Array.isArray(parts) || parts.some(part => !partNames.includes(part))) throw new Error(`Choose its parts: ${partNames.join(', ')}`);
  for (const { place, name } of parts.map(part => creatureParts[part])) {
    if (!partPlaces[creatureBuilds[build]]?.includes(place)) throw new Error(`Only these can have ${name}: ${buildsWith(place)}`);
  }
  if (new Set(parts.map(part => creatureParts[part].place)).size < parts.length) throw new Error('Choose one kind of wings, tail and horns');
}
const sameParts = (a = [], b = []) => [...a].sort().join() === [...b].sort().join();
// A creature is drawn with one head. More are copied from it when the game mesh is made, which takes a neck.
export const headCounts = [1, 2, 3, 5];
export const halfHuman = ['centaur', 'naga', 'arachne', 'satyr', 'minotaur', 'werewolf'];
// A character's head, like a half-human's, is too small a part of the mesh for a face. An outfit has no head, and a rough mesh is only for a look.
export const headFrom = ({ kind, skinOf, settings: { assembly, build, quality } }) => skinOf ? undefined
  : halfHuman.includes(build) ? (build === 'werewolf' ? undefined : build)
  : kind === 'character' && quality === 'standard' && !isGarment({ kind, assembly }) ? 'character' : undefined;
// A mesh that got another of its heads shares everything else with the one the heads were built for.
const bodyOf = ({ id, headOf }) => headOf ?? id;
export const oneHeaded = ['spider', 'scorpion', 'crab', 'ant', 'beetle', 'wasp', 'dragonfly', 'moth', 'any', 'winged', ...halfHuman];
// The bodies whose skeleton and first animations come from the Khronos Fox, so they carry its credit.
export const foxBodies = ['legs', 'hanging', 'heavy', 'bear', 'bull', 'griffin', 'pegasus', 'dragon', 'triceratops', 'stegosaurus', 'ankylosaurus', 'sauropod', 'hydra', 'centaur'];
export const medium = { prop: 'Prop', character: 'Character', creature: 'Creature', image: 'Image' };
export { imageAspects };
export const paintersOf = ({ imageModel, imageModels: selected }) => selected?.length ? selected : [imageModel];

// What an asset has to show: its description, what was changed about the picture it is built from, and what the user
// wanted fixed in its earlier meshes.
export function wanted({ kind, prompt, settings: { assembly, heads, build, parts = [] }, takes, pick }) {
  const { changes = [] } = takes.image.find(({ id }) => id === pick.image) ?? {};
  const tailed = parts.some(part => creatureParts[part].place === 'tail');
  const asked = parts.length ? `${prompt}. It has the body of a ${build} with ${parts.map(part => creatureParts[part].name).join(' and ')}${tailed ? '. The ordinary tail it was born with may still hang down behind it in a picture: that one is cut off the mesh later, so leave it out when counting tails' : ''}` : prompt;
  const subject = isGarment({ kind, assembly }) ? `Only the outfit of this character, on a plain grey mannequin whose head and hands stay bare: ${prompt}`
    : heads > 1 ? `${asked}. Shown with one head: the other ${heads - 1} are added later`
    : halfHuman.includes(build) ? `${asked}. Its hands are empty and ${parts.length ? 'it carries nothing' : 'nothing hangs on its back'}: weapons and bags are added later` : asked;
  const fixes = takes.finish.filter(({ review }) => review?.fix).map(({ review }) => review.reason);
  return [subject, ...changes.map(change => `Changed afterwards: ${change}`), ...fixes.map(fix => `An earlier mesh was rejected for this, so it has to be right now: ${fix}`)].join('\n');
}

const oneOf = (name, value, allowed) => {
  if (!allowed.includes(value)) throw new Error(`Choose ${name}: ${allowed.join(' or ')}`);
  return value;
};

function checked(draft) {
  const { kind, prompt, size, settings } = draft;
  oneOf('a kind', kind, Object.keys(medium));
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000) throw new Error('Enter a description of 1 to 2000 characters');
  if (typeof draft.style !== 'string' || draft.style.length > 500) throw new Error('Enter a style of up to 500 characters');
  if (kind === 'image') {
    if (draft.skinOf) throw new Error('Only meshes can have skins');
    if (settings.llm) throw new Error('Images are drawn with an image model, not built with a language model');
    const painters = paintersOf(settings);
    for (const painter of painters) oneOf('an image model', painter, Object.keys(imageModels));
    if (draft.reference && painters.some(id => !imageModels[id]?.online)) throw new Error('Only OpenAI or Gemini can draw from a reference picture');
    const most = Math.min(...painters.map(id => imageModels[id].most));
    if (!Number.isInteger(settings.takes) || settings.takes < 1 || settings.takes > most) throw new Error(`Choose 1 to ${most} pictures`);
    oneOf('an aspect ratio', settings.aspect ?? 'square', imageAspects);
    return draft;
  }
  if (settings.aspect !== undefined) throw new Error('Only images have an aspect ratio');
  if (size != null && !validSize(size)) throw new Error('Choose a size of up to 100 meters, or none to have it estimated');
  const [least, limit] = triangleLimits[kind];
  if (!Number.isInteger(settings.triangles) || settings.triangles < least || settings.triangles > limit) throw new Error(`Choose ${least} to ${limit} triangles`);
  if (settings.llm) {
    llmOf(settings.llm);
    if (kind === 'character') throw new Error('A language model can build props and creatures, but its faces are too weak for characters');
    return draft;
  }
  // A skin's picture must keep the outline, which only FLUX.2 klein is known to do.
  const painters = paintersOf(settings);
  for (const painter of painters) oneOf('an image model', painter, draft.skinOf ? ['flux2'] : Object.keys(imageModels));
  if (draft.reference && (kind !== 'prop' || painters.some(id => !imageModels[id]?.online))) throw new Error('Only OpenAI or Gemini can draw from a reference picture, and only props');
  const most = Math.min(...painters.map(id => imageModels[id].most));
  if (!Number.isInteger(settings.takes) || settings.takes < 1 || settings.takes > most) throw new Error(`Choose 1 to ${most} pictures`);
  oneOf('a mesh model', settings.meshModel, Object.keys(meshModels));
  oneOf('a quality', settings.quality, ['draft', 'standard']);
  if (settings.quality === 'draft' && !meshModels[settings.meshModel].rough) throw new Error(`${meshModels[settings.meshModel].label} has no rough detail. Choose Standard or another mesh model`);
  const { glow, underside, assembly, match, glassy, opens, check, back, pivot, build, heads, parts, weight } = settings;
  if (match !== undefined && typeof match !== 'boolean') throw new Error('Match the colors of the picture: true or false');
  if (glassy !== undefined && typeof glassy !== 'boolean') throw new Error('Make its metal glass: true or false');
  if (glassy && kind !== 'prop') throw new Error('Only props can be glass');
  if (opens != null) {
    if (typeof opens !== 'object' || Object.keys(opens).some(key => !['seam', 'front'].includes(key))) throw new Error('Say where the lid begins as { seam, front }, or leave them out to have them found');
    if (kind !== 'prop' || (pivot ?? 'stands') !== 'stands') throw new Error('Only a prop that stands can have a lid that opens');
    if (opens.seam !== undefined && !(opens.seam >= lidSeam[0] && opens.seam <= lidSeam[1])) throw new Error(`The lid begins at ${lidSeam.join(' to ')} of the height`);
    if (opens.front !== undefined) oneOf('the side with the lock', opens.front, ['-x', 'x', '-y', 'y']);
  }
  if (check !== undefined && typeof check !== 'boolean') throw new Error('Check the results: true or false');
  if (back !== undefined && typeof back !== 'boolean') throw new Error('Draw the back too: true or false');
  if (kind === 'creature') oneOf('what the creature is built like', build, Object.keys(creatureBuilds));
  else if (build) throw new Error('Only creatures are built like an animal');
  if (heads !== undefined) oneOf('how many heads it has', heads, kind === 'creature' && !oneHeaded.includes(creatureBuilds[build]) ? headCounts : [1]);
  if (parts !== undefined) checkParts(build, parts);
  if (weight !== undefined) oneOf('how heavy it moves', weight, anyShape(build) ? weights : ['auto']);
  if (assembly && (kind !== 'character' || !humanAssemblies.includes(assembly))) throw new Error(`Choose a character assembly: ${humanAssemblies.join(', ')}`);
  if (pivot) oneOf('a use', pivot, kind === 'prop' ? pivots : ['stands']);
  if (underside && (kind !== 'prop' || typeof underside !== 'string' || underside.length > 300)) throw new Error('Describe the underside of a prop in up to 300 characters');
  if (glow && (!Number.isFinite(glow.strength) || glow.strength < glowStrength[0] || glow.strength > glowStrength[1])) throw new Error(`Choose a glow strength from ${glowStrength.join(' to ')}`);
  if (glow?.colors && !(Array.isArray(glow.colors) && glow.colors.length && glow.colors.length <= 10 && glow.colors.every(color => /^#[a-f0-9]{6}$/.test(color)))) throw new Error('Choose 1 to 10 glowing colors, like #40e0d0');
  return draft;
}

const sameGlow = (asked, made) => !asked === !made && (!asked || (asked.strength === made.strength
  && (!asked.colors || [...asked.colors].sort().join() === [...made.colors].sort().join())));

const sameLid = (asked, made) => !asked === !made && (!asked || (asked.seam === made.seam && asked.front === made.front));

// A brief's notes stay with an asset whose description changes. Wording that was edited by hand belongs to the old one.
function redirected({ direction, prompt: before }, prompt) {
  if (!direction || !before || prompt === undefined || prompt === before) return direction;
  const old = direction.raw.trim();
  if (before !== direction.raw || !direction.effective.startsWith(old)) return undefined;
  return { ...direction, raw: prompt, effective: prompt.trim() + direction.effective.slice(old.length) };
}

function withChanges(draft, { prompt, style, size, imageModel, imageModels: selectedModels, takes, aspect, meshModel, quality, triangles, glow, underside, assembly, match, glassy, opens, check, back, pivot, build, heads, parts, weight, llm }) {
  if (llm && draft.takes.image.length) throw new Error('This asset is built from its picture. Make a new one to build with a language model');
  const given = values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  let nextModels = draft.settings.imageModels;
  if (selectedModels !== undefined) {
    if (!Array.isArray(selectedModels) || !selectedModels.length) throw new Error('Choose at least one image model');
    const unique = [...new Set(selectedModels)];
    imageModel = unique[0];
    nextModels = unique.length > 1 ? unique : undefined;
    takes ??= unique.length > 1 ? 1 : imageModels[imageModel]?.takes;
  } else if (imageModel !== undefined) {
    nextModels = undefined;
    // Another painter starts at its own number of pictures.
    if (imageModel !== draft.settings.imageModel || draft.settings.imageModels?.length) takes ??= imageModels[imageModel]?.takes;
  }
  if (build && draft.takes.image.length && creatureBuilds[build] !== creatureBuilds[draft.settings.build]) {
    throw new Error(`Its picture was drawn with the body of a ${draft.settings.build}. Make a new creature that is built like a ${build}`);
  }
  if (parts && draft.takes.image.length && !sameParts(parts, draft.settings.parts)) throw new Error('Its picture was drawn with other parts. Make a new creature with these');
  const settings = { ...draft.settings, ...given({ imageModel, takes, aspect, meshModel, quality, triangles, underside, assembly, match, glassy, opens, check, back, pivot, build, heads, parts, weight, llm,
    glow: glow && { strength: glow.strength, colors: glow.colors } }) };
  if (nextModels) settings.imageModels = nextModels;
  else delete settings.imageModels;
  return checked({ ...draft, ...given({ prompt, style: typeof style === 'string' ? style.trim() : style, size }), direction: redirected(draft, prompt), settings });
}

export function draftStore(root) {
  const byId = new Map();
  let sorted = null;
  let bySaved = null;
  if (existsSync(root)) {
    for (const id of readdirSync(root)) {
      const file = join(root, id, 'draft.json');
      if (!uuid.test(id) || !existsSync(file)) continue;
      try { byId.set(id, JSON.parse(readFileSync(file, 'utf8'))); }
      catch (error) { console.error(`supplydrop: skipping unreadable draft ${file}: ${error.message}`); }
    }
  }
  const invalidate = () => { sorted = null; bySaved = null; };
  const folder = id => {
    if (typeof id !== 'string' || !uuid.test(id) || !byId.has(id)) throw new Error('That asset no longer exists');
    return join(root, id);
  };
  const get = id => {
    folder(id);
    return structuredClone(byId.get(id));
  };
  function save(draft) {
    const file = join(root, draft.id, 'draft.json');
    const text = JSON.stringify({ ...draft, updatedAt: Date.now() }, null, 2);
    writeFileSync(`${file}.new`, text);
    renameSync(`${file}.new`, file);
    const saved = JSON.parse(text);
    byId.set(draft.id, saved);
    invalidate();
    return structuredClone(saved);
  }
  const list = () => sorted ??= [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
  // Assets mostly belong to the same game, so the next one starts with the style of the last.
  const lastStyle = (all = list()) => all[0]?.style ?? defaultStyle;
  const picked = (draft, step) => draft.takes[step].find(take => take.id === draft.pick[step]);

  // Props used to have a height, which made anything lying flat far too large. Their game mesh knows its longest side.
  for (const draft of [...list()]) {
    if (draft.kind !== 'prop' || !draft.height) continue;
    const { height, ...rest } = structuredClone(draft);
    for (const take of rest.takes.finish) {
      take.sizeCm = meshSizeCm(join(root, draft.id, take.scene));
      take.size = Math.round(Math.max(...take.sizeCm) * 10) / 1000;
    }
    save({ ...rest, size: picked(rest, 'finish')?.size });
  }

  // Later steps follow a pick: what was already made from it comes back, the rest waits to run. The size follows a mesh that
  // got longer or shorter at a marked spot, so the rest of the asset stays as big as it was.
  function choose(draft, step, take) {
    if (!draft.takes[step]?.some(({ id }) => id === take)) throw new Error('That take no longer exists');
    draft.pick[step] = take;
    for (let i = steps.indexOf(step) + 1; i < steps.length; i++) {
      draft.pick[steps[i]] = draft.takes[steps[i]].findLast(({ from }) => from && from === draft.pick[steps[i - 1]])?.id ?? null;
    }
    const { grew = 1 } = picked(draft, 'mesh') ?? { grew: draft.grew };
    if (grew !== (draft.grew ?? 1)) {
      if (draft.size) draft.size = Math.round(draft.size * grew / (draft.grew ?? 1) * 1e4) / 1e4;
      draft.grew = grew;
    }
  }

  // Which parts of a creature can't bend, and which way it faces, stays with the mesh they were found on.
  async function hardOf(draft, dir, mesh, findHard) {
    if (mesh.hard?.of === mesh.id && mesh.hard.metal) return mesh.hard;
    try {
      const found = await findHard(draft, join(dir, 'mesh', mesh.id), join(dir, picked(draft, 'image').picture));
      const latest = get(draft.id);
      latest.takes.mesh.find(({ id }) => id === mesh.id).hard = { of: mesh.id, ...found };
      save(latest);
      return found;
    } catch (error) {
      return { warning: `Nothing checked which of its parts are hard, so all of it bends: ${error.message}` };
    }
  }

  // What a check said about a take, or with fix the user. A rejected one stays, so it can be fixed or used anyway.
  function review(id, take, { ok, reason, colors, fix }) {
    if (typeof ok !== 'boolean' || [reason, colors ?? ''].some(text => typeof text !== 'string' || text.length > 2000)) throw new Error('A review needs a verdict and a reason of up to 2000 characters');
    const draft = get(id);
    const found = Object.values(draft.takes).flat().find(entry => entry.id === take);
    if (!found) throw new Error('That take no longer exists');
    found.review = { ok, reason, ...(colors && { colors }), ...(fix && { fix }) };
    return save({ ...draft, error: undefined });
  }

  function add(id, step, takes, pick = takes[0].id) {
    const draft = get(id);
    draft.takes[step].push(...takes);
    choose(draft, step, pick);
    return save(draft);
  }

  // How much longer a mesh is than the first one it was changed from.
  const growth = (before, grew = 1) => grew * (before.grew ?? 1) === 1 ? {} : { grew: grew * (before.grew ?? 1) };

  // A skin has the same steps, but paints over the picture and the mesh of the asset it is for.
  const skinArgs = (draft, dir) => draft.skinOf ? ['--skin-of', join(dir, 'original')] : [];

  // Each step makes its takes in the draft's folder with the tools the mesh queue lends it.
  const make = {
    async image(draft, dir, { run, draw, wording, figure, change, marks, more }) {
      const models = change ? [draft.settings.imageModel] : paintersOf(draft.settings);
      const takes = change ? 1 : draft.settings.takes;
      const before = change && picked(draft, 'image');
      // A part is drawn from the picture of its whole, and changed like any other picture.
      const over = before?.picture ?? draft.whole;
      const effective = wording || (draft.direction?.effective ?? draft.prompt);
      mkdirSync(join(dir, 'image'), { recursive: true });
      const made = [];
      const place = marks && { mesh: draft.pick.mesh, marks };
      const shown = marks && `image/${randomUUID()}`;
      let redone = false;
      let scale = before?.scale;
      const marked = marks && join(dir, `${shown}-marked.png`);
      if (marks) {
        const { picture } = picked(draft, 'cutout');
        const [changed] = await run(['place', join(dir, picture), join(dir, 'mesh', bodyOf(picked(draft, 'mesh'))), JSON.stringify(marks), join(dir, over), marked]);
        // The picture doesn't show the spot, or has no room there. What is drawn over instead is the mesh from another side, or
        // the picture with a border.
        redone = Boolean(changed);
        if (changed?.view) place.view = changed.view;
        else if (changed?.border) scale = (scale ?? 1) * (1 + 2 * changed.border);
      }
      const base = { kind: draft.kind, style: draft.style, aspect: draft.settings.aspect, assembly: draft.settings.assembly, build: draft.settings.build, heads: draft.settings.heads, parts: draft.settings.parts, figure, prompt: change || effective, over: redone ? join(dir, `${shown}-side.png`) : over && join(dir, over), marked, part: !before && Boolean(draft.whole), examples: draft.examples?.map(file => join(dir, file)), reference: draft.reference && join(dir, referenceName), original: draft.skinOf && join(dir, 'original') };
      // Each picture is kept as soon as it is there, so it can be looked at while the next one is drawn. The first is picked.
      const results = await Promise.allSettled(models.map(model =>
        // What is drawn here costs nothing, so a design that is hard to draw gets more pictures.
        draw({ ...base, model, takes: more && !imageModels[model].online ? Math.max(takes, Math.min(4, imageModels[model].most)) : takes, parallel: models.length > 1, seed: draft.takes.image.filter(take => take.model === model).length }, ({ bytes, seed }) => {
          const id = randomUUID();
          writeFileSync(join(dir, 'image', `${id}.png`), bytes);
          const take = { id, model, prompt: before ? before.prompt : effective, ...(change && { changes: [...(before.changes ?? []), change] }), ...(place && { place }), seed,
            ...(place?.view ? { picture: over, side: `image/${id}.png` } : { picture: `image/${id}.png` }), ...(redone && { was: `${shown}-was.png` }), ...(scale && scale !== 1 && { scale }) };
          made.push(take);
          add(draft.id, 'image', [take], made[0].id);
        }),
      ));
      if (!made.length) {
        const failed = results.filter(result => result.status === 'rejected').map(result => result.reason);
        if (failed.length === 1) throw failed[0];
        if (failed.length > 1) throw new Error(failed.map(error => error.message).join('; '));
      }
      return made;
    },
    async cutout(draft, dir, { run, drawBack }) {
      const image = picked(draft, 'image');
      const id = randomUUID();
      if (image.side) {
        await run(['cutout', join(dir, image.side), join(dir, 'cutout', `${id}.png`)]);
        const { from } = draft.takes.mesh.find(({ id }) => id === image.place.mesh);
        return [{ id, from: image.id, picture: draft.takes.cutout.find(({ id }) => id === from).picture, side: `cutout/${id}.png` }];
      }
      const take = { id, from: image.id, picture: `cutout/${id}.png` };
      await run(['cutout', join(dir, image.picture), join(dir, take.picture), ...skinArgs(draft, dir)]);
      const { back, imageModel, meshModel } = draft.settings;
      // A mesh that only changes in one place keeps the back it has.
      if (!back || draft.skinOf || image.place || !meshModels[meshModel].back) return [take];
      const backModel = draft.settings.imageModels?.length && imageModels[image.model] ? image.model : imageModel;
      const { bytes, warning } = await drawBack({ kind: draft.kind, over: join(dir, image.picture), model: backModel });
      if (warning) return [{ ...take, warnings: [warning] }];
      const drawn = join(dir, 'image', `${id}-back.png`);
      writeFileSync(drawn, bytes);
      await run(['cutout', drawn, join(dir, 'cutout', `${id}-back.png`)]);
      return [{ ...take, back: `cutout/${id}-back.png` }];
    },
    async mesh(draft, dir, { run, through, touch, head, paint }) {
      if (touch) {
        const { warnings, seconds, touched = [], headChoices, headOf, head: _, ...before } = picked(draft, 'mesh');
        const id = randomUUID();
        const [{ grew } = {}] = await run(['touch', draft.kind, join(dir, 'mesh', before.id), join(dir, 'mesh', id), touch.mode, JSON.stringify(touch.marks)]);
        return [{ ...before, ...growth(before, grew), id, before: before.id, scene: `mesh/${id}.glb`, touched: [...touched, touch.mode], review: undefined }];
      }
      const cutout = picked(draft, 'cutout');
      const imageScale = draft.takes.image.find(({ id }) => id === cutout.from)?.scale;
      const scaleArgs = imageScale ? ['--image-scale', imageScale] : [];
      const { triangles } = draft.settings;
      const closeUp = headFrom(draft);
      const warned = openEdges => openEdges > ragged(triangles) && { warnings: [`${openEdges.toLocaleString('en')} open edges. Look for holes and ragged rims.`] };
      if (head !== undefined) {
        const { headOf, ...before } = picked(draft, 'mesh');
        const [id, body] = [randomUUID(), headOf ?? before.id];
        const [{ open_edges: openEdges }] = await run(['mesh', draft.kind, join(dir, cutout.picture), join(dir, 'mesh', id), '--seed', before.seed,
          '--triangles', triangles, '--build', draft.settings.build ?? 'character', '--head-of', join(dir, 'mesh', body), '--head', head, ...scaleArgs]);
        return [{ id, from: before.from, model: before.model, quality: before.quality, seed: before.seed, ...growth(before), scene: `mesh/${id}.glb`, headOf: body, head, openEdges, ...warned(openEdges) }];
      }
      if (paint) {
        const { seconds, review, headOf, ...before } = picked(draft, 'mesh');
        const [id, body, started] = [randomUUID(), headOf ?? before.id, Date.now()];
        const painted = draft.takes.mesh.filter(take => take.painted).length + 1;
        await run(['mesh', draft.kind, join(dir, cutout.picture), join(dir, 'mesh', id), '--seed', painted, '--triangles', triangles, '--paint-of', join(dir, 'mesh', body),
          ...(before.head === undefined ? [] : ['--build', closeUp, '--head', before.head, ...scaleArgs])]);
        return [{ ...before, ...(headOf && { headChoices }), id, before: before.id, painted, scene: `mesh/${id}.glb`, seconds: (Date.now() - started) / 1000 }];
      }
      const { place, was } = picked(draft, 'image');
      const before = place && draft.takes.mesh.find(({ id }) => id === place.mesh);
      // Only a place of an earlier mesh changes, so the new one is made like that one.
      const meshModel = before?.model ?? draft.settings.meshModel;
      const quality = draft.skinOf ? undefined : before?.quality ?? draft.settings.quality;
      // Cut out again without a back, the same picture needs another seed for another mesh.
      const alike = cutout.back ? [cutout.id] : draft.takes.cutout.filter(take => take.from === cutout.from && !take.back).map(take => take.id);
      const same = draft.takes.mesh.filter(take => !take.touched && !take.painted && alike.includes(take.from) && take.model === meshModel && take.quality === quality);
      const built = [];
      for (;;) {
        const number = same.length + built.length;
        const seed = seeds[number] ?? number;
        const id = randomUUID();
        const started = Date.now();
        const [{ open_edges: openEdges, head, grew } = {}] = await run(['mesh', draft.kind, join(dir, cutout.picture), join(dir, 'mesh', id), '--seed', seed,
          ...(before ? ['--triangles', triangles, '--change-of', join(dir, 'mesh', bodyOf(before)), '--was', join(dir, was ?? draft.takes.cutout.find(({ id }) => id === before.from).picture), '--marks', JSON.stringify(place.marks),
            ...(place.view ? ['--side', join(dir, cutout.side), '--view', JSON.stringify(place.view)] : []),
            ...(before.head === undefined ? [] : ['--build', closeUp, '--head', before.head, ...scaleArgs])]
            : draft.skinOf ? skinArgs(draft, dir) : ['--model', meshModel, '--quality', quality, '--triangles', triangles, ...(closeUp ? ['--build', closeUp] : []), ...(cutout.back && meshModels[meshModel].back ? ['--back', join(dir, cutout.back)] : [])])]);
        const holes = warned(openEdges);
        built.push({ id, from: cutout.id, model: meshModel, quality, seed, seconds: (Date.now() - started) / 1000, scene: `mesh/${id}.glb`,
          openEdges, ...(before && { before: before.id, ...growth(before, grew), ...(head !== undefined && { head, headChoices }) }), ...holes });
        // Nobody looks at it before the game mesh, so the most closed of a few goes on. Where only a place changes, most
        // holes are in what stays.
        if (!through || before || !holes || built.length === mostBuilds) break;
      }
      built.sort((a, b) => a.openEdges - b.openEdges);
      // A mesh whose head was marked comes back without it.
      if (closeUp && (!before || before.head !== undefined && built[0].head === undefined)) {
        const { warnings, ...best } = built[0];
        const started = Date.now();
        const [{ open_edges: openEdges, head }] = await run(['mesh', draft.kind, join(dir, cutout.picture), join(dir, 'mesh', best.id), '--seed', best.seed,
          '--triangles', triangles, '--build', closeUp, '--heads', ...scaleArgs]);
        built[0] = { ...best, seconds: best.seconds + (Date.now() - started) / 1000, openEdges, head, headChoices, ...warned(openEdges) };
      }
      return built;
    },
    async finish(draft, dir, { run, estimateSize, findHard, refinish }) {
      const mesh = picked(draft, 'mesh');
      const { triangles, glow, underside, assembly, match = false, glassy = false, opens, build, heads = 1, parts = [], weight = 'auto' } = draft.settings;
      const mode = draft.kind === 'character' ? (assembly || 'freeform') : undefined;
      let { size } = draft;
      let pivot = opens ? 'stands' : draft.settings.pivot;
      if (mode === 'metahuman-garment') size = undefined; // it fits the MetaHuman's body
      else if (!size || (draft.kind === 'prop' && !pivot)) {
        const guess = await estimateSize(draft, join(dir, picked(draft, 'image').picture))
          .catch(error => { if (draft.kind !== 'character' && !size) throw error; return { size: 1.8, pivot: 'stands' }; });
        size ||= guess.size;
        pivot ||= guess.pivot;
        const latest = get(draft.id);
        save({ ...latest, size, settings: { ...latest.settings, pivot } });
      }
      pivot ??= 'stands';
      const done = !refinish && draft.takes.finish.findLast(take => take.from === mesh.id && !take.animated && take.triangles === triangles && take.size === size
        && take.build === build && (take.heads ?? 1) === heads && (take.weight ?? 'auto') === weight && sameGlow(glow, take.glow) && (take.underside || '') === (underside || '') && (take.match ?? false) === match && (take.glassy ?? false) === glassy && sameLid(opens, take.opens) && (take.pivot ?? 'stands') === pivot
        && (draft.kind !== 'character' || (take.assembly || 'freeform') === mode));
      if (done) return [done];
      const { parts: hard, skull, metal, shiny, faces, warning } = anyShape(build) ? await hardOf(draft, dir, mesh, findHard) : {};
      const id = randomUUID();
      const started = Date.now();
      const [built] = await run(['finish', draft.kind, join(dir, 'finish', id), join(dir, 'mesh', mesh.id),
        join(dir, picked(draft, 'image').picture), join(dir, picked(draft, 'cutout').picture),
        ...(size ? ['--size', size] : []), '--pivot', pivot, '--triangles', triangles, ...(underside ? [`--underside=${underside}`] : []), ...(match ? ['--match'] : []), ...(glassy ? ['--glassy'] : []),
        ...(opens ? ['--opens', ...Object.entries(opens).map(([name, value]) => `--${name}=${value}`)] : []),
        ...(mode && mode !== 'freeform' ? ['--assembly', mode] : []),
        ...(build ? ['--build', build] : []), ...(heads > 1 ? ['--heads', heads] : []), ...(parts.length ? ['--parts', ...parts] : []), ...(weight !== 'auto' ? ['--weight', weight] : []), ...(hard ? [`--hard=${JSON.stringify({ parts: hard, skull, metal, shiny })}`] : []), ...(faces ? ['--faces', faces] : []),
        ...(glow ? ['--glow', glow.strength, ...(glow.colors ? ['--glow-colors', ...glow.colors] : [])] : [])]);
      const inside = file => relative(dir, file).replaceAll('\\', '/');
      const files = Object.fromEntries(['glb', 'fbx', 'hands', 'preview', 'poses', 'stats', 'rig', 'master'].flatMap(key => built[key] ? [[key, inside(built[key])]] : []));
      const textures = built.textures ? Object.fromEntries(Object.entries(built.textures).map(([k, v]) => [k, inside(v)])) : undefined;
      const finishSeconds = (Date.now() - started) / 1000;
      const imageTake = picked(draft, 'image');
      const cutoutTake = picked(draft, 'cutout');
      const drawnStages = [
        imageTake && {
          id: 'image',
          label: 'Concept image',
          compute: imageModels[imageTake.model]?.online ? 'paid_image' : 'local_gpu',
          provider: imageTake.model ?? 'supplied',
          model: imageTake.model ?? 'supplied',
          ...(imageTake.seconds !== undefined && { seconds: Math.round(imageTake.seconds * 10) / 10 }),
          ...(imageTake.prompt && { prompt: imageTake.prompt }),
          context: [
            ...(draft.style ? [{ label: 'Style', source: draft.style }] : []),
            ...(draft.reference ? [{ label: 'Reference picture', source: referenceName }] : []),
          ],
        },
        cutoutTake && {
          id: 'cutout',
          label: cutoutTake.back ? 'Cutout & back view' : 'Background cutout',
          compute: cutoutTake.back && imageModels[imageTake?.model]?.online ? 'paid_image' : 'local_gpu',
          provider: 'local',
          model: cutoutTake.model ?? 'rembg',
          ...(cutoutTake.seconds !== undefined && { seconds: Math.round(cutoutTake.seconds * 10) / 10 }),
        },
        mesh && {
          id: 'mesh',
          label: `3D mesh (${mesh.model ?? draft.settings.meshModel})`,
          compute: 'local_gpu',
          provider: 'local',
          model: mesh.model ?? draft.settings.meshModel,
          ...(mesh.seconds !== undefined && { seconds: Math.round(mesh.seconds * 10) / 10 }),
          context: [
            ...(mesh.quality ? [{ label: 'Quality', source: mesh.quality }] : []),
            ...(cutoutTake?.back ? [{ label: 'Multi-view', source: 'front + back cutout' }] : []),
          ],
        },
        {
          id: 'finish',
          label: draft.kind === 'creature' ? `Auto-rig & clean (${build})` : 'Clean & export game mesh',
          compute: 'local_cpu',
          provider: 'blender',
          model: draft.kind === 'creature' ? `mesh/creature (${build})` : 'blender-5.3',
          seconds: Math.round(finishSeconds * 10) / 10,
          context: [
            ...(hard ? [{ label: 'Hard-part vision mask', source: `${hard.length} rigid parts` }] : []),
            ...(match ? [{ label: 'Color match', source: 'Concept image projection' }] : []),
          ],
          metrics: { triangles: built.delivery?.triangles },
        },
      ].filter(Boolean);
      const trace = { pipeline: 'drawn', stages: drawnStages };
      return [{ id, from: mesh.id, triangles, size, pivot, sizeCm: built.delivery.sizeCm, underside: underside || undefined, ...(match && { match }), ...(glassy && { glassy }), ...(opens && { opens, clips: ['Open'], lid: built.delivery.opens }), ...(mode && { assembly: mode }), build, ...(heads > 1 && { heads }), ...(parts.length && { parts }), ...(weight !== 'auto' && { weight }), ...(built.delivery.weight && { weighs: built.delivery.weight }), ...(built.clips && { clips: Object.keys(built.clips) }), glow: built.delivery.glow ?? null, palette: built.palette, seconds: finishSeconds, scene: files.glb, picture: files.preview, ...(files.poses && { poses: files.poses }),
        files, ...(textures && { textures }), warnings: [...built.delivery.warnings, ...(warning ? [warning] : [])], trace, built: { ...built, ...files, image: undefined } }];
    },
  };

  // Everything at once, from the description. change is what to fix about the picked one.
  async function buildFromWords(draft, dir, { build, change, clipsOnly, llm = draft.settings.llm }) {
    const { triangles } = draft.settings;
    const earlier = change && picked(draft, 'finish');
    // A creature the app rigged itself. Its first game mesh stays what every later change to its animations starts from.
    const rigged = !draft.settings.llm && (earlier.animated?.rigged ?? earlier.files.glb);
    const { files, moves, report, model, seconds, usd, tokens, trace } = await build({ spec: llm, dir, change, clipsOnly,
      ...(rigged ? { creature: join(dir, rigged), from: earlier.animated && join(dir, earlier.animated.code) } : { from: earlier && join(dir, earlier.files.master) }),
      reference: draft.reference && join(dir, referenceName), examples: clipsOnly ? undefined : draft.examples?.map(file => join(dir, file)),
      request: rigged ? `A creature for a game: ${draft.prompt}` : assetRequest({ kind: draft.kind, prompt: draft.direction?.effective ?? draft.prompt, style: draft.style, size: draft.size, triangles }) });
    const id = randomUUID();
    mkdirSync(join(dir, 'finish', id), { recursive: true });
    // Copied, because on Windows a moved file would stay open to the sandbox.
    const keep = file => {
      const to = `finish/${id}/${basename(file)}`;
      copyFileSync(file, join(dir, to));
      return to;
    };
    const kept = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, keep(file)]));
    const keptMoves = moves && keep(moves);
    for (const name of ['build', 'build.json', 'look.jpg']) rmSync(join(dir, name), { recursive: true, force: true });
    const { meshFront } = await import('./media.js');
    const picture = `finish/${id}/front.png`;
    await sharp(await meshFront(join(dir, kept.preview))).png().toFile(join(dir, picture));
    const sizeCm = report.size_m.map(meters => Math.round(meters * 1000) / 10);
    const unchanged = report.unchanged_clips;
    const clips = Object.fromEntries(Object.entries((unchanged && earlier.built.clips) ?? {}).filter(([name]) => unchanged.includes(name)));
    Object.assign(clips, Object.fromEntries(Object.entries(report.clips).map(([name, { frames: [first, last], metres_per_second = 0 }]) =>
      // As for the app's own creatures, a gait counts without its last frame, which is its first again.
      [name, { frames: last - first + (metres_per_second ? 0 : 1), metres_per_second }])));
    const made = { scene: kept.glb, picture, moves: keptMoves, clips: moves && Object.keys(clips), unchanged, ...(change && { changes: [...(earlier.changes ?? []), change] }) };
    if (rigged) {
      const { review, metahuman, ...rest } = earlier;
      const { master: code, ...delivered } = kept;
      const files = { ...earlier.files, ...delivered };
      const combinedTrace = trace ? {
        pipeline: 'hybrid',
        stages: [...(earlier.trace?.stages ?? []), ...trace.stages],
      } : earlier.trace;
      return [{ ...rest, ...made, id, files, animated: { by: llm, rigged, code, seconds, usd, ...(tokens && { tokens }) },
        ...(combinedTrace && { trace: combinedTrace }),
        built: { ...earlier.built, ...delivered, clips, animatedBy: llm } }];
    }
    const warnings = report.triangles > triangles ? [`It has ${report.triangles.toLocaleString('en')} triangles, more than asked for.`] : [];
    const delivery = { triangles: report.triangles, requestedTriangles: triangles, route: 'llm', sizeCm, model, warnings, ...(report.glows && { glow: { strength: 3 } }) };
    return [{ ...made, id, model: llm, triangles, size: Math.max(...sizeCm) / 100, sizeCm, seconds, usd, ...(tokens && { tokens }), ...(trace && { trace }), files: kept, warnings, built: { delivery, llm, ...(moves && { clips }) } }];
  }

  return {
    list, get, lastStyle, folder, review,
    // A cutout someone made of the picked picture, when the automatic one lost a part.
    addCutout(id, bytes) {
      const draft = get(id);
      if (draft.skinOf) throw new Error("A skin keeps the outline of its original");
      const take = { id: randomUUID(), from: draft.pick.image, model: 'supplied' };
      take.picture = `cutout/${take.id}.png`;
      mkdirSync(join(folder(id), 'cutout'), { recursive: true });
      writeFileSync(join(folder(id), take.picture), bytes);
      return add(id, 'cutout', [take]);
    },
    savedAs(pack, path) {
      if (!bySaved) {
        bySaved = new Map();
        for (const draft of list()) {
          for (const saved of draft.saved) {
            const key = `${saved.pack}\0${saved.path}`;
            if (!bySaved.has(key)) bySaved.set(key, draft);
          }
        }
      }
      return bySaved.get(`${pack}\0${path}`);
    },
    next: draft => stepsFor(draft).find(step => !draft.pick[step]),
    /** The steps a run would do, up to its next stop. */
    ahead(draft, step = this.next(draft), through) {
      const all = stepsFor(draft);
      const left = step ? all.slice(all.indexOf(step)) : [];
      return through ? left : left.slice(0, left.findIndex(name => stops.includes(name)) + 1 || undefined);
    },
    // A caller that may lose the answer names the asset itself, so it can find it again. A skin brings the working files
    // of its mesh, which stay even when that mesh is deleted. A supplied picture is used as it is; a reference is only
    // looked at while drawing one.
    create({ id = randomUUID(), skinOf, partOf, direction, examples = [], ...input }, { supplied, reference, original } = {}) {
      const { kind } = input;
      if (!uuid.test(id) || existsSync(join(root, id))) throw new Error('Choose a new id');
      const approved = supplied || skinOf ? undefined : approvedDirection(medium[kind], input.prompt, direction);
      const settings = kind === 'image'
        ? { imageModel: 'openai', takes: imageModels.openai.takes, aspect: 'square' }
        : { imageModel: 'openai', takes: imageModels.openai.takes, meshModel: 'trellis2', quality: 'standard', match: true, back: kind === 'character', triangles: triangleLimits[kind]?.[0] * (input.quality === 'draft' ? 1 : 2), ...(kind === 'creature' && !input.llm && { build: 'wolf' }) };
      const draft = withChanges({ id, kind, skinOf, ...(reference && { reference: true }), ...(approved && { direction: approved }), createdAt: Date.now(), style: lastStyle(),
        settings,
        takes: { image: [], cutout: [], mesh: [], finish: [] }, pick: { image: null, cutout: null, mesh: null, finish: null }, saved: [] }, input);
      const dir = join(root, draft.id);
      mkdirSync(join(dir, 'image'), { recursive: true });
      if (partOf) {
        copyFileSync(join(folder(partOf), picked(get(partOf), 'image').picture), join(dir, 'image', 'whole.png'));
        Object.assign(draft, { partOf, whole: 'image/whole.png' });
      }
      if (original) linkSync(original, join(dir, 'original'));
      // Its own copies, so a project can change its examples without changing older assets. A reference says how to look
      // instead of them.
      if (examples.length && !supplied && !reference) {
        draft.examples = examples.map((file, i) => {
          copyFileSync(file, join(dir, 'image', `example-${i}.png`));
          return `image/example-${i}.png`;
        });
      }
      if (reference) writeFileSync(join(dir, referenceName), reference);
      if (supplied) {
        const id = randomUUID();
        writeFileSync(join(dir, 'image', `${id}.png`), supplied);
        draft.takes.image.push({ id, model: 'supplied', picture: `image/${id}.png` });
        draft.pick.image = id;
      }
      return save(draft);
    },
    update: (id, changes) => save(withChanges(get(id), changes)),
    pick(id, step, take) {
      const draft = get(id);
      choose(draft, step, take);
      return save({ ...draft, error: undefined });
    },
    warn(id, warning) {
      const draft = get(id);
      picked(draft, 'finish').warnings.push(warning);
      return save(draft);
    },
    note: (id, changes) => save({ ...get(id), ...changes }),
    // Runs one step again, or the next one that has nothing yet, and goes on to the next stop.
    async run(id, step, through, tools) {
      save({ ...get(id), error: undefined });
      for (step ??= this.next(get(id)); step; step = this.next(get(id))) {
        tools.onStep(step);
        const draft = get(id);
        const takes = await (draft.settings.llm || tools.clipsOnly ? buildFromWords : make[step])(draft, folder(id), { ...tools, through });
        if (get(id).takes[step].some(take => take.id === takes[0].id)) this.pick(id, step, takes[0].id);
        else add(id, step, takes);
        if (!through && stops.includes(step)) return;
      }
    },
    file(id, take, type) {
      const found = Object.values(get(id).takes).flat().find(entry => entry.id === take)?.[oneOf('a file', type, ['picture', 'scene', 'back', 'side', 'poses'])];
      return found && join(folder(id), found);
    },
    /** One of the heads built for a mesh, or "picture" for what they were built from. */
    headFile(id, take, name) {
      const made = get(id).takes.mesh.find(entry => entry.id === take);
      return made?.headChoices && (name === 'picture' || name < made.headChoices) ? join(folder(id), 'mesh', `${take}-heads`, `${name}.png`) : undefined;
    },
    /** What a language model saw last of what it is building. */
    lookFile: id => join(folder(id), 'look.jpg'),
    referenceFile: id => get(id).reference && join(folder(id), referenceName),
    metahumanFile(id, take, view) {
      const found = get(id).takes.finish.find(entry => entry.id === take)?.metahuman?.views?.[view];
      return found && join(folder(id), found);
    },
    saveMetahuman(id, take, { preset, hair, hairColor, motion = false, seconds, views }) {
      const draft = get(id);
      const dir = folder(id);
      const found = draft.takes.finish.find(entry => entry.id === take);
      if (!found) throw new Error('That take no longer exists');
      const relViews = Object.fromEntries(Object.entries(views).map(([k, v]) => [k, relative(dir, v).replaceAll('\\', '/')]));
      found.metahuman = { preset, hair, hairColor, motion: Boolean(motion), seconds, updatedAt: Date.now(), views: relViews };
      return save({ ...draft, error: undefined });
    },
    picked,
    remove(id) {
      rmSync(folder(id), { recursive: true, force: true });
      byId.delete(id);
      invalidate();
    },
  };
}
