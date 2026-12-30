import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { applyFetch, findProject, planFetch, projectAsset, projectEditor, projects } from './fetch.js';
import { checkInteractivePack, drawInteractives, gameExport, plugin, pluginFolder, takeInteractives } from './interactives.js';
import { requireClosed } from './mesh-update.js';
import { findUnrealEditor, windowsPath } from './ue-metahuman.js';

const exec = promisify(execFile);

// Has a game use the plugin from where it is, so there is one copy of it for every game.
export async function usePlugin(db, name) {
  const { file } = findProject(db, name);
  if (pluginFolder(file)) throw new Error(`${name} has the ${plugin} plugin already`);
  const text = readFileSync(file, 'utf8');
  const game = JSON.parse(text);
  const entry = game.Plugins?.find(({ Name }) => Name === plugin);
  if (entry) entry.Enabled = true;
  else (game.Plugins ??= []).push({ Name: plugin, Enabled: true });
  if (!pluginFolder(file, game)) {
    const sources = projects(db).filter(project => project.interactives);
    if (!sources.length) throw new Error(`Add a project that uses the ${plugin} plugin first, such as its own InteractivesDemo.uproject, so Supplydrop knows where it is`);
    const engine = game.EngineAssociation ?? '';
    const from = sources.find(project => project.engine === engine);
    if (!from) throw new Error(`No project with the ${plugin} plugin uses Unreal ${engine}. Add one that matches ${name}`);
    // Relative, so it also works for a copy of both. Another drive has no relative path.
    const folder = win32.relative(windowsPath(dirname(file)), windowsPath(pluginFolder(from.file))).replaceAll('\\', '/');
    (game.AdditionalPluginDirectories ??= []).push(folder);
  }
  await requireClosed(file);
  if (readFileSync(file, 'utf8') !== text) throw new Error(`${name} changed while checking Unreal. Try again`);
  const written = `${JSON.stringify(game, null, '\t')}\n`;
  const part = `${file}.${randomUUID()}.part`;
  try {
    writeFileSync(part, text.includes('\r\n') ? written.replaceAll('\n', '\r\n') : written);
    renameSync(part, file);
  } finally { rmSync(part, { force: true }); }
  return projects(db);
}

const inUnreal = path => `${path}.${basename(path)}`;

// Reads a game's interactives into the catalog, after saving one there when that was asked for. A mesh from elsewhere in the
// library is fetched first.
export function planInteractives(db, { project: name, interactives: { save } }) {
  const { file: project } = findProject(db, name);
  if (!pluginFolder(project)) throw new Error(`Add the ${plugin} plugin to ${name} first, under Projects`);
  if (name === plugin) throw new Error(`The project and the ${plugin} plugin need different names`);
  checkInteractivePack(db, name);
  const plan = { project, packs: [], blockers: [], interactives: { name } };
  if (!save) return plan;
  const { pack, path, to, values } = save;
  const source = db.prepare("SELECT source FROM assets WHERE pack = ? AND path = ? AND kind = 'interactive'").get(pack, path);
  if (!source) throw new Error(`No interactive ${path} in ${pack}`);
  if (![plugin, name].includes(pack)) throw new Error(`${path} belongs to ${pack}, so ${name} can't build on it`);
  if (!to && pack !== name) throw new Error("Give it a name of its own. The plugin's own stay as they are for every game");
  if (to !== undefined && !/^\/Game(\/\w+)*\/BP_\w+$/.test(to)) throw new Error('Give a place such as /Game/World/BP_CryptDoor, with a name that starts with BP_');
  if (to && existsSync(join(dirname(project), 'Content', `${to.slice(6)}.uasset`))) throw new Error(`${to} exists already`);
  if (!values || typeof values !== 'object') throw new Error('Expected the changed values by setting');
  // A mesh from another pack is written as its pack and path.
  const picked = Object.values(values).filter(value => typeof value === 'string' && value.includes('\n')).map(value => value.split('\n'))
    .filter(([from]) => ![plugin, name].includes(from)).map(([from, mesh]) => ({ pack: from, path: mesh }));
  const missing = [...new Map(picked.map(mesh => [`${mesh.pack}\n${mesh.path}`, mesh])).values()].filter(mesh => !projectAsset(project, mesh));
  const fetch = missing.length && planFetch(db, missing, project, 'inherit', undefined, { keepExisting: true });
  return { ...plan, ...(fetch && { fetch, packs: fetch.packs, generated: fetch.generated, blockers: fetch.blockers }), interactives: { name, save } };
}

