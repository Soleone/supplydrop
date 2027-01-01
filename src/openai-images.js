import { agyPainter, codexPainter } from './labelers.js';

export const defaultStyle = 'Dark fantasy dungeon, weathered';

const background = 'soft even neutral lighting, no cast shadows';
const pose = 'Keep exactly the same pose with arms down and out, the same body proportions, size and position in the frame, the same front view and the plain grey background. Full body';
const heldOut = 'both arms held out to the sides and slightly down, hands open and empty with five straight fingers spread apart, turned exactly as on the model';
const animalLegs = 'It stands upright on two animal legs exactly like the ones of the model: thick furry thighs, the knees bent forward, the hocks bent back, thin shins, each leg ending in one solid black hoof with a flat sole, like a cow stands on, both legs apart with a clear gap between them';
const ownTeeth = 'the teeth it would have in nature';
const openMouth = teeth => `its mouth wide open exactly as on the model, with clean lips, ${teeth}, pink gums, a short tongue deep inside the lower jaw and a dark throat behind it`;
// FLUX gives a roaring bull fangs.
const grazers = ['horse', 'deer', 'bull', 'minotaur', 'pegasus', 'stegosaurus', 'sauropod'];
// TRELLIS builds a mane of loose hair as paper-like shards. Said about any other animal, this gives it a mane.
const maned = (subject, body) => ['legs', 'hanging', 'heavy', 'bear', 'bull'].includes(body) && /\b(manes?|maned|lion|horse|stallion|mare|pony|zebra|unicorn)\b/i.test(subject);
const openBeak = 'its beak wide open exactly as on the model, the upper and the lower half clean, hard and solid up to the tips, a small tongue far back in the lower one and a dark throat behind it';
const hornless = /,?\s*\b(?:hornless|polled|(?:without|with no|no) (?:any )?horns)\b/i;
const ownHorns = 'its head just as small and held just as low as on the model, with its two ears where the model has them and one single pair of horns, just as the description says, growing out right above them';
const bareHead = 'the top of its head bare, smooth and round exactly like on the model, with only its two ears hanging at the sides';
const bullHorns = 'one single pair of thick bull horns on its head, reaching out to the sides and up exactly where the model has them, with its two ears hanging right below them';
const creaturePose = {
  legs: `${openMouth(ownTeeth)}, all four legs apart with clear gaps between them, and its one tail raised exactly where the model has it. A single animal with four legs and one tail`,
  heavy: `${openMouth(ownTeeth)}, its body just as thick and heavy and its legs just as short, all four legs apart with clear gaps between them, and its one tail raised exactly where the model has it. A single animal with four legs and one tail`,
  bull: `${openMouth(ownTeeth)}, its body just as thick and heavy and its legs just as short, all four legs apart with clear gaps between them, ${ownHorns}, and its one tail hanging down behind it exactly where the model has it. A single animal with four legs, one head with exactly two horns and one tail`,
  bear: `${openMouth(ownTeeth)}, its body just as thick and heavy and its legs just as short, all four legs apart with clear gaps between them, and its one tail just as short as on the model. A single animal with four legs and one very short tail`,
  hanging: `${openMouth(ownTeeth)}, all four legs apart with clear gaps between them, and its one tail hanging down behind it exactly where the model has it. A single animal with four legs and one tail`,
  lizard: `${openMouth(ownTeeth)}, its four legs reaching out to the sides with a clear gap between each leg and the body, and its one tail stretched out behind it. A single animal with four legs and one tail`,
  snake: `its head where the model has its eyes, ${openMouth('two long curved fangs in the upper jaw')}, and its body in exactly the same curves, never touching itself. A single animal without legs, with one head at the near end and the thin tip of its one tail at the far end`,
  spider: 'its eight legs spread wide with clear gaps between them, every foot on the ground. A single spider with exactly eight legs, four on each side, and one round abdomen',
  scorpion: 'its eight walking legs spread wide with clear gaps between them, every foot on the ground, its two pincer arms held forward and off the ground, and its tail raised in the same curve behind it. A single scorpion with exactly eight legs, four on each side, two pincers with two fingers each, and one tail with a stinger',
  crab: 'its eight walking legs spread wide to both sides with clear gaps between them, every foot on the ground, and its two big claw arms held forward and off the ground, clear of the legs and of each other. A single crab with one wide flat shell, exactly eight legs, four on each side, and two claws with two fingers each',
  ant: 'its six legs spread wide with clear gaps between them, every foot on the ground. A single insect with exactly six legs, three on each side, two antennae, a thin waist and one abdomen',
  beetle: 'its six legs spread wide with clear gaps between them, every foot on the ground. A single insect with exactly six legs, three on each side, and closed wing cases',
  wasp: 'its six legs spread wide with clear gaps between them, every foot on the ground, and its wings held up and out to both sides, clear of the body and the legs. A single insect with exactly six legs, three on each side, two antennae, one abdomen, and two wings on each side that are solid thin sheets, not see-through',
  dragonfly: 'its six legs spread wide with clear gaps between them, every foot on the ground, and its four wings stretched straight out to both sides, clear of each other, the body and the legs. A single insect with exactly six legs, three on each side, one long thin straight tail, and two wings on each side that are solid thin sheets, not see-through',
  moth: 'seen from the front and from above, looking down onto a flat floor on which all six feet stand. Its head with two eyes and two short raised antennae is at the front, nearest to the camera, where the model has its black eyes, and its abdomen is behind it, far from the camera. Its four wings are exactly where the model has them: on each side one large front wing raised up and one smaller hind wing lower down behind it. Its six legs spread wide with clear gaps between them, every foot in view. A single insect with exactly four wings and exactly six legs, three on each side, all of them the ones the model already shows: add none, and keep the space between the wings and the floor behind the body empty. One abdomen without eyes, and wings that are solid thin sheets, not see-through',
  bird: `${openBeak}, its two legs apart and both feet on the ground, and its two wings spread wide open to both sides with a clear gap between the wings and the legs. A single bird with exactly two legs, two wings and one tail, every feather lying flat`,
  // "Wide open" makes a bat scream wider than its pose, too wide to shut again, and gives a sauropod fangs.
  bat: `${openMouth('rows of sharp teeth along both jaws').replace('wide open', 'half open')}, standing upright on its two hind legs like a bird, both feet on the ground, and its two wings spread wide open to both sides with a clear gap between the wings and the legs. A single bat facing the viewer, whose only arms are its two wings, with exactly two legs, the skin of the wings solid and not see-through`,
  wyvern: `${openMouth('rows of sharp teeth along both jaws')}, standing upright on its two hind legs like a bird of prey, both feet on the ground, its two wings spread wide open to both sides with a clear gap between the wings and the legs, and its one tail stretched out behind it. A single wyvern with only two legs, no front legs, no arms, two wings and one tail, the skin of the wings solid and not see-through`,
  pterosaur: `${openBeak}, standing upright on its two thin hind legs, both feet on the ground, its two long narrow wings spread wide open to both sides with a clear gap between the wings and the legs, its long pointed beak reaching forward and down, and one crest on the back of its head, exactly where the model has them. A single pterosaur with only two legs, no front legs, no arms, two wings and a very short tail, the skin of the wings solid and not see-through`,
  griffin: `${openBeak}, all four legs apart with clear gaps between them, its two wings spread wide open and up to both sides, and its one long tail reaching back behind it exactly where the model has it, and with the head and hooked beak of an eagle. A single animal with four legs, two feathered wings and one tail`,
  pegasus: `${openMouth(ownTeeth)}, all four legs apart with clear gaps between them, its two wings spread wide open and up to both sides, and its one tail hanging down behind it exactly where the model has it. A single winged horse with one head, two short horse ears, a flat bare forehead under its forelock, four legs, two feathered wings and one tail`,
  dragon: `${openMouth('rows of sharp teeth along both jaws')}, all four legs apart with clear gaps between them, its two wings spread wide open and up to both sides, and its one long tail reaching back behind it exactly where the model has it. A single dragon with four legs, two wings and one tail, the skin of the wings solid and not see-through`,
  raptor: `${openMouth('rows of sharp curved teeth along both jaws')}, its two hind legs apart with a clear gap between them and both feet flat on the ground, its two small arms held in front of its chest, clear of the body and the legs, and its one long tail stretched straight out behind it. A single animal with two legs, two arms and one tail`,
  rex: `${openMouth('rows of long pointed teeth along both jaws')}, its two hind legs apart with a clear gap between them and both feet flat on the ground, its two small arms held in front of its chest, clear of the body and the legs, and its one long tail stretched straight out behind it. A single dinosaur with two legs, two tiny arms, one big head and one tail`,
  ostrich: `${openBeak}, its two long legs apart with a clear gap between them and both feet flat on the ground, its wings folded flat against its body, and its neck held up straight. A single bird with two legs, one long neck and one short tail`,
  triceratops: `${openBeak}, its four thick legs apart with clear gaps between them, its big head held low with a bony frill behind it, and its one tail reaching back behind it. A single animal with four legs, one head and one tail`,
  stegosaurus: `${openMouth(ownTeeth)}, its four thick legs apart with clear gaps between them, its small head held low, a row of tall flat plates standing up along its back, and its one tail raised behind it with spikes at its tip. A single animal with four legs, one head and one tail`,
  shark: `swimming in empty space with nothing around it, its body straight from the snout to the tail, ${openMouth('rows of sharp teeth along both jaws')}, one tall fin standing on its back, two long stiff fins spread out to both sides behind its head, two small ones further back, and one upright tail fin in the shape of a crescent, exactly where the model has them. A single shark with one head and one tail fin, no water, no bubbles`,
  fish: `swimming in empty space with nothing around it, its body straight from the mouth to the tail, ${openMouth(ownTeeth)}, one fin standing on its back, one fin spread out on each side behind its head, small fins below its belly, and one upright forked tail fin, exactly where the model has them, all fins solid and not see-through. A single fish with one head and one tail fin, no water, no bubbles`,
  dolphin: `swimming in empty space with nothing around it, its body straight from the snout to the tail, ${openMouth('small pointed teeth along both jaws')}, one curved fin standing on its back, one flipper spread out on each side behind its head, and a flat tail fin whose two halves lie level to the left and right, exactly where the model has them. A single dolphin with one head and one tail, no water, no bubbles`,
  whale: `swimming in empty space with nothing around it, its body straight from the head to the tail, ${openMouth('the teeth or baleen it would have in nature')}, one long flipper spread out on each side behind its head, a very small fin far back on its back, and a flat tail fin whose two halves lie level to the left and right, exactly where the model has them. A single whale with one head and one tail, no water, no bubbles`,
  ankylosaurus: `${openBeak}, its body just as low and wide and its legs just as short, its four thick legs apart with clear gaps between them, its broad head held low, bony armor and short thick spikes on its back and along its sides, and its one tail held straight out behind it, clear of the ground, ending in one heavy round club of bone. A single animal with four legs, one head and one tail`,
  sauropod: `${openMouth(ownTeeth).replace('wide open', 'half open')}, its four pillar legs apart with clear gaps between them, its very long neck held up exactly where the model has it with one small head, and its one very long tail stretched out behind it. A single animal with four legs, one neck and one tail`,
  hydra: `${openMouth('rows of sharp teeth along both jaws')}, its four legs apart with clear gaps between them, its very long snake neck held up exactly where the model has it with one dragon head, and its one long tail stretched out behind it. A single wingless animal with four legs, one neck and one tail`,
  // Any word for a horse here gives the human half a horse's head or ears.
  centaur: `${heldOut}, all four legs apart, one tail hanging down behind. From the waist up it is an ordinary person: a human portrait face with a human nose and mouth, human skin on face, arms and hands, short hair or hair tied up in a knot, nothing hanging from the head over the neck or shoulders, the chest covered by clothes or armor. The waist continues into the body of a four-legged animal with hooves`,
  satyr: `${heldOut}. ${animalLegs}, one short tail hanging down behind it exactly where the model has it. From the waist up it is an ordinary person: a human face with a human nose and mouth, bare human skin without fur on face, neck, arms and hands, two goat horns on the head curving back exactly where the model has them, short hair or hair tied up in a knot, nothing hanging from the head over the neck or shoulders. A single creature with two arms, two legs and one tail, no human legs or feet and no trousers`,
  minotaur: `${heldOut}. ${animalLegs}, one long thin tail with a tuft hanging down behind it, clear of its legs and hands exactly where the model has it. From the waist up it has the body of a very strong man, with the head of a bull on a thick neck: a muzzle and two horns exactly where the model has them, and ${openMouth(ownTeeth)}. A single creature with one head, two arms, two legs and one tail, no human legs or feet and no trousers`,
  werewolf: `${heldOut}, each finger ending in a claw. It stands upright on two hind legs of a wolf exactly like the ones of the model: thick furry thighs, the knees bent forward, the hocks bent back, thin shins, each leg ending in one long paw with claws, flat on the ground, both legs apart with a clear gap between them, one bushy tail hanging down behind it, clear of its legs and hands exactly where the model has it. From the waist up it has the broad chest and long arms of a very strong man, covered in fur, with the head of a wolf on a thick neck: a long muzzle and two ears standing up exactly where the model has them, and ${openMouth('rows of sharp teeth along both jaws')}. A single creature with one head, two arms, two legs and one tail`,
  naga: 'the snake body lying on the ground in exactly the same curves and rising in front, and a human upper body from the waist up with one head and two arms, both arms held out to the sides and slightly down exactly where the model has them, clear of the body, hands open and empty with five straight fingers spread apart, turned exactly as on the model, a smooth head without hair, the neck and shoulders behind it bare of hair, ribbons, veils and jewelry, the chest covered by clothes or armor. A single naga: the human waist grows out of the raised front end of the snake body. No legs, two arms and one tail ending in a thin tip',
  arachne: 'seen from the front and from high above, looking down onto a flat floor on which all eight feet of the model stand, also the hind ones, its eight spider legs spread wide with clear gaps between them, and a human upper body from the waist up with two arms and one head: a human portrait face with human eyes, nose and mouth, and short hair or hair tied up in a knot on top, both arms held out to the sides and slightly down exactly where the model has them, clear of the body, hands open and empty with five straight fingers spread apart, turned exactly as on the model, the chest covered by clothes or armor. A single spider woman or man: the human waist grows out of the front of the spider body where its head would be. All eight legs are the ones the model already shows: add none, and keep the ground under and behind the body empty. There is no skirt and there are no human legs: under the spider body are only its legs. No spider head, exactly eight legs, four on each side, one round abdomen and two arms',
};
// A hybrid is drawn over a body and parts that were put together for it, so its wording is too.
const thickset = 'its body just as thick and heavy and its legs just as short, ';
const bodyShape = { heavy: thickset, bear: thickset, bull: thickset };
const ownTail = { legs: 'its one tail raised exactly where the model has it', heavy: 'its one tail raised exactly where the model has it', bear: 'its one tail just as short as on the model', bull: 'its one tail hanging down behind it exactly where the model has it', hanging: 'its one tail hanging down behind it exactly where the model has it' };
export const creatureParts = {
  'scorpion-tail': { place: 'tail', name: 'the tail of a scorpion', pose: 'one thick scorpion tail of hard segments that grows out of its rump in the same curve as on the model, up behind it and over its back, ending in a bulb with one stinger, clear of the body all the way. The scorpion tail takes the place of the tail it was born with: below it, behind the hind legs, there is only empty background' },
  'snake-tail': { place: 'tail', name: 'a live snake for a tail', pose: 'one thick snake with scales that grows out of its rump in the same curve as on the model, up behind it and over its back, and ends in the head of the snake, looking forward with its mouth closed, clear of the body all the way. The snake takes the place of the tail it was born with: below it, behind the hind legs, there is only empty background' },
  'goat-horns': { place: 'head', name: 'two goat horns', pose: 'two goat horns on its head curving back exactly where the model has them' },
  'bull-horns': { place: 'head', name: 'two bull horns', pose: bullHorns },
  antlers: { place: 'head', name: 'two antlers', pose: 'two branching deer antlers on its head exactly where the model has them, their tips thick and blunt', antlers: true },
  'feathered-wings': { place: 'back', name: 'two feathered wings', pose: 'its two feathered wings spread wide open and up to both sides exactly where the model has them, clear of its legs and tail', wings: true },
  'bat-wings': { place: 'back', name: 'two bat wings', pose: 'its two bat wings spread wide open and up to both sides exactly where the model has them, clear of its legs and tail, their skin solid and not see-through', wings: true },
};
function hybridPose(body, parts) {
  const has = place => parts.map(part => creatureParts[part]).find(part => part.place === place);
  // On two legs it can only have wings.
  if (creaturePose[body].includes(' A single creature with')) return creaturePose[body].replace(' A single creature with', ` On its back it has ${has('back').pose}, with empty background between each wing and its arms. A single creature with two wings,`);
  const extra = [has('head')?.pose ?? (body === 'bull' && ownHorns), has('back')?.pose, has('tail')?.pose ?? ownTail[body]].filter(Boolean);
  return `${bodyShape[body] ?? ''}${openMouth(ownTeeth)}, all four legs apart with clear gaps between them, ${extra.join(', and ')}. A single animal with four legs, one head${has('head') || body === 'bull' ? ` with exactly two ${has('head')?.antlers ? 'antlers' : 'horns'}` : ''}, ${has('back') ? 'two wings and ' : ''}one tail`;
}
const withStyle = style => style?.trim() ? `, style: ${style.trim()}` : '';
export const imageSizes = { square: [1024, 1024], portrait: [768, 1024], landscape: [1024, 768] };
export const imageAspects = Object.keys(imageSizes);

