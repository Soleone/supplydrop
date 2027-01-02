import { execFile, spawn } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { agentReady, claudeExecutable, codexExecutable, parseVision, usageLimit } from './labelers.js';
import { agentCommand } from './windows.js';

// Lets a language model build an asset with Blender code, which needs no picture, no mesh model and no graphics card.
// mesh/llm/README.md says how and how well it works.
const ours = name => fileURLToPath(new URL(`../mesh/${name}`, import.meta.url));
const looker = fileURLToPath(new URL('./llm-look.js', import.meta.url));
const scripts = ['llm/check.py', 'llm/stage.py', 'llm/to_fbx.py', 'collision.py', 'creature/fbx.py', 'creature/glass.py'];
// Longer than llm-look.js gives Blender.
const lookSeconds = 1000;
const doing = { sides: 'Looking at it from all sides', close: 'Looking closely', clips: 'Looking at its movements', final: 'Making the game mesh', pictures: 'Looking at the pictures it goes by' };

/** Extracts token counts from a provider's terminal stream event, if reported. */
export function parseAgentUsage(provider, event) {
  const usage = event?.usage;
  if (!usage || typeof usage !== 'object') return undefined;
  if (provider === 'claude') {
    const input = Number(usage.input_tokens ?? 0);
    const output = Number(usage.output_tokens ?? 0);
    const cached = Number(usage.cache_read_input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0);
    return (input || output || cached) ? { input, output, cached } : undefined;
  }
  if (provider === 'codex') {
    const input = Number(usage.input_tokens ?? 0);
    const output = Number(usage.output_tokens ?? 0);
    const cached = Number(usage.cached_input_tokens ?? 0);
    return (input || output || cached) ? { input, output, cached } : undefined;
  }
  return undefined;
}

const addTokens = (a, b) => !b ? a : {
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
  cached: (a?.cached ?? 0) + b.cached,
};

/** Editable per-model guardrails from mesh/llm/hints.json, leaving top models uncluttered. */
export function modelHints(model = '') {
  const file = ours('llm/hints.json');
  if (!isFile(file)) return { keys: [], lines: [] };
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const lower = String(model).toLowerCase();
  const keys = [];
  const lines = [...(data.default ?? [])];
  if (lines.length) keys.push('default');
  for (const [key, entries] of Object.entries(data.byModel ?? {})) {
    if (lower.includes(key.toLowerCase()) && Array.isArray(entries) && entries.length) {
      keys.push(key);
      lines.push(...entries);
    }
  }
  return { keys, lines };
}

/** Assembles the Blender-agent prompt and lists every context source pulled into it for pipeline transparency. */
export function buildPrompt({ request, reference, examples = [], clipsOnly, creature, change, goesOn, writtenName = 'build.py', model = '' }) {
  const brief = readFileSync(ours('llm/brief.md'), 'utf8');
  const gotchasFile = ours('llm/gotchas.md');
  const gotchas = isFile(gotchasFile) ? readFileSync(gotchasFile, 'utf8') : '';
  const hints = modelHints(model);
  const context = [
    { label: 'Core brief', source: 'mesh/llm/brief.md', chars: brief.length },
    ...(gotchas ? [{ label: 'Gotchas playbook', source: 'mesh/llm/gotchas.md', chars: gotchas.length }] : []),
    ...(hints.lines.length ? [{ label: `Model hints (${hints.keys.join(', ')})`, source: 'mesh/llm/hints.json', chars: hints.lines.join('\n').length }] : []),
    ...(reference ? [{ label: 'Reference picture', source: basename(reference) }] : []),
    ...(!reference && examples.length ? [{ label: `Style examples (${examples.length})`, source: examples.map(file => basename(file)).join(', ') }] : []),
    ...(creature ? [{ label: 'Existing rigged creature', source: basename(creature) }] : []),
  ];
  const prompt = [
    brief,
    gotchas,
    hints.lines.length && `Additional checks for this model:\n${hints.lines.map(line => `- ${line}`).join('\n')}`,
    `The asset\n\n${request}`,
    reference && 'The user gave a picture to go by. Look at it first, with the mode `pictures`, and again whenever you compare. Take its shape, parts, proportions, colors and materials from it where the description says nothing else.',
    !reference && examples.length && 'These are finished assets of the same game: look at them first, with the mode `pictures`. Match how they are made, such as their level of detail, proportions, colors and wear, but not what they show.',
    clipsOnly && `build.py already makes it, is finished and stays as it is. Write clips.py instead, which runs right after it with all its variables and functions. It may only add or change clips: meshes, materials, weights, the bones at rest, constraints and rotation modes have to stay exactly the same. Leave the clips alone that this doesn't mention, and remove the old action of a clip you replace. Before clips.py exists, the mode clips shows the clips that are there, afterwards only those you add or change. What to do: ${change}`,
    creature && 'build.py only loads this creature, so there is no code to learn its parts from. bones.txt lists its bones, and `close` shows where its limbs and its mouth are. Its bones have axes of their own: work out turns in the space of the scene and convert them. Start and end on the first frame of its Idle unless the clip ends elsewhere, such as a death, and look up how its other clips move it.',
    change && !clipsOnly && `build.py already makes an earlier version of it. Change this, and keep everything else as it is: ${change}`,
    goesOn && `An earlier session was cut off. ${writtenName} is as it left it: look at what it makes and go on from there.`,
  ].filter(Boolean).join('\n\n');
  return { prompt, context };
}

