import { randomUUID } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { nativePath } from './windows.js';
import { ingest } from './catalog.js';

// The Interactives plugin of a project writes down its interactives, with their settings and meshes, each time one changes
// (Tools/export_preview.py in its repo). A game has the plugin's repo as a submodule, one folder deeper.
export function interactiveCatalogs(project) {
  const root = dirname(project);
  const shared = existsSync(project) ? JSON.parse(readFileSync(project, 'utf8')).AdditionalPluginDirectories ?? [] : [];
  const folders = [join(root, 'Plugins'), ...shared.map(folder => resolve(root, nativePath(folder)))];
  return folders.flatMap(cwd => globSync(['*/Preview/catalog.json', '*/Plugins/*/Preview/catalog.json'], { cwd })
    .map(file => join(cwd, file)));
}

// Takes in what a project's plugins have to show. Two games can have different versions of a plugin: the newest stays.
export async function takeInteractives(db, previewDir, project) {
  for (const file of interactiveCatalogs(project)) {
    const { pack, assets } = JSON.parse(readFileSync(file, 'utf8'));
    const newest = assets.map(({ metadata }) => metadata?.exportedAt ?? '').sort().at(-1);
    const { known } = db.prepare("SELECT max(source ->> '$.exportedAt') AS known FROM assets WHERE pack = ? AND kind = 'interactive'").get(pack);
    if (!known || newest > known) await ingest(db, file, previewDir);
  }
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
    add({ pack, path, text: words, settings = {}, picture }) {
      const asset = db.prepare('SELECT name FROM assets WHERE pack = ? AND path = ?').get(pack ?? null, path ?? null);
      if (!asset) throw new Error('No such asset to leave a note on');
      if (!text(words)) throw new Error('Write what the note should say');
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Expected the settings as an object');
      const png = picture === undefined ? null : /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(picture)?.[1];
      if (png === undefined) throw new Error('Expected the picture as a PNG');
      const id = randomUUID().slice(0, 8);
      if (png) {
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, `${id}.png`), Buffer.from(png, 'base64'));
      }
      return write({ id, pack, path, name: asset.name, text: words.trim(), settings, createdAt: new Date().toISOString() });
    },
    done(id) {
      if (!/^[0-9a-f]{8}$/.test(id) || !existsSync(join(root, `${id}.json`))) throw new Error(`No note ${id}`);
      return write({ ...read(`${id}.json`), doneAt: new Date().toISOString() });
    },
  };
}
