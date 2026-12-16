import concurrent.futures
import contextlib
import io
import json
import tempfile
import threading
import unittest
from pathlib import Path

import local_typecheck as local


class LocalChecks(unittest.TestCase):
    def test_overlap_and_retry(self):
        with tempfile.TemporaryDirectory() as tmp, concurrent.futures.ThreadPoolExecutor(3) as pool:
            root = Path(tmp)
            started, release, waiting = (threading.Event() for _ in range(3))

            def owner():
                started.set()
                self.assertTrue(release.wait(10))
                return 7

            a = pool.submit(local.share, root, 'same', owner, diagnostics=['failed on line 12'])
            self.assertTrue(started.wait(5))
            b = pool.submit(local.share, root, 'same', lambda: 99, waiting.set)
            self.assertTrue(waiting.wait(5))
            c = pool.submit(local.share, root, 'other', lambda: 0)
            self.assertEqual(c.result(5), 0)
            with contextlib.redirect_stdout(io.StringIO()) as output:
                release.set()
                self.assertEqual((a.result(5), b.result(5)), (7, 7))
            self.assertIn('failed on line 12', output.getvalue())
            self.assertEqual(local.share(root, 'same', lambda: 0), 0)

    def test_abandoned_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'failure').write_text('partial')
            self.assertEqual(local.share(Path(tmp), 'failure', lambda: 2), 2)

    def test_all_workspace_commands(self):
        for folder in ('apps', 'packages'):
            for path in (local.ROOT / folder).glob('*/package.json'):
                self.check_command(path)
        self.check_command(local.ROOT / 'apps/web/builder-mcp-server/widgets/package.json')

    def check_command(self, path):
        pkg = json.loads(path.read_text())
        scripts = pkg.get('scripts', {})
        if 'typecheck' not in scripts:
            return
        self.assertIn('typecheck:local', scripts, str(path))
        major = 7 if pkg.get('devDependencies', {}).get('typescript', '').startswith('~7') else 6
        commands = list(local.commands(scripts, ['node', 'compiler'], major))
        checks = [args for args in commands if args[:2] == ['node', 'compiler']]
        self.assertEqual(len(checks), 10 if pkg['name'] == '@baci/web' else
                         3 if 'qualification-worker' in pkg['name'] else 1)
        for args in checks:
            self.assertEqual('--checkers' in args, major == 7)
            if major == 7:
                self.assertEqual(args[args.index('--checkers') + 1], '2')
        caches = [args[args.index('--tsBuildInfoFile') + 1] for args in checks if '--noEmit' in args]
        self.assertEqual(len(caches), len(set(caches)))


if __name__ == '__main__':
    unittest.main()
