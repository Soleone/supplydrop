// The translator of a made-up game that counts health in hearts and fights in turns.
import { existsSync, readFileSync } from 'node:fs';

const { things } = JSON.parse(readFileSync(0, 'utf8'));
const { loot = {} } = JSON.parse(readFileSync('data/loot.json', 'utf8'));
const can = { heal: ['used'], strike: ['used', 'used hard'] };
const hearts = health => health / 20;
const cards = [];
for (const { id, name, does = {}, holds = [] } of things) {
  for (const { ability, when, values } of Object.values(does)) {
    if (!can[ability]?.includes(when)) continue;
    cards.push({ of: id, ...(ability === 'heal' && { gives: hearts(values.amount) }), ...(ability === 'strike' && { takes: hearts(values.damage) }) });
  }
  const lost = holds.find(line => line.loot && !loot[line.loot]);
  if (lost) {
    console.error(`${name} holds ${lost.loot}, which this game does not have`);
    process.exit(1);
  }
  if (holds.length) cards.push({ of: id, holds: holds.map(({ thing, item, loot: table, count = 1 }) => table ? `a roll of ${table}` : `${count} ${thing ? `card-${thing}` : item}`) });
}
console.log(JSON.stringify({ can, ids: Object.fromEntries(things.map(({ id }) => [id, `card-${id}`])), choices: { 'holds.loot': Object.keys(loot) },
  files: { 'cards.json': cards, ...(existsSync('extra') && { 'more/extra.json': {} }) } }));
