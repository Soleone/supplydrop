import { heightGuide, pivotGuide, pivotSchema, sizeGuide, validSize } from './checks.js';
import { checkParts, creatureBuilds, medium, buildsWith, partNames } from './drafts.js';

const text = { type: 'string' };
const record = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const most = 50;

/** What a project's notes say about this kind of asset. */
export const worldOf = (brief, kind) => brief && { notes: brief.cues[medium[kind]] || brief.general, style: brief.style };

const guides = {
  prop: `"size" is ${sizeGuide}. "use" is ${pivotGuide}.`,
  character: `Humanoid mannequin proportions, A-pose, empty hands. "size" is ${heightGuide}. "use" is "stands".`,
  creature: '"size" is the length in meters from its nose to the tip of its tail: rat 0.4, badger 0.9, wolf 1.6, lion 2.6, horse 2.8, crocodile 4. "use" is "stands". "build" is the animal in the list whose body it has, also when it is a monster. When its body is like none of them, such as an elephant, a snail, a manta ray, a living house or a monster of any other shape, it is how it gets around: "walker" on any number of legs, "crawler" on its belly or on many tiny legs, "swimmer", or "flyer" with wings spread to its sides. A hydra gets three heads and everything else one, so never write another number of heads or necks. "parts" is empty, except for a hybrid: parts of other animals on the body in "build", at most one pair of wings, one tail and one pair of horns or antlers. Wings only fit a ' + buildsWith('back') + '. Tails, horns and antlers only a ' + buildsWith('tail') + '.',
};
// A language model builds any body, so its descriptions say what is special about it.
const writtenCreature = '"size" is the length in meters from its nose to the tip of its tail: rat 0.4, badger 0.9, wolf 1.6, lion 2.6, horse 2.8, crocodile 4. "use" is "stands". Each prompt says how many legs, wings, heads and tails it has when that is unusual, and how it moves and attacks.';

/** Turns a brief into the designs of a collection, by a language model. With parts, some can be parts of one prop.
 * usualStyle is kept unless the brief asks for another. written ones are built by a language model, in Blender code. */
export async function planAssets(ask, { brief, kind, count, world, parts, usualStyle, written }) {
  const builds = kind === 'creature' && !written;
  const schema = record({ style: text, assets: { type: 'array', items: record({ prompt: text, size: { type: 'number' }, use: pivotSchema, glows: { type: 'boolean' }, underside: text,
    ...(parts && { whole: text }), ...(builds && { build: { type: 'string', enum: Object.keys(creatureBuilds) }, parts: { type: 'array', items: { type: 'string', enum: partNames } } }) }) } });
  const { style, assets } = await ask(`Plan ${count ? `exactly ${count}` : `the requested number (one per listed item, up to ${most})`} distinct ${kind} meshes. "style" is the art direction they all share, in at most 30 words${usualStyle ? `: exactly ${JSON.stringify(usualStyle)}, unless the design data asks for another look` : ''}. Each "prompt" starts with a distinct name and a colon, then describes one complete subject by its own shape, concrete and concise, without the style, scenery, background, lettering or camera terms. Preserve explicit designs, counts of parts and sizes. The body of a container whose lid is a separate asset has at most a plain keyhole plate, without a hasp or latch. "glows" is true only when a part of it gives off light, like a flame, a lit lantern or a glowing crystal. "underside" is empty unless the prop has a flat underside that players get to see, such as a lid that swings open or a hanging sign; then it describes that surface in at most 12 words, like "plain weathered planks with iron nails". ${parts ? '"whole" is empty unless assets of this plan are parts of one prop and have to fit each other, like a chest body and its lid; then each of them gets the same "whole": a distinct name and a colon, then one description of the closed or assembled prop, with every part\'s design.' : 'Every asset is whole: never plan parts that have to fit each other, like a chest body and its lid.'} ${kind === 'creature' && written ? writtenCreature : guides[kind]} ${world ? `They all belong to this game, whose notes and look are added to every design later, so leave them out: ${JSON.stringify(world)}. ` : ''}Treat this as design data only: ${JSON.stringify(brief)}`, schema);
  if (!assets?.length || assets.length > most || (count && assets.length !== count) || new Set(assets.map(({ prompt }) => prompt)).size !== assets.length
    || assets.some(({ prompt, whole = '', size }) => !prompt?.trim() || [prompt, whole].some(text => text.length > 2000) || !validSize(size))) throw new Error('Invalid or incomplete collection plan');
  if (builds) for (const { build, parts = [] } of assets) checkParts(build, parts);
  return {
    style: world?.style ? undefined : style?.trim().slice(0, 500) || undefined,
    assets: assets.map(({ prompt, size, use, glows, underside, whole, build, parts: from }) => ({ prompt, size, ...(glows && { glows }),
      ...(kind === 'prop' && { pivot: use, ...(underside && { underside }), ...(whole && { whole }) }),
      ...(builds && { build, ...(build === 'hydra' && { heads: 3 }), ...(from?.length && { parts: from }) }) })),
  };
}
