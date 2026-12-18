import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const appRoot = path.resolve(__dirname, '..');
const scriptsRoot = path.join(appRoot, 'scripts');
const avdName = 'Baci_Pixel_9_Pro_XL_API_36_Google';
type Harness = {
  cleanup: () => void;
  env: NodeJS.ProcessEnv;
  stateDir: string;
};
type EnvOverrides = Record<string, string | undefined>;
function writeExecutable(filePath: string, source: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, source);
  fs.chmodSync(filePath, 0o755);
}
function createHarness(): Harness {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'baci-storefront-android-'));
  const sdkRoot = path.join(root, 'sdk');
  const stateDir = path.join(root, 'state');
  const avdHome = path.join(root, 'avd-home');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(avdHome, `${avdName}.avd`), { recursive: true });
  writeExecutable(
    path.join(sdkRoot, 'platform-tools/adb'),
    `#!/usr/bin/env bash
set -euo pipefail
STATE_DIR="\${BACI_FAKE_ANDROID_STATE_DIR:?}"
serial=""
if [[ "\${1:-}" == "-s" ]]; then
  serial="$2"
  shift 2
fi
cmd="\${1:-}"
if [[ "$#" -gt 0 ]]; then
  shift
fi
echo "\${serial:+-s $serial }\${cmd} $*" >> "$STATE_DIR/adb.log"
case "$cmd" in
  kill-server)
    exit 0 ;;
  start-server)
    if [[ "\${BACI_FAKE_ADB_START_STALL:-0}" == "1" ]]; then
      sleep 30
    fi
    exit 0 ;;
  devices)
    echo "List of devices attached"
    if [[ -f "$STATE_DIR/device-present" ]]; then
      printf 'emulator-%s\\tdevice\\n' "\${BACI_ANDROID_EMULATOR_PORT:-5554}"
    fi
    ;;
  emu)
    if [[ "\${1:-}" == "kill" && "\${BACI_FAKE_ADB_KEEP_DEVICE_AFTER_KILL:-0}" != "1" ]]; then
      rm -f "$STATE_DIR/device-present"
    fi
    ;;
  get-state)
    echo "device" ;;
  reverse)
    if [[ "\${1:-}" == "--list" ]]; then
      echo "emulator-5554 tcp:8082 tcp:8082"
    else
      echo "reverse $*" >> "$STATE_DIR/reverse-ran"
    fi
    ;;
  shell)
    subcmd="\${1:-}"
    if [[ "$#" -gt 0 ]]; then
      shift
    fi
    case "$subcmd" in
      getprop)
        if [[ "\${1:-}" == "sys.boot_completed" ]]; then
          printf '%s\\n' "\${BACI_FAKE_ADB_BOOT_COMPLETED:-1}"
        fi
        ;;
      echo)
        printf '%s\\n' "$*"
        ;;
      cat)
        if [[ "\${1:-}" == "/proc/loadavg" ]]; then
          echo "\${BACI_FAKE_ADB_LOADAVG:-0.01 0.01 0.01 1/100 123}"
        fi
        ;;
      pidof)
        echo "\${BACI_FAKE_ADB_PIDOF:-4242}"
        ;;
      am)
        echo "am $*" >> "$STATE_DIR/am-ran"
        ;;
      svc | settings | cmd)
        exit 0
        ;;
    esac
    ;;
esac
`
  );
  writeExecutable(
    path.join(sdkRoot, 'emulator/emulator'),
    `#!/usr/bin/env bash
set -euo pipefail
STATE_DIR="\${BACI_FAKE_ANDROID_STATE_DIR:?}"
if [[ "\${1:-}" == "-version" ]]; then
  echo "Android emulator version 36.3.10.0 (build_id 15261927)"
  exit 0
fi
if [[ "\${1:-}" == "-list-avds" ]]; then
  echo "${avdName}"
  exit 0
fi
trap 'echo terminated > "$STATE_DIR/fake-emulator-terminated"; exit 0' EXIT TERM INT
echo "$$" > "$STATE_DIR/fake-emulator-pid"
while true; do
  sleep 1
done
`
  );

  const env: NodeJS.ProcessEnv = {
    ANDROID_AVD_HOME: avdHome,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    BACI_ANDROID_LAUNCH_AM_START_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_LAUNCH_PID_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_LAUNCH_PROBE_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_LAUNCH_REVERSE_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_LAUNCH_SETTLE_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_LAUNCH_SHELL_TIMEOUT_SECONDS: '10',
    BACI_ANDROID_TIMEOUT_BACKEND: 'python',
    BACI_ANDROID_EMULATOR_LOG: path.join(stateDir, 'emulator.log'),
    BACI_FAKE_ADB_BOOT_COMPLETED: '1',
    BACI_FAKE_ADB_LOADAVG: '0.01 0.01 0.01 1/100 123',
    BACI_FAKE_ADB_PIDOF: '4242',
    BACI_FAKE_ADB_START_STALL: '0',
    BACI_FAKE_ANDROID_STATE_DIR: stateDir,
    HOME: root,
    NODE_ENV: process.env.NODE_ENV ?? 'test',
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
  };

  return {
    cleanup: () => {
      const pidPath = path.join(stateDir, 'fake-emulator-pid');
      if (fs.existsSync(pidPath)) {
        const pid = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
        if (Number.isFinite(pid)) {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            try {
              process.kill(pid, 'SIGKILL');
            } catch {
              // The launcher may already have terminated the fake emulator.
            }
          }
        }
      }
      fs.rmSync(root, { force: true, recursive: true });
    },
    env,
    stateDir,
  };
}

