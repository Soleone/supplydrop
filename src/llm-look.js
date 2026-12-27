import { spawn } from 'node:child_process';
import { lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import sharp from 'sharp';

// What a language model looks at its Blender code with: an MCP server with one tool, which src/llm-builder.js names in the
// agent's command. That saves giving the agent a shell. node llm-look.js <folder with build.py> <picture> <command as JSON> <pictures to
// go by as JSON>; the command starts Blender in its sandbox, and the picture shows the user what the model saw last.
const [folder, shown, command, given] = process.argv.slice(2);
const [program, ...before] = JSON.parse(command);
const pictures = JSON.parse(given);
const minutes = 15;
const modes = ['sides', 'close', 'clips', 'final', ...(pictures.length ? ['pictures'] : [])];
const number = description => ({ type: 'number', description });
const tool = {
  name: 'look',
  description: 'Runs build.py in Blender and returns measurements and a picture.',
  inputSchema: { type: 'object', required: ['mode'], properties: {
    mode: { type: 'string', enum: modes },
    x: number('close: the spot to look at, in meters'), y: number('close'), z: number('close'),
    size: number('close: how many meters fit in the picture'),
    yaw: number('close: 0 is the front, 90 its left side'), pitch: number('close: degrees from above') } },
};
let running;

function blender(args) {
  return new Promise(resolve => {
    let output = '';
    running = spawn(program, [...before, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: minutes * 60_000, killSignal: 'SIGKILL' });
    for (const stream of [running.stdout, running.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-200_000); });
    running.on('error', error => resolve({ code: 1, output: error.message }));
    running.on('close', (code, signal) => resolve({ code, output: signal ? `${output}\nStopped after ${minutes} minutes` : output }));
  });
}

const small = file => sharp(file).resize(1568, 1568, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
const image = picture => ({ type: 'image', mimeType: 'image/jpeg', data: picture.toString('base64') });

async function look({ mode, x, y, z, size, yaw = 30, pitch = 24 }) {
  if (!modes.includes(mode)) throw new Error(`Choose a mode: ${modes.join(', ')}`);
  if (mode === 'pictures') return (await Promise.all(pictures.map(small))).map(image);
  const spot = mode === 'close' ? [x, y, z, size, yaw, pitch] : [];
  if (!spot.every(Number.isFinite)) throw new Error('close needs x, y, z and size');
  // What build.py leaves behind may be a link to somewhere else.
  if (!lstatSync(join(folder, 'build.py'), { throwIfNoEntry: false })?.isFile()) throw new Error('Write build.py first');
  const { code, output } = await blender(['-P', 'check.py', '--', '.', mode, ...spot.map(String)]);
  if (code !== 0) throw new Error(output.trim().split(/\r?\n/).slice(-25).join('\n'));
  const file = join(folder, `${mode}.png`);
  if (!lstatSync(file).isFile()) throw new Error('No picture came out');
  const picture = await small(file);
  writeFileSync(shown, picture);
  return [{ type: 'text', text: output.split(/\r?\n/).findLast(line => line.startsWith('REPORT ')) ?? '' }, image(picture)];
}

const answers = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'blender', version: '1' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: [tool] }),
  'tools/call': ({ arguments: asked = {} }) => look(asked).then(content => ({ content }), error => ({ content: [{ type: 'text', text: error.message }], isError: true })),
};

// One look at a time: they all write to the same folder.
let last = Promise.resolve();
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  last = last.then(async () => {
    const answer = answers[method] ? { result: await answers[method](params) } : { error: { code: -32601, message: `No ${method}` } };
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...answer })}\n`);
  });
}).on('close', () => {
  running?.kill('SIGKILL');
  process.exit();
});
