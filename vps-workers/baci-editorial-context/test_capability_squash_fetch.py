"""Exercise the actual squash recovery against a local, single-branch clone."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import capability_gate as gate
from capability_squash_fetch import restore_review


class SquashFetchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.remote, self.clone = root / "remote", root / "checkout"
        self.remote.mkdir()
        self.git("init", "-q", "-b", "main")
        self.write("source.txt", "before")
        self.base = self.commit()
        self.git("switch", "-qc", "feature")
        self.write("source.txt", "reviewed")
        self.review = self.commit()
        self.record(self.review)
        self.git("update-ref", "refs/pull/42/head", self.commit())
        self.git("switch", "-q", "main")
        self.git("merge", "--squash", "feature")
        self.head = self.commit()
        self.git("branch", "-D", "feature")
        self.git("clone", "-q", "--single-branch", "--no-local", "--no-tags",
                 str(self.remote), str(self.clone))
        self.assertFalse(gate._revision_resolves(self.review, self.clone))
        # Only local Git transport is permitted, including on failure paths.
        env = patch.dict(os.environ, GIT_ALLOW_PROTOCOL="file", GIT_TERMINAL_PROMPT="0",
                         GITHUB_REPOSITORY="fixture/shop", GH_TOKEN="fixture")
        env.start()
        self.addCleanup(env.stop)
        self.git("config", f"url.{self.remote.as_uri()}.insteadOf",
                 "https://github.com/fixture/shop.git", cwd=self.clone)

    def git(self, *args, cwd=None):
        return subprocess.check_output(
            ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", *args],
            cwd=cwd or self.remote, text=True, stderr=subprocess.PIPE).strip()

    def write(self, file, data):
        target = self.remote / file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(data)

    def record(self, revision):
        self.register = {"source_revision": revision, "capabilities": [
            {"status": "unverified", "source_refs": ["source.txt"]}]}
        self.write(gate.REGISTER_PATH, json.dumps(self.register))

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def test_recovers_only_objects_and_still_enforces_provenance(self):
        refs = self.git("show-ref", cwd=self.clone)
        self.assertTrue(restore_review(self.base, self.clone))
        self.assertEqual(self.head, self.git("rev-parse", "HEAD", cwd=self.clone))
        self.assertEqual(refs, self.git("show-ref", cwd=self.clone))
        self.assertFalse((self.clone / ".git/FETCH_HEAD").exists())
        self.assertEqual("", self.git("status", "--porcelain", cwd=self.clone))
        self.assertTrue(gate._replacement_revision_ok(self.review, self.base, self.clone))
        self.assertFalse(gate._changed_refs_unbound(self.register, {"source.txt"}, self.clone))
        (self.clone / "source.txt").write_text("unreviewed")
        self.assertTrue(gate._changed_refs_unbound(self.register, {"source.txt"}, self.clone))
        self.assertFalse(restore_review(self.base, self.clone))

    def test_unrelated_push_needs_no_remote(self):
        self.assertFalse(restore_review(self.head, self.clone))
        self.assertFalse(gate._revision_resolves(self.review, self.clone))

    def test_bad_or_unavailable_revision_does_not_fall_back_to_head(self):
        for revision in ("HEAD", "--all", self.review + "\n", "f" * 40):
            with self.subTest(revision=revision):
                (self.clone / gate.REGISTER_PATH).write_text(json.dumps({"source_revision": revision}))
                with self.assertRaises((ValueError, subprocess.CalledProcessError)):
                    restore_review(self.base, self.clone)
                self.assertFalse(gate._revision_resolves(self.review, self.clone))

    def test_blob_cannot_stand_in_for_a_commit(self):
        blob = self.git("rev-parse", "HEAD:source.txt", cwd=self.clone)
        (self.clone / gate.REGISTER_PATH).write_text(json.dumps({"source_revision": blob}))
        with self.assertRaisesRegex(ValueError, "commit"):
            restore_review(self.base, self.clone)


class SquashActionTests(unittest.TestCase):
    def test_read_token_is_scoped_to_main_push_recovery_before_gate(self):
        action = (Path(__file__).resolve().parents[2] / gate.ACTION_PATH).read_text()
        recovery, gate_step = action.split("    - name: Test capability register binding")
        self.assertIn("if: github.event_name == 'push' && github.ref == 'refs/heads/main'", recovery)
        self.assertIn("GH_TOKEN: ${{ github.token }}", recovery)
        self.assertIn("BASE_SHA: ${{ github.event.before }}", recovery)
        self.assertIn("run: python3 vps-workers/baci-editorial-context/capability_squash_fetch.py", recovery)
        self.assertNotIn("github.token", gate_step)
        self.assertIn("run: python3 vps-workers/baci-editorial-context/capability_gate.py", gate_step)