// How to start each agent. It can read and write files in its folder and look at what build.py makes, and nothing else:
// no shell, no web and none of the user's own settings. read picks out of its output what it does and how it ended.
const agents = {
  claude: {
    name: 'Claude', executable: claudeExecutable,
    // Safe mode would leave out the MCP server too.
    args: ({ model, effort, server }) => ['-p', '--restricted', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { blender: server } }),
      '--tools', 'Read,Write,Edit', '--allowedTools', 'Read', 'Write', 'Edit', 'mcp__blender__look', '--permission-mode', 'dontAsk',
      '--no-session-persistence', '--model', model, '--effort', effort, '--output-format', 'stream-json', '--verbose'],
    read(event) {
      if (event.type === 'result') return { ended: true, usd: event.total_cost_usd, tokens: parseAgentUsage('claude', event), problem: event.is_error ? event.result ?? event.subtype : undefined };
      if (event.type !== 'assistant') return {};
      const used = event.message.content.findLast(({ type }) => type === 'tool_use');
      return { step: used?.name === 'mcp__blender__look' ? doing[used.input.mode] : ['Write', 'Edit'].includes(used?.name) ? 'Writing the code' : undefined };
    },
  },
  codex: {
    name: 'Codex', executable: codexExecutable,
    args: ({ model, effort, server }) => ['exec', '--ignore-user-config', '--ephemeral', '--disable', 'shell_tool', '--disable', 'hooks',
      ...Object.entries({ web_search: 'disabled', approval_policy: 'never', model_reasoning_effort: effort, 'mcp_servers.blender.command': server.command,
        'mcp_servers.blender.args': server.args, 'mcp_servers.blender.tool_timeout_sec': lookSeconds, 'mcp_servers.blender.default_tools_approval_mode': 'approve' })
        .flatMap(([key, value]) => ['-c', `${key}=${JSON.stringify(value)}`]),
      '-s', 'workspace-write', '--skip-git-repo-check', '--json', '-m', model, '-'],
    read(event) {
      const { type, item, error, message } = event;
      if (type === 'turn.completed') return { ended: true, tokens: parseAgentUsage('codex', event) };
      if (type === 'turn.failed' || type === 'error') return { ended: type === 'turn.failed', problem: error?.message ?? message };
      if (type !== 'item.started') return {};
      return { step: item.type === 'mcp_tool_call' ? doing[item.arguments?.mode] : item.type === 'file_change' ? 'Writing the code' : undefined };
    },
  },
};

/** A model that can build, written provider:model:effort. */
export function llmOf(spec) {
  const llm = parseVision(typeof spec === 'string' ? spec : '');
  if (!Object.hasOwn(agents, llm.provider)) throw new Error('Only Claude Code and Codex can build with Blender code');
  return llm;
}

/** What the model is asked for, in words. */
export function assetRequest({ kind, prompt, style, size, triangles }) {
  return [
    `${kind === 'creature' ? 'A creature' : 'A prop'} for a game: ${prompt}`,
    style && `Style: ${style}`,
    size ? `Its longest side is ${size} m.` : 'Give it the size it has in reality.',
    `At most ${triangles} triangles, and use most of them.`,
    kind === 'creature' && 'It has a skeleton: a root on the floor and a bone for everything that moves. Unless its description names others, its clips are `Idle` (looping, breathing, small parts alive), `Walk` (looping, in place, in the way such an animal moves, feet planted while they carry weight), `Attack` (strikes and returns), and one characteristic bonus clip showcasing its signature feature (starting and ending on Idle).',
    kind === 'prop' && 'If a part of it is used by moving, such as a lid, a door or a wheel, give that part a clip that shows it, and build it at rest. Otherwise it has no clips.',
  ].filter(Boolean).join('\n');
}

