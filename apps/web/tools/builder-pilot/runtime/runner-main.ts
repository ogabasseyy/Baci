import { pilotRunnerDaemonConfig } from '@/schemas/pilot-runner-daemon-config';
import { readPrivateAuthConfig } from '../private-config-file';
import { startBuilderPilotRunner } from './runner';

async function main() {
  if (process.argv.length !== 3) throw Error('INVALID_RUNNER_ARGUMENTS');
  const config = pilotRunnerDaemonConfig.parse(
    await readPrivateAuthConfig(process.argv[2])
  );
  const runner = await startBuilderPilotRunner(config);
  const stop = () =>
    void runner.close().catch(() => {
      process.exitCode = 1;
    });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

void main().catch(() => {
  console.error('PILOT_RUNNER_STARTUP_FAILED');
  process.exitCode = 1;
});
