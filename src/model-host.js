import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { linuxPath } from './windows.js';

const exec = promisify(execFile);
const windows = process.platform === 'win32';
const sandboxScript = fileURLToPath(new URL('../mesh/llm/sandbox.ps1', import.meta.url));
const uv = { url: 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip', sha256: '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f' };

// Windows has no Python of its own. uv gets one, and later the packages of each model. All of it stays in the models' folder.
async function preparePython(folder, python, env) {
  if (existsSync(python)) return;
  mkdirSync(folder, { recursive: true });
  const program = join(folder, 'uv.exe');
  if (!existsSync(program)) {
    const response = await fetch(uv.url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`Could not download uv: ${response.status}`);
    const zip = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(zip).digest('hex') !== uv.sha256) throw new Error(`${uv.url} is not the file it should be`);
    const archive = join(folder, 'uv.zip');
    writeFileSync(archive, zip);
    await exec(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', folder, 'uv.exe'], { windowsHide: true });
    rmSync(archive);
  }
  await exec(program, ['venv', '--clear', '--managed-python', '--python', '3.13', join(folder, 'python')], { env, windowsHide: true });
}

// Without the user's own settings and add-ons, and failing when its script does.
const blenderAlone = ['-b', '--factory-startup', '--python-exit-code', '1'];

// Where the models of a folder run. On Windows that is Windows itself, unless the folder is one of WSL's own (/home/...),
// where every path has to be its /mnt form. Commands are [program, arguments, environment], for spawn.
export function modelHost(folder) {
  const inWsl = windows && folder?.startsWith('/');
  const wsl = (...command) => ['wsl.exe', ['-e', ...command]];
  const path = inWsl ? linuxPath : file => file;
  const native = windows && !inWsl && folder && {
    python: join(folder, 'python', 'Scripts', 'python.exe'),
    // uv links packages from its cache, which only works on the same drive.
    env: { ...process.env, PYTHONUTF8: '1', UV_CACHE_DIR: join(folder, 'uv-cache'), UV_PYTHON_INSTALL_DIR: join(folder, 'uv-python') },
  };
  let preparing;
  return {
    // Also before a folder is chosen, since that decides which models can be offered.
    native: windows && !inWsl,
    path,
    /** Has to be done before the first script runs in a new folder. */
    prepare: () => native && (preparing ??= preparePython(folder, native.python, native.env).catch(error => { preparing = undefined; throw error; })),
    python(script, args, env = {}) {
      const clean = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined));
      if (native) return [native.python, [script, ...args], { ...native.env, ...clean }];
      const command = ['env', ...Object.entries(clean).map(([name, value]) => `${name}=${path(value)}`), 'python3', path(script), ...args];
      return inWsl ? wsl(...command) : [command[0], command.slice(1)];
    },
    blender(args) {
      if (native) return [join(folder, 'blender', 'blender.exe'), args];
      return inWsl ? wsl(`${folder}/blender`, ...args) : [`${folder}/blender`, args];
    },
    /** Blender for code nobody has read: without the network, and with no files but its own and those in work, where it runs. */
    async sandboxedBlender(work) {
      if (native) return ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', sandboxScript, work, join(folder, 'blender', 'blender.exe'), ...blenderAlone]];
      const [linux, before] = inWsl ? wsl() : ['env', []];
      const program = await exec(linux, [...before, 'readlink', '-f', `${folder}/blender`], { windowsHide: true }).then(({ stdout }) => stdout.trim());
      await exec(linux, [...before, 'bwrap', '--version'], { windowsHide: true }).catch(() => { throw new Error('Install bubblewrap first (sudo apt install bubblewrap). It keeps what the model writes away from your files.'); });
      const at = path(work);
      const system = ['/usr', '/bin', '/lib', '/lib64', '/etc/ld.so.cache'].flatMap(place => ['--ro-bind-try', place, place]);
      return [linux, [...before, 'bwrap', '--unshare-all', '--die-with-parent', '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp',
        ...system, '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--ro-bind', dirname(program), dirname(program), '--bind', at, at, '--chdir', at, program, ...blenderAlone]];
    },
    read: file => inWsl ? execFileSync('wsl.exe', ['-e', 'cat', `${folder}/${file}`], { maxBuffer: 16 * 1024 * 1024, windowsHide: true }) : readFileSync(join(folder, file)),
    /** The models that are there and not half installed. */
    installed() {
      if (!inWsl && !existsSync(folder)) return [];
      if (!inWsl) return readdirSync(folder).filter(name => !existsSync(join(folder, name, '.installing')));
      const names = execFileSync('wsl.exe', ['-e', 'sh', '-c', 'cd "$1" && ls -d * */.installing 2>/dev/null; true', 'sh', folder], { encoding: 'utf8', windowsHide: true }).split('\n');
      return names.filter(name => name && !name.includes('/') && !names.includes(`${name}/.installing`));
    },
  };
}
