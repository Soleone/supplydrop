import { randomUUID } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ingestCatalog } from './catalog.js';
import { nativePath } from './windows.js';

export const plugin = 'Interactives';

// Where Unreal looks for a project's plugins. A game names the plugin's own folder instead of having a copy of it.
function pluginFolders(project, game) {
  const root = dirname(project);
  const elsewhere = game.AdditionalPluginDirectories ?? [];
  return [join(root, 'Plugins'), ...elsewhere.map(folder => resolve(root, nativePath(folder.replaceAll('\\', '/'))))];
}

const descriptor = project => existsSync(project) ? JSON.parse(readFileSync(project, 'utf8')) : {};
const disabled = game => game.Plugins?.some(entry => entry.Name === plugin && entry.Enabled === false);

export function pluginFolder(project, game = descriptor(project)) {
  if (disabled(game)) return;
  return pluginFolders(project, game).find(folder => existsSync(join(folder, plugin, `${plugin}.uplugin`)));
}

// Where Supplydrop has Unreal write down a game's own interactives (game-interactives.js).
export const gameExport = project => join(dirname(project), 'Saved', 'Supplydrop', plugin, 'catalog.json');

// A plugin writes down its interactives, with their settings and meshes, each time one changes (Tools/export_preview.py in
// its repo).
function interactiveCatalogs(project) {
  const game = descriptor(project);
  if (disabled(game)) return [];
  const catalogs = pluginFolders(project, game).flatMap(folder =>
    globSync('*/Preview/catalog.json', { cwd: folder }).map(file => join(folder, file)));
  return [...catalogs, gameExport(project)].filter(file => existsSync(file));
}

// Ingest replaces a whole pack, including its package graph. A project name can also be a library pack name.
export function checkInteractivePack(db, pack) {
  const conflict = db.prepare(`SELECT 1 FROM assets WHERE pack = ? AND kind != 'interactive' AND source ->> '$.plugin' IS NOT ?
    UNION ALL SELECT 1 FROM packages WHERE pack = ?
    UNION ALL SELECT 1 FROM rigs WHERE pack = ? LIMIT 1`).get(pack, plugin, pack, pack);
  if (conflict) throw new Error(`${pack} is already a library pack. Reading interactives would replace its assets`);
}

// Takes in what a project and its plugins have to show. Two games can have different versions of a plugin: the newest stays.
export async function takeInteractives(db, previewDir, project) {
  for (const file of interactiveCatalogs(project)) {
    const catalog = JSON.parse(readFileSync(file, 'utf8'));
    const { pack, assets } = catalog;
    const game = file === gameExport(project);
    const name = basename(project, '.uproject');
    if (game && (pack !== name || pack === plugin)) {
      throw new Error(`Cannot use the ${pack} export for ${name}. Read the game's interactives from Unreal again`);
    }
    checkInteractivePack(db, pack);
    const newest = assets.map(({ metadata }) => metadata?.exportedAt ?? '').sort().at(-1);
    const { known } = db.prepare("SELECT max(source ->> '$.exportedAt') AS known FROM assets WHERE pack = ? AND kind = 'interactive'").get(pack);
    // A game has one authoritative export. Removing its last Blueprint leaves no timestamp.
    const changed = game && !assets.length ? known !== null : !known || newest > known;
    if (changed) await ingestCatalog(db, file, previewDir, catalog);
  }
}

// Draws the interactives that have no picture of how they are now, which only the browser can.
export async function drawInteractives(db, previewDir, signal) {
  const { renderAssets } = await import('./render.js');
  const ids = db.prepare("SELECT id FROM assets WHERE kind = 'interactive'").all().map(({ id }) => id);
  return renderAssets(db, previewDir, { ids, signal, executablePath: process.env.SUPPLYDROP_CHROME });
}

const text = value => typeof value === 'string' && value.trim() !== '';

// Notes on interactives, each a file beside the catalog with a picture of what it is about, for whoever changes them next.
export function noteStore(db) {
  const root = `${db.location()}.notes`;
  const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
  const write = note => {
    mkdirSync(root, { recursive: true });
    const file = join(root, `${note.id}.json`);
    writeFileSync(`${file}.part`, `${JSON.stringify(note, null, 2)}\n`);
    renameSync(`${file}.part`, file);
    return shown(note);
  };
  const shown = note => {
    const picture = join(root, `${note.id}.png`);
    return { ...note, ...existsSync(picture) && { picture } };
  };
  return {
    // The open ones, oldest first.
    list: ({ pack, path } = {}) => globSync('*.json', { cwd: root }).map(read)
      .filter(note => !note.doneAt && (!pack || note.pack === pack) && (!path || note.path === path))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(shown),
    add({ pack, path, text: words, settings = {}, before, picture }) {
      const asset = db.prepare("SELECT name, source FROM assets WHERE pack = ? AND path = ? AND kind = 'interactive'").get(pack ?? null, path ?? null);
      if (!asset) throw new Error('No such asset to leave a note on');
      if (!text(words)) throw new Error('Write what the note should say');
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Expected the settings as an object');
      if (before !== undefined && (!before || typeof before !== 'object' || Array.isArray(before))) throw new Error('Expected the original values by setting');
      const { interactive, exportedAt } = JSON.parse(asset.source);
      const png = picture === undefined ? null : /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(picture)?.[1];
      if (png === undefined) throw new Error('Expected the picture as a PNG');
      const id = randomUUID().slice(0, 8);
      if (png) {
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, `${id}.png`), Buffer.from(png, 'base64'));
      }
      return write({ id, pack, path, name: asset.name, type: interactive?.type, exportedAt, text: words.trim(),
        before, settings, createdAt: new Date().toISOString() });
    },
    done(id) {
      if (!/^[0-9a-f]{8}$/.test(id) || !existsSync(join(root, `${id}.json`))) throw new Error(`No note ${id}`);
      return write({ ...read(`${id}.json`), doneAt: new Date().toISOString() });
    },
  };
}
