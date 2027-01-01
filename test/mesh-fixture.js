import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCatalog } from '../src/catalog.js';
import { customPacks } from '../src/custom-packs.js';
import { meshJobs } from '../src/mesh-generate.js';
import sharp from 'sharp';

// A test that forgets to choose the local painter must fail, not draw or ask on someone's plan.
process.env.SUPPLYDROP_CODEX = '/no-codex-in-tests';
process.env.SUPPLYDROP_CLAUDE = '/no-claude-in-tests';
process.env.SUPPLYDROP_AGY = '/no-agy-in-tests';
process.env.SUPPLYDROP_MESH_WORKER = fileURLToPath(new URL('./fake-mesh-worker.mjs', import.meta.url));

// The mesh service outlives its jobs, so each test ends the one it started.
export function startJobs(t, db, previews, packs) {
  const meshes = meshJobs(db, previews, packs, {});
  t.after(() => meshes.shutdown());
  return meshes;
}

export function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'supplydrop-mesh-'));
  const file = join(directory, 'catalog.sqlite');
  const db = openCatalog(file);
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const packs = customPacks(db, file);
  const pack = packs.create('Dungeon Props');
  return { db, directory, previews: `${file}.previews`, packs, pack, meshes: startJobs(t, db, `${file}.previews`, packs) };
}

// Works on a master, or makes an asset in one go and saves it. Resolves to the job.
export const run = async (meshes, { action, ...input }) => {
  const job = action ? meshes.master({ action, ...input })
    : await meshes.draft({ action: 'new', imageModel: 'flux2', takes: 1, ...(input.kind === 'prop' && { size: 1 }), auto: true, ...input })
      .then(({ id }) => meshes.list().jobs.find(job => job.draft === id));
  await meshes.wait();
  return job;
};

// Draws one picture, then is at its usage limit.
export async function fakeCodex(t, directory) {
  const home = join(directory, 'codex-home');
  const png = join(directory, 'drawn.png');
  writeFileSync(png, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).png().toBuffer());
  const codex = join(directory, 'codex');
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0); }
fs.writeFileSync(${JSON.stringify(join(directory, 'asked.json'))}, JSON.stringify({ args: process.argv, images: fs.readdirSync('.').map(name => fs.readFileSync(name, 'base64')) }));
fs.mkdirSync(${JSON.stringify(join(home, 'generated_images'))}, { recursive: true });
try { fs.mkdirSync(${JSON.stringify(join(home, 'generated_images', 't1'))}); }
catch { console.error("You've hit your usage limit. Try again in 2 hours."); process.exit(1); }
fs.copyFileSync(${JSON.stringify(png)}, ${JSON.stringify(join(home, 'generated_images', 't1', 'a.png'))});
console.log(JSON.stringify({ type: 'thread.started', thread_id: 't1' }));`, { mode: 0o755 });
  const env = { SUPPLYDROP_CODEX: process.env.SUPPLYDROP_CODEX, CODEX_HOME: process.env.CODEX_HOME };
  t.after(() => Object.entries(env).forEach(([name, value]) => value === undefined ? delete process.env[name] : process.env[name] = value));
  Object.assign(process.env, { SUPPLYDROP_CODEX: codex, CODEX_HOME: home });
}

// Draws one picture through agy (Gemini / Nano Banana), then reports image generation quota exhausted.
export async function fakeAgy(t, directory, { limitAfter = 1 } = {}) {
  const home = join(directory, 'agy-home');
  const png = join(directory, 'agy-drawn.png');
  const counter = join(directory, 'agy-count.txt');
  writeFileSync(png, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#6a8' } }).png().toBuffer());
  writeFileSync(counter, '0');
  const agy = join(directory, 'agy');
  writeFileSync(agy, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const count = Number(fs.readFileSync(${JSON.stringify(counter)}, 'utf8')) + 1;
fs.writeFileSync(${JSON.stringify(counter)}, String(count));
fs.writeFileSync(${JSON.stringify(join(directory, 'agy-asked.json'))}, JSON.stringify({ args: process.argv, images: fs.readdirSync('.').map(name => fs.readFileSync(name, 'base64')) }));
const id = '11111111-1111-4111-8111-' + String(count).padStart(12, '0');
const brain = path.join(${JSON.stringify(home)}, 'brain', id);
fs.mkdirSync(path.join(brain, '.system_generated', 'logs'), { recursive: true });
if (count > ${Number(limitAfter)}) {
  fs.writeFileSync(path.join(brain, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ created_at: new Date().toISOString(), error: 'You have exhausted your image generation quota. Quota will reset after 2h.' }) + '\\n');
} else {
  fs.writeFileSync(path.join(brain, '.system_generated', 'logs', 'transcript.jsonl'), JSON.stringify({ created_at: new Date().toISOString() }) + '\\n');
  fs.copyFileSync(${JSON.stringify(png)}, path.join(brain, 'generated.png'));
}
console.log(JSON.stringify({ type: 'tool', path: '/brain/' + id + '/generated.png' }));`, { mode: 0o755 });
  const env = { SUPPLYDROP_AGY: process.env.SUPPLYDROP_AGY, AGY_HOME: process.env.AGY_HOME };
  t.after(() => Object.entries(env).forEach(([name, value]) => value === undefined ? delete process.env[name] : process.env[name] = value));
  Object.assign(process.env, { SUPPLYDROP_AGY: agy, AGY_HOME: home });
}

