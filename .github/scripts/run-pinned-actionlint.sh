#!/usr/bin/env bash
set -euo pipefail
exec docker run --rm --network none -v "$GITHUB_WORKSPACE:/repo:ro" -w /repo mirror.gcr.io/rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667
