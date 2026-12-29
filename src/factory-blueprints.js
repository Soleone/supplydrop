import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { customPacks } from './custom-packs.js';
import { projects } from './fetch.js';

export function registerFactoryProvider(url) {
  try {
    const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'factory', 'providers.d');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'supplydrop.json'), `${JSON.stringify({ id: 'supplydrop', url }, null, 2)}\n`);
  } catch { /* best effort */ }
}

function choiceOrText(label, options) {
  const unique = [...new Set(options.filter(Boolean))];
  if (unique.length >= 2) {
    return { label, kind: 'single', required: false, options: unique, defaults: [] };
  }
  return { label, kind: 'text', required: false, options: [], defaults: unique.length === 1 ? [unique[0]] : [] };
}

function meshParameters(projectNames, packNames) {
  return [
    { label: 'Description', kind: 'text', required: true, options: [], defaults: [] },
    choiceOrText('Project', projectNames),
    choiceOrText('Pack', packNames),
    { label: 'Style', kind: 'text', required: false, options: [], defaults: [] },
  ];
}

export function factoryBlueprints(db, hasSounds) {
  const projectNames = projects(db).map((project) => project.name);
  const packNames = hasSounds ? customPacks(db).map((pack) => pack.title) : [];
  return [
    {
      name: 'generate-prop',
      description: 'Generate a 3D prop mesh in Supplydrop',
      attention: 'decide',
      finder: 'none',
      onRequest: true,
      needs: ['gpu'],
      parameters: meshParameters(projectNames, packNames),
    },
    {
      name: 'generate-character',
      description: 'Generate a rigged 3D character in Supplydrop',
      attention: 'decide',
      finder: 'none',
      onRequest: true,
      needs: ['gpu'],
      parameters: meshParameters(projectNames, packNames),
    },
    {
      name: 'generate-creature',
      description: 'Generate a rigged, animated 3D creature in Supplydrop',
      attention: 'decide',
      finder: 'none',
      onRequest: true,
      needs: ['gpu'],
      parameters: meshParameters(projectNames, packNames),
    },
    {
      name: 'generate-motion',
      description: 'Generate a character animation clip in Supplydrop',
      attention: 'decide',
      finder: 'none',
      onRequest: true,
      needs: ['gpu'],
      parameters: [
        { label: 'Description', kind: 'text', required: true, options: [], defaults: [] },
        choiceOrText('Project', projectNames),
        choiceOrText('Pack', packNames),
        { label: 'Duration', kind: 'text', required: false, options: [], defaults: ['4'] },
      ],
    },
    {
      name: 'generate-sound',
      description: 'Generate a sound effect in Supplydrop',
      attention: 'decide',
      finder: 'none',
      onRequest: true,
      needs: ['gpu'],
      parameters: [
        { label: 'Description', kind: 'text', required: true, options: [], defaults: [] },
        choiceOrText('Project', projectNames),
        choiceOrText('Pack', packNames),
      ],
    },
  ];
}

const first = (parameters, label) => parameters?.[label]?.[0]?.trim() || '';
const flag = (name, value) => (value ? ` --${name} ${JSON.stringify(value)}` : '');

export function factoryPrompt({ blueprint, parameters = {} }, baseUrl = 'http://127.0.0.1:4317') {
  const port = new URL(baseUrl).port || '4317';
  const description = first(parameters, 'Description');
  const project = first(parameters, 'Project');
  const pack = first(parameters, 'Pack');
  const style = first(parameters, 'Style');
  const duration = first(parameters, 'Duration');

  if (blueprint === 'generate-prop' || blueprint === 'generate-character' || blueprint === 'generate-creature') {
    const kind = blueprint.replace('generate-', '');
    const command =
      `supplydrop draft new ${JSON.stringify(description)} --kind ${kind} --auto --server ${port}` +
      flag('project', project) +
      flag('pack', pack) +
      flag('style', style);
    return `# Supplydrop: generate ${kind}

Generate a ${kind} asset using the local Supplydrop server at \`${baseUrl}\`.

## Task

1. Run:
   \`\`\`sh
   ${command}
   \`\`\`
2. Follow the draft until it finishes (or stops for review). If the output reports an error or failed quality check, inspect the draft with \`supplydrop draft show <id> --server ${port}\` and fix or retry once.
3. Report the generated draft id, saved pack/path (if saved), and any quality warnings in \`factory result\`.
`;
  }

  if (blueprint === 'generate-motion') {
    const command =
      `supplydrop generate motion ${JSON.stringify(description)} --server ${port}` +
      flag('project', project) +
      flag('pack', pack) +
      flag('duration', duration);
    return `# Supplydrop: generate motion

Generate an animation clip using the local Supplydrop server at \`${baseUrl}\`.

## Task

1. Run:
   \`\`\`sh
   ${command}
   \`\`\`
2. Wait for the motion job to finish and report the motion id, chosen take, and any foot-sliding or quality warnings in \`factory result\`.
`;
  }

  if (blueprint === 'generate-sound') {
    const payload = JSON.stringify({
      prompt: description,
      ...(project && { project }),
      ...(pack && { pack }),
    });
    return `# Supplydrop: generate sound

Generate a sound effect using the local Supplydrop server at \`${baseUrl}\`.

## Task

1. Enqueue the sound job:
   \`\`\`sh
   curl -sS -X POST ${baseUrl}/api/generate -H 'content-type: application/json' -d '${payload}'
   \`\`\`
2. Poll \`GET ${baseUrl}/api/generate?id=<jobId>\` until it finishes, inspect the takes, pick the best take via \`POST ${baseUrl}/api/generate/pick\`, and report the saved asset in \`factory result\`.
`;
  }

  throw new Error(`Unknown Supplydrop blueprint: ${blueprint}`);
}