export const brief = {
  prop: (subject, style = defaultStyle) => `${subject}. A single object, the whole object in frame and centered, isolated on a plain light grey background, three-quarter view from slightly above, soft even neutral studio lighting, no cast shadows, no text. Game prop${withStyle(style)}. Realistic PBR materials.`,
  image: (subject, style = defaultStyle) => `${subject}. Flat straight-on front view filling the whole frame edge to edge, even neutral lighting, no frame or border, no cast shadows. Game texture or 2D artwork${withStyle(style)}.`,
  character: (subject, style = defaultStyle) => `Turn the grey mannequin into ${subject}. ${pose}, hands empty, all five fingers of each hand straight, spread apart and separate like the mannequin's, ${background}. Game character${withStyle(style)}. Realistic PBR materials.`,
  // Only the clothes are kept: a MetaHuman lends its own head and hands.
  garment: (subject, style = defaultStyle) => `Dress the grey mannequin in the outfit of ${subject}. Draw only clothing and armor. The mannequin's head, neck and hands stay bare and plain grey: no face, hair, hood, hat, helmet, mask or gloves. The collar ends below the neck and the sleeves reach the wrists. ${pose}, ${background}. Game character outfit${withStyle(style)}. Realistic PBR materials.`,
  // A horned monster on the legs of a rex gets the head of a bull and a second tail unless the model is called a dinosaur.
  creature: (subject, style = defaultStyle, body = 'legs', heads = 1, parts = [], build = body) => {
    // Naming limbs, feet or a stance makes a painter add legs to a snail, so only what walks is told. On stubs it can only hop.
    const legs = build === 'walker' ? 'Its legs are long enough to stride, each bends at clear joints and is seen in full, apart from the others, and they hold its body clear of the ground. ' : '';
    if (['any', 'winged'].includes(body)) return `${subject}, with exactly the anatomy the description says and nothing added to it. The whole creature is in frame and centered, isolated on a plain light grey background, in three-quarter view from slightly above, heading to the left and towards the camera. It rests calmly, its body straight and level, and nothing about it is folded, crossed or hidden behind something else. ${legs}${body === 'winged' ? 'Its wings are spread wide to its left and right, a little above level, and seen from tip to tip. ' : ''}Its mouth, if it has one, is wide open. Soft even neutral studio lighting, no cast shadows, no text. Game creature${withStyle(style)}. Realistic PBR materials.`;
    let pose = parts.length ? hybridPose(body, parts) : creaturePose[body];
    // FLUX draws horns wherever it reads the word, so a bull without them is described without it.
    if (hornless.test(subject) && pose.includes(ownHorns)) {
      subject = subject.replace(hornless, '').trim();
      pose = pose.replace(ownHorns, bareHead).replace(' with exactly two horns', '');
    }
    return `Turn the grey ${['centaur', 'satyr', 'minotaur', 'werewolf'].includes(body) ? 'figure' : body === 'rex' ? 'dinosaur model' : 'animal model'} into ${subject}. Keep exactly the same pose, size and position in the frame, the same three-quarter view, ${pose.replace(ownTeeth, grazers.includes(build) ? 'one even row of short flat teeth in each jaw' : ownTeeth)}, plain light grey background, soft even neutral studio lighting, no cast shadows, no text. ${/mouth wide open/.test(creaturePose[body]) ? `Its jaw hangs wide open and shows ${grazers.includes(build) ? 'only small flat teeth' : 'its teeth'}, its face is calm with open eyes, n` : /beak wide open/.test(creaturePose[body]) ? 'Its beak is wide open, its face is calm, n' : 'Mouth closed, n'}o long whiskers.${maned(subject, body) ? ' Its fur lies flat, and its mane is sculpted in a few big solid clumps like on a clay figure, without loose strands.' : ''}${heads > 1 ? ' Whatever the description says, draw it with exactly one head on one neck, like the model.' : ''} Game creature${withStyle(style)}. Realistic PBR materials.`;
  },
};
// A skin keeps the mesh, so its picture may only differ in color and material.
export const skinBrief = (kind, look) => {
  const thing = kind === 'prop' ? 'object' : kind;
  return `Repaint this ${thing} as: ${look}. Change only the colors and materials. Keep the exact same ${thing}, outline, position, size, camera angle and every shape detail. Plain light grey background, flat even lighting.`;
};
const figureBrief = (subject, style = defaultStyle) => `Turn the grey clay figure into this creature: ${subject}. Keep exactly the same pose, size and position in the frame, and the same three-quarter view. The clay is only a rough sketch of its form: give it the real shapes, surface and detail of what is described. Plain light grey background, soft even neutral studio lighting, no cast shadows, no text. Game creature${withStyle(style)}. Realistic PBR materials.`;
const changeBrief = change => `Change this picture: ${change}. Keep everything else exactly as it is: the same subject, shapes, colors, materials, pose, position, size in the frame, camera angle and light. The whole subject stays in frame on its plain light grey background. No text.`;
const imageChangeBrief = change => `Change this picture: ${change}. Keep everything else as it is: the same subject, composition, colors, style and light.`;
const markedBrief = 'Image 1 is the picture to change. Image 2 is the same picture with the area to change tinted red. What is new fills that area and stays inside it. Never draw the red tint. ';
// A local painter gets only the marked part to see, and draws tints and masks into the picture.
const closeUpBrief = change => `Change this close-up of a larger picture: ${change}. What is new is in the middle and fills most of it. Keep everything else exactly as it is: the same shapes, colors, materials, camera angle and light. No text.`;
// Parts drawn from the same picture of the whole fit each other.
const partBrief = part => `Image 1 shows a whole object. Draw only one part of it, taken off and alone: ${part}. Everything that belongs to the rest is gone, and where the part met the rest it ends cleanly, with the surface behind it visible. Keep the exact same design, colors, materials, wear, proportions, camera angle and scale as in image 1. The part is complete, centered and alone on the plain light grey background, flat even light, no text.`;
// The mesh model makes up whatever a picture doesn't show, so it gets the other side too.
// Naming what a back must not have makes painters draw it, so a creature hears nothing of locks and doors.
const backBrief = kind => kind === 'creature'
  ? 'Draw the exact same creature seen from the opposite side: the camera went half way around it at the same height. What pointed to the left and towards the camera now points to the right and away from it, so its back and the rear of its body are in view and its face is turned away. Same pose, size in the frame, shapes, number of limbs, colors, materials and wear. Nothing is added. Only the camera moved. Plain light grey background, flat even light, no text.'
  : `Draw the exact same ${kind === 'character' ? 'character seen from directly behind, like the back page of a character turnaround sheet: same pose, size and position in the frame, same clothes' : 'object seen from the opposite side, so its back is visible: the camera went half way around it at the same height. Same size in the frame, same shapes. What belongs on the front only, like a lock, a latch, a door or a label, is not on the back'}, colors, materials and wear. Only the camera moved. Plain light grey background, flat even light, no text.`;
