import { lstatSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { nativePath } from './windows.js';

const hour = 3600_000;
// How long failed and interrupted work stays to look into. A crashed pack also tries again from the download it kept.
const pruneAfter = { pack: 72 * hour, fetch: 24 * hour, generated: 24 * hour, inventory: hour };

const hasQueue = db => db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fab_queue'").get();

/** Every folder in scratch; one that failed or interrupted work left behind has a kind, and the pack it was for. */
export async function scratchFolders(db, scratch, limits) {
  if (!scratch || !lstatSync(scratch, { throwIfNoEntry: false })?.isDirectory()) return [];
  const rows = hasQueue(db) ? db.prepare('SELECT id, state, workspace FROM fab_queue WHERE workspace IS NOT NULL').all() : [];
  const byPath = new Map(rows.map(row => [resolve(nativePath(row.workspace)), row]));
  const folders = (await readdir(scratch, { withFileTypes: true })).filter(entry => entry.isDirectory());
  return folders.map(({ name }) => {
    const path = resolve(scratch, name);
    const work = name !== 'fetch-cache' && /^(pack|fetch|generated|inventory)-/.exec(name)?.[1];
    const row = byPath.get(path);
    const changed = work && lstatSync(path, { throwIfNoEntry: false })?.mtimeMs;
    // A pack still in line goes on from its folder.
    if (!changed || Date.now() - changed < limits[work] || ['staging', 'indexed'].includes(row?.state)) return { name, path };
    const kind = { pack: `pack-${row?.state ?? 'orphan'}`, fetch: 'failed-fetch', generated: 'failed-import', inventory: 'inventory-leak' }[work];
    return { name, path, kind, packId: row?.id ?? null };
  });
}

/** Deletes one leftover, unless its pack was put back in line since it was found. */
export async function removeLeftover(db, { path, packId }) {
  if (packId && !db.prepare("UPDATE fab_queue SET workspace = NULL WHERE id = ? AND state NOT IN ('staging', 'indexed')").run(packId).changes) return false;
  await rm(path, { recursive: true, force: true });
  return true;
}

/** Deletes what failed and interrupted work left behind a while ago. Call under the scratch editor lock. */
export async function pruneLeftovers(db, scratch) {
  for (const folder of await scratchFolders(db, scratch, pruneAfter)) {
    if (!folder.kind) continue;
    try { await removeLeftover(db, folder); }
    catch (error) { console.error(`supplydrop: could not delete ${folder.path} yet: ${error.message}`); }
  }
}
