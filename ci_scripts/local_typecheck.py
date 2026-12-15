"""Local Turbo task for macOS/Linux. Turbo owns completed-result caching."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def share(directory, key, run, on_wait=lambda: print('Joining identical typecheck', flush=True),
          diagnostics=None):
    # Keep the descriptor open while waiting. Unlinking on completion lets a
    # subsequent cache miss retry immediately, including after a failed run.
    path = directory / key
    with path.open('a+') as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            on_wait()
            fcntl.flock(handle, fcntl.LOCK_EX)
        handle.seek(0)
        if os.fstat(handle.fileno()).st_nlink == 0:
            code, tail = json.load(handle)
            print('Joined typecheck exited with', code, flush=True)
            if tail:
                print(tail, flush=True)
            return code
        handle.truncate(0)
        # A killed owner leaves an empty file. The next holder takes over.
        code = run()
        json.dump([code, ''.join(diagnostics or [])[-16000:]], handle)
        handle.flush()
        path.unlink()
        return code


def commands(scripts, compiler, major, name='typecheck'):
    # Reuse the canonical package pipeline, including Next and Wrangler codegen.
    for step in scripts[name].split(' && '):
        args = shlex.split(step)
        if args[0].startswith('NODE_OPTIONS='):
            args.pop(0)
        if args[0] == 'pnpm' and args[1].startswith('typecheck:'):
            yield from commands(scripts, compiler, major, args[1])
        elif args[0] == 'tsc':
            flags = args[1:]
            if major == 7:
                flags += ['--checkers', '2']
            if '--noEmit' in flags:
                config = flags[flags.index('-p') + 1] if '-p' in flags else 'tsconfig.json'
                flags += ['--incremental', '--tsBuildInfoFile', f'.turbo/{config}.tsbuildinfo']
            yield compiler + flags
        else:
            yield args


def main():
    pkg = json.loads(Path('package.json').read_text())
    manifest = Path(subprocess.check_output(
        ['node', '-p', 'require.resolve("typescript/package.json")'], text=True).strip())
    ts = json.loads(manifest.read_text())
    major = int(ts['version'].split('.')[0])
    expected = pkg.get('devDependencies', {}).get('typescript', '')
    if major not in (6, 7) or (expected and f'~{major}.' not in expected):
        sys.exit(f"Unexpected TypeScript {ts['version']} for {pkg['name']} ({expected}). Check dependencies.")
    compiler = ['node', str(manifest.parent / ts['bin'].get('tsc', ts['bin'].get('tsc6')))]
    cache = Path('.turbo')
    cache.mkdir(exist_ok=True)

    diagnostics = []

    def run():
        # Different revisions in one checkout must not write the same build info.
        with (cache / 'typecheck.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            for args in commands(pkg['scripts'], compiler, major):
                env = os.environ.copy()
                if args[:2] == compiler and pkg['scripts']['typecheck'].startswith('NODE_OPTIONS='):
                    env['NODE_OPTIONS'] = shlex.split(pkg['scripts']['typecheck'])[0].split('=', 1)[1]
                result = subprocess.run(args, env=env, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, text=True, errors='replace')
                if result.stdout:
                    print(result.stdout, end='', flush=True)
                if result.returncode:
                    diagnostics.append(result.stdout[-16000:])
                    return result.returncode
            return 0

    task_hash = os.environ.get('TURBO_HASH')
    if not task_hash:
        return run()
    common = subprocess.check_output(['git', 'rev-parse', '--git-common-dir'], text=True).strip()
    directory = Path(common) / 'baci-typechecks'
    directory.mkdir(exist_ok=True)
    key = hashlib.sha256(json.dumps([pkg['name'], task_hash, ts['version']]).encode()).hexdigest()
    return share(directory, key, run, diagnostics=diagnostics)


if __name__ == '__main__':
    sys.exit(main())
