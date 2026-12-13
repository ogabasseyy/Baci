#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -un)" != baci-builder-pilot ]; then
  echo "Run as the dedicated baci-builder-pilot account." >&2
  exit 1
fi

rehearsal_root=/var/lib/baci-builder-pilot/rehearsal
if [ ! -d "$rehearsal_root" ] || [ -L "$rehearsal_root" ] ||
   [ "$(stat -c %U:%G:%a "$rehearsal_root")" != 'baci-builder-pilot:baci-builder-pilot:700' ]; then
  echo "Provision $rehearsal_root as baci-builder-pilot:baci-builder-pilot mode 0700 before rehearsal." >&2
  exit 1
fi
workdir="$(mktemp -d "$rehearsal_root/run.XXXXXXXX")"
trap 'rm -rf -- "$workdir"' EXIT
mkdir -p "$workdir/bundle/rootfs/bin" "$workdir/bundle/rootfs/proc"
# The rehearsal root and workdir stay private to the pilot account. The guest
# uid still needs to traverse its read-only rootfs under the operator's 077 umask.
chmod 0755 "$workdir/bundle" "$workdir/bundle/rootfs" \
  "$workdir/bundle/rootfs/bin" "$workdir/bundle/rootfs/proc"
install -m 0555 /usr/bin/busybox "$workdir/bundle/rootfs/bin/busybox"

cat > "$workdir/bundle/config.json" <<'JSON'
{
  "ociVersion": "1.0.2",
  "process": {
    "terminal": false,
    "user": {"uid": 65534, "gid": 65534},
    "args": ["/bin/busybox", "sh", "-ec", "test \"$(/bin/busybox id -u)\" = 65534; /bin/busybox awk 'NR > 2 && $1 != \"lo:\" {exit 1}' /proc/net/dev; echo baci-builder-pilot-offline-ok"],
    "cwd": "/",
    "noNewPrivileges": true,
    "capabilities": {"bounding": [], "effective": [], "inheritable": [], "permitted": [], "ambient": []}
  },
  "root": {"path": "rootfs", "readonly": true},
  "mounts": [{"destination": "/proc", "type": "proc", "source": "proc", "options": ["nosuid", "noexec", "nodev", "ro"]}],
  "linux": {"namespaces": [{"type": "pid"}, {"type": "ipc"}, {"type": "uts"}, {"type": "mount"}, {"type": "network"}]}
}
JSON

rootlesskit --net=host /usr/local/bin/runsc \
  --root="$workdir/runsc" --rootless=true --network=none --ignore-cgroups=true --file-access=exclusive --directfs=false \
  run --bundle="$workdir/bundle" baci-pilot-offline-smoke
