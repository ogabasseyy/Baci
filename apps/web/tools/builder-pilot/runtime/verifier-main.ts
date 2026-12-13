import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pilotVerifierDaemonConfig } from '@/schemas/pilot-verifier-daemon-config';
import { readPrivateAuthConfig } from '../private-config-file';
import { startBuilderPilotVerifier } from './verifier';

async function main() {
  if (process.argv.length !== 3) throw Error('INVALID_VERIFIER_ARGUMENTS');
  const config = pilotVerifierDaemonConfig.parse(
    await readPrivateAuthConfig(process.argv[2])
  );
  const verifier = await startBuilderPilotVerifier({
    ...config,
    databaseCa: await readFile(
      join(dirname(process.argv[2]), 'ca.crt'),
      'utf8'
    ),
    canonicalBase(slug) {
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug))
        throw Error('INVALID_MERCHANT_SLUG');
      return `https://${slug}.${config.rootDomain}`;
    },
  });
  const stop = () =>
    void verifier.close().catch(() => {
      process.exitCode = 1;
    });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

void main().catch(() => {
  console.error('PILOT_VERIFIER_STARTUP_FAILED');
  process.exitCode = 1;
});
