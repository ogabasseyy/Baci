"""Exercise the installer against a temporary destination and synthetic input."""

import io
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

INSTALLER_PATH = Path(__file__).with_name("install-origin-key.py")
INSTALLER = compile(INSTALLER_PATH.read_bytes(), str(INSTALLER_PATH), "exec")
DESTINATION = "/etc/baci-builder-pilot/caddy-origin.env"
SYNTHETIC_VALUE = b"test_" + b"A" * 38


class InstallOriginKeyTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.target = Path(directory.name) / "caddy-origin.env"

    def install(self, value, *, uid=0, fail_fsync=False):
        actual_open = os.open
        actual_unlink = os.unlink

        def open_temporary_target(path, flags, mode):
            self.assertEqual(path, DESTINATION)
            self.assertEqual(flags, os.O_WRONLY | os.O_CREAT | os.O_EXCL)
            self.assertEqual(mode, 0o600)
            return actual_open(self.target, flags, mode)

        def remove_temporary_target(path):
            self.assertEqual(path, DESTINATION)
            actual_unlink(self.target)

        with (
            patch("os.getuid", return_value=uid),
            patch("sys.stdin", io.TextIOWrapper(io.BytesIO(value))),
            patch("os.open", side_effect=open_temporary_target),
            patch("os.unlink", side_effect=remove_temporary_target),
            patch(
                "os.fsync",
                wraps=os.fsync,
                side_effect=OSError("synthetic failure") if fail_fsync else None,
            ) as sync,
        ):
            exec(INSTALLER, {"__name__": "__main__"})
            sync.assert_called_once()

    def test_installs_exact_environment_line_with_owner_only_permissions(self):
        self.install(SYNTHETIC_VALUE + b"\n")
        self.assertEqual(
            self.target.read_bytes(),
            b"BACI_BUILDER_OUTPUT_ORIGIN_KEY=" + SYNTHETIC_VALUE + b"\n",
        )
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o600)

    def test_refuses_non_root(self):
        with self.assertRaisesRegex(SystemExit, "requires root"):
            self.install(SYNTHETIC_VALUE, uid=501)
        self.assertFalse(self.target.exists())

    def test_refuses_invalid_input(self):
        for value in (
            b"",
            SYNTHETIC_VALUE[:-1],
            SYNTHETIC_VALUE + b"A",
            SYNTHETIC_VALUE[:-1] + b"=",
            SYNTHETIC_VALUE[:-1] + b"B",  # same bytes, noncanonical pad bits
            SYNTHETIC_VALUE + b"\n\n",
            SYNTHETIC_VALUE + b"\r\n",
            SYNTHETIC_VALUE + b"\n" + b"extra data" * 20,
        ):
            with self.subTest(value=value):
                with self.assertRaisesRegex(SystemExit, "Invalid pilot origin key format"):
                    self.install(value)
                self.assertFalse(self.target.exists())

    def test_refuses_to_overwrite_existing_file(self):
        self.target.write_bytes(b"existing synthetic configuration")
        with self.assertRaisesRegex(SystemExit, "already exists"):
            self.install(SYNTHETIC_VALUE)
        self.assertEqual(self.target.read_bytes(), b"existing synthetic configuration")

    def test_refuses_to_follow_existing_symlink(self):
        sentinel = self.target.with_name("sentinel")
        sentinel.write_bytes(b"unrelated synthetic content")
        self.target.symlink_to(sentinel)
        with self.assertRaisesRegex(SystemExit, "already exists"):
            self.install(SYNTHETIC_VALUE)
        self.assertTrue(self.target.is_symlink())
        self.assertEqual(sentinel.read_bytes(), b"unrelated synthetic content")

    def test_removes_file_when_sync_fails(self):
        with self.assertRaisesRegex(SystemExit, "could not be installed"):
            self.install(SYNTHETIC_VALUE, fail_fsync=True)
        self.assertFalse(self.target.exists())


if __name__ == "__main__":
    unittest.main()