// Claude writing Blender code: each turn is what one session does. It writes the code, looks at it through the server it was
// given, and ends well or with a problem.
export function buildingClaude(t, directory, turns) {
  const claude = join(directory, 'claude');
  const state = join(directory, 'turns.json');
  writeFileSync(state, JSON.stringify({ turns, asked: [] }));
  writeFileSync(claude, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'auth') { console.log(JSON.stringify({ authMethod: 'claude.ai' })); process.exit(0); }
const say = event => console.log(JSON.stringify(event));
const state = JSON.parse(fs.readFileSync(${JSON.stringify(state)}));
const { code, clips, look = ['final'], problem } = state.turns.shift();
const { command, args: more } = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.blender;
const server = require('node:child_process').spawn(command, more, { stdio: ['pipe', 'pipe', 'inherit'] });
const asked = { prompt: fs.readFileSync(0, 'utf8'), found: fs.existsSync('build.py') ? fs.readFileSync('build.py', 'utf8') : null, foundClips: fs.existsSync('clips.py') ? fs.readFileSync('clips.py', 'utf8') : null, args, answers: [] };
if (code) fs.writeFileSync('build.py', code);
if (clips) fs.writeFileSync('clips.py', clips);
look.forEach((mode, id) => {
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__blender__look', input: { mode } }] } });
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'look', arguments: { mode } } }) + '\\n');
});
const done = () => {
  server.stdin.end();
  state.asked.push(asked);
  fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify(state));
  say({ type: 'result', subtype: 'success', is_error: Boolean(problem), result: problem ?? 'Built it', total_cost_usd: 0.5 });
};
if (!look.length) done();
else require('node:readline').createInterface({ input: server.stdout }).on('line', line => {
  asked.answers.push(JSON.parse(line).result);
  if (asked.answers.length === look.length) done();
});`, { mode: 0o755 });
  const before = process.env.SUPPLYDROP_CLAUDE;
  t.after(() => { process.env.SUPPLYDROP_CLAUDE = before; });
  process.env.SUPPLYDROP_CLAUDE = claude;
  return () => JSON.parse(readFileSync(state, 'utf8')).asked;
}

export const lid = { action: 'new', kind: 'prop', prompt: 'Chest Lid', size: 1, pivot: 'lid', imageModel: 'flux2', takes: 1, check: true };

// Codex answering questions: answers(n) is the JSON for the nth question, or an error message.
export function seeingCodex(t, directory, answers) {
  const codex = join(directory, 'seeing-codex');
  writeFileSync(join(directory, 'answers.json'), JSON.stringify(answers));
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0); }
const file = ${JSON.stringify(join(directory, 'answers.json'))};
const [answer, ...rest] = JSON.parse(fs.readFileSync(file));
// several may ask at once, and none may read half a file
fs.writeFileSync(file + process.pid, JSON.stringify(rest));
fs.renameSync(file + process.pid, file);
if (!answer) { console.error('No answer left'); process.exit(1); }
fs.writeFileSync('answer.json', JSON.stringify(answer));`, { mode: 0o755 });
  const before = process.env.SUPPLYDROP_CODEX;
  t.after(() => { process.env.SUPPLYDROP_CODEX = before; });
  process.env.SUPPLYDROP_CODEX = codex;
}
export const mesh = (usable, colors = '') => ({ usable, reason: usable ? 'fine' : 'a hole', colors });
