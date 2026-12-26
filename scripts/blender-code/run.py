"""Lets Claude build assets with Blender code. No GPU and no mesh model.

python3 run.py <out folder> <name>... --blender <blender> [--model claude-opus-5-6] [--effort high]"""
import argparse
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

here = Path(__file__).resolve().parent
briefs = json.loads((here / "briefs.json").read_text())
parser = argparse.ArgumentParser()
parser.add_argument("out", type=Path)
parser.add_argument("names", nargs="+", choices=briefs)
parser.add_argument("--blender", type=Path, required=True)
parser.add_argument("--model", default="claude-opus-5-6")
parser.add_argument("--effort", default="high")
args = parser.parse_args()


def build(name):
    folder = args.out.resolve() / name
    folder.mkdir(parents=True)
    check = folder / "check"
    check.write_text(f"""#!/bin/sh
export CUDA_VISIBLE_DEVICES=
cd "$(dirname "$0")"
timeout 900 '{args.blender.resolve()}' -b --factory-startup --python-exit-code 1 -P '{here}/check.py' -- . "$@" > check.log 2>&1
code=$?
[ $code = 0 ] || {{ tail -25 check.log; exit 1; }}
mkdir -p history
cp "${{1:-sides}}.png" "history/$(date +%H%M%S)-${{1:-sides}}.png"
grep '^REPORT' check.log
""")
    check.chmod(0o755)
    prompt = (here / "brief.md").read_text() + "The asset\n\n" + briefs[name]
    (folder / "prompt.md").write_text(prompt)
    start = time.time()
    with open(folder / "claude.jsonl", "w") as log:
        subprocess.run(["claude", "-p", "--safe-mode", "--strict-mcp-config", "--tools", "Read,Write,Edit,Bash",
                        "--allowedTools", "Read", "Write", "Edit", "Bash(./check:*)", "--permission-mode", "dontAsk",
                        "--no-session-persistence", "--model", args.model, "--effort", args.effort,
                        "--output-format", "stream-json", "--verbose"], input=prompt, text=True, cwd=folder, stdout=log, check=True)
    result = json.loads((folder / "claude.jsonl").read_text().splitlines()[-1])
    run = dict(model=args.model, effort=args.effort, minutes=round((time.time() - start) / 60, 1), turns=result.get("num_turns"),
               usd_at_api_prices=round(result.get("total_cost_usd", 0), 2), usage=result.get("usage"), answer=result.get("result"))
    (folder / "run.json").write_text(json.dumps(run, indent=1))
    return name, run["minutes"], run["usd_at_api_prices"], (folder / "asset.glb").exists()


with ThreadPoolExecutor(3) as pool:
    for done in pool.map(build, args.names):
        print(*done, flush=True)
