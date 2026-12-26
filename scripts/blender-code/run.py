"""Lets a language model build assets with Blender code. No GPU and no mesh model.

python3 run.py <out folder> <name>... --blender <blender> [--model provider:model:effort]

The provider is claude or codex, whichever command-line agent is signed in, e.g. claude:claude-opus-5-6:high or
codex:gpt-6.3-astra:medium. Run it again to go on with an asset that a usage limit stopped. What the model writes runs without the network and can only change the asset's own folder."""
import argparse
import json
import shlex
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

here = Path(__file__).resolve().parent


def claude_command(model, effort):
    return ["claude", "-p", "--safe-mode", "--restricted", "--strict-mcp-config", "--tools", "Read,Write,Edit,Bash",
            "--allowedTools", "Read", "Write", "Edit", "Bash(./check:*)", "--disallowedTools", "Edit(./check)",
            "--permission-mode", "dontAsk", "--no-session-persistence", "--model", model, "--effort", effort,
            "--output-format", "stream-json", "--verbose"]


def claude_result(events):
    sessions = {e["session_id"]: e for e in events if e["type"] == "result"}.values()
    last = events[-1]
    return dict(usd_at_api_prices=round(sum(e["total_cost_usd"] for e in sessions), 2), answer=last["result"], finished=not last["is_error"])


def codex_command(model, effort):
    return ["codex", "exec", "--ignore-user-config", "--ephemeral", "--disable", "hooks", "-c", 'web_search="disabled"',
            "-c", 'approval_policy="never"', "-s", "workspace-write", "--skip-git-repo-check", "--json",
            "-m", model, "-c", f'model_reasoning_effort="{effort}"', "-"]


def codex_result(events):
    last = events[-1]
    if last["type"] != "turn.completed":
        return dict(answer=last["error"]["message"], finished=False)
    answers = [e["item"]["text"] for e in events if e["type"] == "item.completed" and e["item"]["type"] == "agent_message"]
    return dict(usage=last["usage"], answer=answers[-1], finished=True)


def bubblewrap(folder, blender):
    """Claude Code runs commands without a sandbox. Codex has its own, which can't hold another."""
    system = [arg for path in ("/usr", "/bin", "/lib", "/lib64", "/etc/ld.so.cache") for arg in ("--ro-bind", path, path)]
    return ["bwrap", "--unshare-all", "--die-with-parent", "--clearenv", "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "HOME", "/tmp",
            *system, "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind", blender.parent, blender.parent, "--ro-bind", here, here,
            "--bind", folder, folder, "--ro-bind", folder / "check", folder / "check", "--chdir", folder]


providers = {"claude": (claude_command, claude_result, bubblewrap), "codex": (codex_command, codex_result, lambda folder, blender: [])}


def build(folder, brief, spec, blender):
    provider, model, effort = spec.split(":")
    command, result, sandbox = providers[provider]
    folder.mkdir(parents=True, exist_ok=True)
    check = folder / "check"
    start_check = [*sandbox(folder, blender), "env", f"BLENDER={blender}", "sh", here / "check.sh"]
    check.write_text(f'#!/bin/sh\nexec {shlex.join(map(str, start_check))} "$@"\n')
    check.chmod(0o755)
    prompt = (here / "brief.md").read_text() + "The asset\n\n" + brief
    if (folder / "build.py").exists():
        prompt += "\n\nAn earlier session was cut off. build.py and the pictures are as it left them: look at them and go on from there."
    (folder / "prompt.md").write_text(prompt)
    record = folder / "run.json"
    earlier = json.loads(record.read_text())["minutes"] if record.exists() else 0
    start = time.time()
    with open(folder / "session.jsonl", "a") as log:
        subprocess.run(command(model, effort), input=prompt, text=True, cwd=folder, stdout=log)
    events = [json.loads(line) for line in (folder / "session.jsonl").read_text().splitlines()]
    run = dict(model=spec, minutes=round(earlier + (time.time() - start) / 60, 1), **result(events))
    record.write_text(json.dumps(run, indent=1))
    return folder.name, run["minutes"], run.get("usd_at_api_prices"), "finished" if run["finished"] else run["answer"]


if __name__ == "__main__":
    briefs = json.loads((here / "briefs.json").read_text())
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("names", nargs="+", choices=briefs)
    parser.add_argument("--blender", type=Path, required=True)
    parser.add_argument("--model", default="claude:claude-opus-5-6:medium")
    args = parser.parse_args()
    with ThreadPoolExecutor(3) as pool:
        for done in pool.map(lambda name: build(args.out.resolve() / name, briefs[name], args.model, args.blender.resolve()), args.names):
            print(*done, flush=True)