const isFile = file => Boolean(lstatSync(file, { throwIfNoEntry: false })?.isFile());

async function runAgent(agent, llm, { folder, prompt, server, look, signal, onStep, onLook }) {
  const [program, ...before] = agentCommand(agent.executable());
  const child = spawn(program, [...before, ...agent.args({ ...llm, server })],
    { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal, env: { ...process.env, MCP_TOOL_TIMEOUT: String(lookSeconds * 1000) } });
  let stderr = '';
  let usd;
  let tokens;
  let problem;
  let ended = false;
  let looked;
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  createInterface({ input: child.stdout }).on('line', line => {
    if (!line.startsWith('{')) return;
    const read = agent.read(JSON.parse(line));
    if (read.step) onStep(read.step);
    const at = statSync(look, { throwIfNoEntry: false })?.mtimeMs;
    if (at !== looked) onLook(looked = at);
    if (read.ended) ended = true;
    problem = read.ended ? read.problem : read.problem ?? problem;
    usd = read.usd ?? usd;
    if (read.tokens) tokens = addTokens(tokens, read.tokens);
  });
  await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  signal.throwIfAborted();
  if (!ended || problem) problem ??= stderr.trim().slice(-500) || 'It stopped early';
  return { usd, tokens, error: problem && (usageLimit(agent.name, { stdout: problem }) ?? new Error(`${agent.name} stopped: ${problem}`)) };
}

/**
 * Builds an asset in dir and resolves to its files and what is known about it. What was made before a usage limit, an error
 * or a restart stays there, and asking for the same again goes on from it. from is the code of an earlier version that
 * change is about; with clipsOnly the change is to its animations, and nothing else can come out different. creature is the GLB of
 * one the app rigged itself, which then takes the place of code that builds it. reference is a picture of what to build,
 * examples are pictures of other assets of the game.
 * sandbox(folder) is the command that starts Blender shut in that folder.
 */
