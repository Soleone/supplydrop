// The translator of a made-up game that counts health in hearts and fights in turns.
import { existsSync, readFileSync } from 'node:fs';

const { things } = JSON.parse(readFileSync(0, 'utf8'));
const { loot = {} } = JSON.parse(readFileSync('data/loot.json', 'utf8'));
const can = { heal: ['used'], strike: ['used', 'used hard'], loot: ['killed'] };
const hearts = health => health / 20;
const cards = [];
for (const { id, name, does = {} } of things) {
  for (const { ability, when, values } of Object.values(does)) {
    if (!can[ability]?.includes(when)) continue;
    if (ability === 'loot' && !loot[values.table]) {
      console.error(`${name} drops ${values.table}, which this game does not have`);
      process.exit(1);
    }
    cards.push({ of: id, ...(ability === 'heal' && { gives: hearts(values.amount) }), ...(ability === 'strike' && { takes: hearts(values.damage) }), ...(ability === 'loot' && { drops: values.table }) });
  }
}
console.log(JSON.stringify({ can, ids: Object.fromEntries(things.map(({ id }) => [id, `card-${id}`])), choices: { 'loot.table': Object.keys(loot) },
  files: { 'cards.json': cards, ...(existsSync('extra') && { 'more/extra.json': {} }) } }));