export async function applyInteractives(plan, options) {
  const { project, interactives: { name, save } } = plan;
  if (plan.blockers.length) throw new Error(`Can't save this: ${plan.blockers.join('; ')}`);
  const fetched = plan.fetch ? await applyFetch(plan.fetch, options) : { project, copied: [] };
  options.signal?.throwIfAborted();
  options.onPhase?.(save ? 'saving' : 'reading');
  const steps = [];
  if (save) {
    const values = Object.fromEntries(Object.entries(save.values).map(([setting, value]) => {
      if (typeof value !== 'string' || !value.includes('\n')) return [setting, value];
      const [pack, path] = value.split('\n');
      return [setting, [plugin, name].includes(pack) ? path : inUnreal(projectAsset(project, { pack, path }))];
    }));
    steps.push(`interactives_preview.save(**json.loads(${JSON.stringify(JSON.stringify({ source: save.path, to: save.to ?? null, values }))}))`);
  }
  const out = gameExport(project);
  steps.push(`{'interactives': len(interactives_preview.export('/Game', ${JSON.stringify(name)}, ${JSON.stringify(windowsPath(dirname(out)).replaceAll('\\', '/'))}))}`);
  await runPython(project, ['import json', 'import interactives_preview', ...steps].join('\n'), options);
  options.onPhase?.('drawing');
  await takeInteractives(options.db, options.previewDir, project);
  const { failed } = await drawInteractives(options.db, options.previewDir, options.signal);
  const warning = [fetched.warning, ...failed.map(({ path, error }) => `No picture of ${path}: ${error}`)].filter(Boolean).join('\n');
  return { ...fetched, interactives: JSON.parse(readFileSync(out, 'utf8')).assets.filter(({ kind }) => kind === 'interactive').length,
    ...(save && { saved: save.to ?? save.path.split('.')[0] }), ...(warning && { warning }) };
}

// In the editor that has the project open, or in one that starts for this and closes again.
export async function runPython(project, script, { signal }) {
  const open = await projectEditor(project);
  if (open?.python) return open.python(script, 30 * 60_000);
  if (open) throw new Error(`Close ${basename(project)} in Unreal and try again. ${open.warning}`);
  const editor = findUnrealEditor();
  if (!editor) throw new Error('Choose Unreal Engine 5.9 in Settings under Unreal and Fab, or open the project in Unreal');
  const run = { signal, windowsHide: true, timeout: 30 * 60_000, maxBuffer: 64 << 20 };
  // A game builds the plugin into its own folder, so it has none before its first build and an old one after a change.
  // -gather: a build that remembers its plugins leaves out one that came since.
  const [target] = globSync('Source/*Editor.Target.cs', { cwd: dirname(project) }).map(name => basename(name, '.Target.cs'));
  try {
    // cmd.exe loses its way with two paths that have spaces.
    const quoted = path => `'${windowsPath(path).replaceAll("'", "''")}'`;
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `& ${quoted(join(dirname(editor), '..', '..', 'Build', 'BatchFiles', 'Build.bat'))} ${target ?? 'UnrealEditor'} Win64 Development -Project=${quoted(project)} -WaitMutex -NoHotReloadFromIDE -gather; exit $LASTEXITCODE`],
      { ...run, ...(process.platform !== 'win32' && { cwd: '/mnt/c' }) });
  } catch (error) {
    signal?.throwIfAborted();
    const said = error.stdout?.split('\n').find(line => /\berror\b/i.test(line))?.trim();
    throw new Error(`Unreal could not build ${basename(project)}: ${said || error.message.split('\n')[0]}`, { cause: error });
  }
  const file = join(dirname(gameExport(project)), 'run.py');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, script);
  try {
    await exec(join(dirname(editor), 'UnrealEditor-Cmd.exe'), [windowsPath(project), '-run=pythonscript', `-script=${windowsPath(file).replaceAll('\\', '/')}`,
      '-AllowCommandletRendering', '-nosound', '-unattended', '-nop4', '-nosplash', '-stdout'], run);
  } catch (error) {
    signal?.throwIfAborted();
    const said = error.stdout?.split('\n').filter(line => line.includes('LogPython: Error')).at(-1)?.replace(/^.*LogPython: Error: /, '').trim();
    throw new Error(`Unreal could not do it: ${said || `it stopped on its own, see ${join(dirname(project), 'Saved', 'Logs', basename(project, '.uproject'))}.log`}`, { cause: error });
  } finally { rmSync(file, { force: true }); }
}