// Pictures of a project's finished assets show how the next one should look. first is the number of the first one.
const exampleBrief = (count, first) => `Image${count > 1 ? `s ${first} to ${first + count - 1} show other assets` : ` ${first} shows another asset`} of the same game. Draw this one in exactly the same art style: the same outlines, shading, colors, wear and amount of detail. Do not copy the object, its parts or its outline. `;

// The reference can be anything, such as a screenshot of a level, so its light and surroundings must stay out.
const referenceBrief = 'Image 1 is only a reference. Take from it what the description below asks for. If the description names nothing, match its art style, colors, materials and wear, also where the style below says otherwise. Never copy its background, lighting, framing or anything else in it. The brief: ';

export const isGarment = ({ kind, assembly }) => kind === 'character' && assembly === 'metahuman-garment';

// What every painter is told, so any of them draws what the mesh step expects: one whole object on a plain background,
// lit flat. Characters and creatures are drawn over a picture of their pose, which comes before the examples, and body
// says which one a creature has, with parts the ones it has from other animals. over is a picture to change as the
// prompt says, with marked the same picture showing where, with part the whole that the prompt is a part of, with back
// the front of what to draw from behind, and original the asset a skin is for.
// figure is the grey picture a creature of any shape is painted over instead of its usual brief.
// reference is a picture to look at, for props drawn by OpenAI only and never with examples.
export function pictureBrief({ kind, prompt, style, assembly, body, build, heads, parts, over, marked, closeUp, part, back, original, figure, reference, examples = [] }) {
  if (back) return backBrief(kind);
  if (over) return part ? partBrief(prompt) : closeUp ? closeUpBrief(prompt) : (marked ? markedBrief : '') + (!marked && kind === 'image' ? imageChangeBrief(prompt) : changeBrief(prompt));
  if (original) return skinBrief(kind, prompt);
  const asked = figure ? figureBrief(prompt, style) : brief[isGarment({ kind, assembly }) ? 'garment' : kind](prompt, style, body, heads, parts, build);
  if (reference) return referenceBrief + asked;
  if (!examples.length) return asked;
  // FLUX.2 follows a word like realistic over the pictures.
  return exampleBrief(examples.length, ['prop', 'image'].includes(kind) || (['any', 'winged'].includes(body) && !figure) ? 1 : 2) + asked.replace(' Realistic PBR materials.', '');
}