function runScript(
  scriptName: string,
  harness: Harness,
  env: EnvOverrides = {}
) {
  return spawnSync('bash', [path.join(scriptsRoot, scriptName)], {
    cwd: appRoot,
    encoding: 'utf8',
    env: { ...harness.env, ...env },
    timeout: 120_000,
  });
}

describe('Android emulator launcher (storefront)', () => {
  it('launches the dev client through fake adb and Metro reverse', () => {
    const harness = createHarness();
    try {
      const result = runScript('launch-android-dev-client.sh', harness, {
        BACI_ANDROID_LAUNCH_SETTLE_STABILITY_PROBES: '1',
      });

      if (result.status !== 0) throw new Error(`Expected launch success, got status ${result.status}, signal ${result.signal}, error ${result.error?.message ?? 'none'}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
      expect(result.stdout).toContain('Android dev client ready');
      const reverseLog = fs.readFileSync(path.join(harness.stateDir, 'reverse-ran'), 'utf8');
      const activityLog = fs.readFileSync(path.join(harness.stateDir, 'am-ran'), 'utf8');
      expect(reverseLog).toContain('tcp:8082 tcp:8082');
      expect(activityLog).toContain('android.intent.action.VIEW');
    } finally {
      harness.cleanup();
    }
  });

  it('fails cleanly when adb server start stalls before boot probes', () => {
    const harness = createHarness();
    try {
      const result = runScript('launch-android-emulator.sh', harness, {
        BACI_ANDROID_ADB_SERVER_TIMEOUT_SECONDS: '0.1',
        BACI_FAKE_ADB_START_STALL: '1',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Timed out starting adb server within 0.1s');
      expect(fs.existsSync(path.join(harness.stateDir, 'fake-emulator-pid'))).toBe(false);
    } finally {
      harness.cleanup();
    }
  });

  it('waits for the previous emulator to disappear before relaunching', () => {
    const harness = createHarness();
    try {
      fs.writeFileSync(path.join(harness.stateDir, 'device-present'), '1');
      const result = runScript('launch-android-emulator.sh', harness, {
        BACI_ANDROID_ADB_SERVER_TIMEOUT_SECONDS: '1',
        BACI_ANDROID_OLD_EMULATOR_SHUTDOWN_TIMEOUT_SECONDS: '1',
        BACI_FAKE_ADB_KEEP_DEVICE_AFTER_KILL: '1',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Previous emulator on emulator-5554 did not shut down within 1s');
      expect(fs.existsSync(path.join(harness.stateDir, 'fake-emulator-pid'))).toBe(false);
    } finally {
      harness.cleanup();
    }
  });
  it('rejects nonnumeric Android load probes', () => {
    const harness = createHarness();
    try {
      const result = runScript('launch-android-dev-client.sh', harness, {
        BACI_ANDROID_LAUNCH_SETTLE_TIMEOUT_SECONDS: '1',
        BACI_FAKE_ADB_LOADAVG: 'not-ready',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Android did not settle below load');
    } finally {
      harness.cleanup();
    }
  });
  it(
    'terminates the detached emulator process group on SIGINT',
    async () => {
      const harness = createHarness();
      const child = spawn('bash', [path.join(scriptsRoot, 'launch-android-emulator.sh')], {
        cwd: appRoot,
        env: {
          ...harness.env,
          BACI_ANDROID_BOOT_TIMEOUT_SECONDS: '30',
          BACI_FAKE_ADB_BOOT_COMPLETED: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try {
        let stdout = '';
        let signalSent = false;
        const pidPath = path.join(harness.stateDir, 'fake-emulator-pid');
        const childStdout = child.stdout;
        if (!childStdout) {
          throw new Error('Expected launcher stdout to be piped.');
        }
        const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
          (resolve) => {
            child.on('exit', (code, signal) => resolve({ code, signal }));
          }
        );
        await new Promise<void>((resolve, reject) => {
          const interruptWhenReady = () => {
            if (
              signalSent ||
              !stdout.includes('Emulator PID:') ||
              !fs.existsSync(pidPath)
            ) {
              return;
            }
            if (!/^\d+$/.test(fs.readFileSync(pidPath, 'utf8').trim())) return;
            signalSent = child.kill('SIGINT');
            watcher.close();
            if (signalSent) resolve();
            else reject(new Error('Could not interrupt the emulator launcher.'));
          };
          const watcher = fs.watch(harness.stateDir, interruptWhenReady);
          child.once('error', (error) => {
            watcher.close();
            reject(error);
          });
          child.once('exit', () => {
            watcher.close();
            if (!signalSent) {
              reject(new Error(stdout));
            }
          });
          childStdout.on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8');
            interruptWhenReady();
          });
        });
        const exit = await exitPromise;
        expect(exit.code).toBe(130);
        const terminationPath = path.join(harness.stateDir, 'fake-emulator-terminated');
        expect(fs.readFileSync(terminationPath, 'utf8').trim()).toBe('terminated');
        const pid = fs.readFileSync(pidPath, 'utf8').trim();
        const processStatus = spawnSync('ps', ['-o', 'stat=', '-p', pid], { encoding: 'utf8' });
        expect(processStatus.error).toBeUndefined();
        // A container's init process can leave a terminated process unreaped.
        expect(processStatus.stdout.trim()).toMatch(/^(?:Z\S*)?$/);
      } finally {
        child.kill('SIGKILL');
        harness.cleanup();
      }
    },
    // Allow the launcher's 30-second boot window and signal cleanup on busy CI runners.
    45_000
  );
});