export async function buildWithLlm({ spec, dir, request, name, creature, from = creature && ours('llm/creature.py'), change, clipsOnly, reference, examples = [], sandbox, signal, onStep, onLook }) {
  const llm = llmOf(spec);
  const agent = agents[llm.provider];
  const { ready, problem } = await agentReady(llm.provider);
  if (!ready) throw new Error(problem);
  const folder = join(dir, 'build');
  const code = join(folder, 'build.py');
  // What the model writes: the whole asset, or only what runs after it.
  const written = clipsOnly ? join(folder, 'clips.py') : code;
  // Beside the folder, where build.py can't reach them.
  const look = join(dir, 'look.jpg');
  const record = join(dir, 'build.json');
  const asked = [request, change, clipsOnly && 'clips only', from && readFileSync(from, 'utf8')].filter(Boolean).join('\n\n');
  const before = isFile(record) ? JSON.parse(readFileSync(record, 'utf8')) : undefined;
  const goesOn = before?.asked === asked && isFile(written);
  const start = from && readFileSync(from);
  const soFar = goesOn ? readFileSync(written) : undefined;
  // A new folder each time, since build.py may have left anything in the old one.
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const script of scripts) copyFileSync(ours(script), join(folder, basename(script)));
  if (start) writeFileSync(code, start);
  if (creature) copyFileSync(creature, join(folder, 'creature.glb'));
  if (soFar) writeFileSync(written, soFar);
  const spent = goesOn ? before : { asked, seconds: 0 };
  writeFileSync(record, JSON.stringify(spent));

  const [program, args] = await sandbox(folder);
  const blender = (...more) => promisify(execFile)(program, [...args, ...more], { signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    .catch(error => {
      signal.throwIfAborted();
      throw new Error(`Blender failed: ${`${error.stdout ?? ''}\n${error.stderr || error.message}`.trim().split(/\r?\n/).slice(-8).join('\n')}`);
    });
  // Also shows that Blender starts at all.
  await blender(...(creature ? ['-P', 'check.py', '--', '.', 'bones'] : ['--version']));

  const pictures = reference ? [reference] : examples;
  const { prompt, context } = buildPrompt({ request, reference, examples, clipsOnly, creature, change, goesOn, writtenName: basename(written), model: llm.model });
  const started = Date.now();
  onStep('Thinking about it');
  let result;
  try {
    result = await runAgent(agent, llm, { folder, prompt, look, signal, onStep, onLook,
      server: { command: process.execPath, args: [looker, folder, look, JSON.stringify([program, ...args]), JSON.stringify(pictures)] } });
  } finally {
    spent.seconds += (Date.now() - started) / 1000;
    if (result?.usd !== undefined) spent.usd = (spent.usd ?? 0) + result.usd;
    if (result?.tokens) spent.tokens = addTokens(spent.tokens, result.tokens);
    writeFileSync(record, JSON.stringify(spent));
  }
  if (result.error) throw result.error;
  if (!isFile(written)) throw new Error(`${agent.name} stopped without building anything`);
  if (clipsOnly && !(isFile(code) && readFileSync(code).equals(start))) {
    rmSync(code, { recursive: true, force: true });
    writeFileSync(code, start);
  }

  onStep('Making the game mesh');
  const exportStarted = Date.now();
  const mesh = join(folder, 'asset.glb');
  const current = file => isFile(file) && statSync(file).mtimeMs >= Math.max(statSync(code).mtimeMs, statSync(written).mtimeMs);
  // It may have changed something after its last look at the final version.
  if (!current(mesh)) await blender('-P', 'check.py', '--', '.', 'final');
  await blender('-P', 'to_fbx.py', '--', name);
  const report = join(folder, 'report.json');
  if (!isFile(report)) throw new Error('Blender left no game mesh');
  const facts = JSON.parse(readFileSync(report, 'utf8'));
  // For the check, since a lid can look right until it opens.
  const moves = Object.keys(facts.clips).length || facts.unchanged_clips ? join(folder, 'clips.png') : undefined;
  if (moves && !current(moves)) await blender('-P', 'check.py', '--', '.', 'clips');
  const exportSeconds = (Date.now() - exportStarted) / 1000;
  // One file again, so that the next change can be to anything. Keying a clip can leave things in the pose it ends with.
  if (clipsOnly) writeFileSync(code, `${start}
import bpy
_at_rest = {o: o.matrix_basis.copy() for o in bpy.context.scene.objects}
${readFileSync(written, 'utf8')}
for _o, _basis in _at_rest.items():
    _o.matrix_basis = _basis
`);
  const files = { glb: mesh, fbx: join(folder, `${name}.fbx`), preview: join(folder, 'final.png'), master: code };
  if (![...Object.values(files), ...(moves ? [moves] : [])].every(isFile)) throw new Error('Blender left no game mesh');
  const clipValues = Object.values(facts.clips ?? {});
  const qaMetrics = {
    triangles: facts.triangles,
    maxStretch: clipValues.length ? Math.max(...clipValues.map(c => c.max_stretch ?? 1)) : undefined,
    stretchedPercent: clipValues.length ? Math.max(...clipValues.map(c => c.stretched_percent ?? 0)) : undefined,
    lowestZ: clipValues.length ? Math.min(...clipValues.map(c => c.lowest_z ?? 0)) : facts.lowest_z,
    loopErrM: clipValues.length ? Math.max(...clipValues.map(c => c.loop_err_m ?? 0)) : undefined,
    unweightedVerts: facts.unweighted_verts,
    over4Verts: facts.over4_verts,
    deadBones: facts.dead_bones?.length,
    overlaps: clipValues.flatMap(c => c.overlaps ?? []),
  };
  const trace = {
    pipeline: creature ? 'hybrid' : 'written',
    stages: [
      {
        id: 'blender_agent',
        label: creature ? `Animate in Blender (${llm.model})` : `Model, shade & rig in Blender (${llm.model})`,
        compute: 'paid_llm',
        provider: llm.provider,
        model: llm.model,
        effort: llm.effort,
        seconds: Math.round(spent.seconds * 10) / 10,
        ...(spent.tokens && { tokens: spent.tokens }),
        ...(spent.usd !== undefined && { usd: spent.usd }),
        prompt,
        context,
      },
      {
        id: 'qa_export',
        label: 'Bake textures, export GLB & QA lint',
        compute: 'local_cpu',
        provider: 'blender',
        model: 'blender-5.3',
        seconds: Math.round(exportSeconds * 10) / 10,
        metrics: qaMetrics,
      },
    ],
  };
  return { files, moves, report: facts, model: llm.model, seconds: spent.seconds, usd: spent.usd, tokens: spent.tokens, trace };
}