// Draws with the ChatGPT plan's image model and returns PNG bytes. pose is the picture a new character or creature is
// drawn over.
export async function drawWithOpenAI({ takes, pose, signal, ...asked }) {
  const { kind, aspect, over, marked, reference, examples = [] } = asked;
  const paint = codexPainter(signal);
  const shape = { portrait: 'vertical portrait', landscape: 'horizontal landscape' }[aspect] ?? 'square';
  const ask = `Use your built-in image_gen tool once to draw one ${shape} image of this brief, then stop: ${pose ? `Image 1 is a grey ${kind === 'creature' ? 'animal model' : 'mannequin'}. ` : ''}${pictureBrief(asked)}`;
  const shown = (over ? [over, marked] : [pose, reference, ...examples]).filter(Boolean);
  // One request per picture, so a slow or refused one doesn't take the others with it.
  const drawn = await Promise.allSettled(Array.from({ length: takes }, () => paint(ask, shown)));
  const pictures = drawn.flatMap(({ value }) => value?.slice(0, 1) ?? []);
  if (!pictures.length) throw drawn[0].reason;
  return pictures;
}

// Draws with Google Gemini (Nano Banana) through agy and returns PNG bytes.
export async function drawWithGemini({ takes, pose, signal, ...asked }) {
  const { kind, aspect, over, marked, reference, examples = [] } = asked;
  const paint = agyPainter(signal);
  const shape = { portrait: '3:4 vertical portrait', landscape: '4:3 horizontal landscape' }[aspect] ?? '1:1 square';
  const ask = `${shape} image. ${pose ? `Image 1 is a grey ${kind === 'creature' ? 'animal model' : 'mannequin'}. ` : ''}${pictureBrief(asked)}`;
  const shown = (over ? [over, marked] : [pose, reference, ...examples]).filter(Boolean);
  // One request per picture, so a slow or refused one doesn't take the others with it.
  const drawn = await Promise.allSettled(Array.from({ length: takes }, () => paint(ask, shown)));
  const pictures = drawn.flatMap(({ value }) => value?.slice(0, 1) ?? []);
  if (!pictures.length) throw drawn[0].reason;
  return pictures;
}
