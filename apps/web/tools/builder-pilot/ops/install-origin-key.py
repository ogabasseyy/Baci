#!/usr/bin/python3
"""Install the pilot-only Caddy origin key from a private input stream."""
import os
import re
import sys

if os.getuid() != 0:
    sys.exit("Pilot origin key installation requires root.")
# The 45th byte makes any input beyond the key and optional newline invalid.
value = sys.stdin.buffer.read(45)
if value.endswith(b"\n"):
    value = value[:-1]
if re.fullmatch(rb"[A-Za-z0-9_-]{43}", value) is None:
    sys.exit("Invalid pilot origin key format.")

path = "/etc/baci-builder-pilot/caddy-origin.env"
try:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
except FileExistsError:
    sys.exit("Pilot origin key already exists.")
try:
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(b"BACI_BUILDER_OUTPUT_ORIGIN_KEY=" + value + b"\n")
        stream.flush()
        os.fsync(stream.fileno())
except OSError:
    os.unlink(path)
    sys.exit("Pilot origin key could not be installed.")
